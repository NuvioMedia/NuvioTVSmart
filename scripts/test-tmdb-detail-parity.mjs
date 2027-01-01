import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { build } from "esbuild";

// Keep the production TMDB modules together; stub only browser/platform boundaries.
async function setup() {
  let clock = 0;
  let timerId = 0;
  const timers = new Map();
  const settings = {
    enabled: true,
    language: "en",
    useEpisodes: true,
    useCredits: true,
    useBasicInfo: true,
    useNetworks: true,
    useProductions: true
  };
  const calls = [],
    warnings = [];
  const fixtures = {
    settings,
    webos: false,
    TmdbSettingsStore: { get: () => settings },
    normalizeTmdbLanguageCode: (value) => value || "en",
    Platform: { isWebOS: () => fixtures.webos },
    PluginServiceClient: {
      fetch: async (request) => {
        calls.push({ service: true, ...request });
        const data = await fixtures.respond(new URL(request.url));
        return { ok: true, body: JSON.stringify(data) };
      }
    },
    respond: async () => null,
    TMDB_API_KEY: "fixture-key",
    isSeriesDetailMeta: (meta) => ["series", "tv"].includes(meta.type),
    mergeGenreLists: (a = [], b = []) => [...new Set([...a, ...b])]
  };
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
      export { TmdbService, fetchTmdbJson } from './js/core/tmdb/tmdbService.js';
      export { TmdbMetadataService, resolveTmdbCredits } from './js/core/tmdb/tmdbMetadataService.js';
      export { createMetaDetailsScreenMethods06 } from './js/ui/screens/detail/metaDetailsScreenMethods-06-enrich-meta.js';
      export { createMetaDetailsScreenMethods07 } from './js/ui/screens/detail/metaDetailsScreenMethods-07-merge-stream-items.js';
      export { createMetaDetailsScreenMethods01 } from './js/ui/screens/detail/metaDetailsScreenMethods-01-get-route-state-key.js';
      export { createMetaDetailsScreenMethods02 } from './js/ui/screens/detail/metaDetailsScreenMethods-02-mount.js';
      export { createMetaDetailsScreenMethods05 } from './js/ui/screens/detail/metaDetailsScreenMethods-05-resolve-initial-selected-season.js';
      export { createMetaDetailsScreenMethods03 } from './js/ui/screens/detail/metaDetailsScreenMethods-03-load-detail.js';
    `
    },
    bundle: true,
    write: false,
    format: "iife",
    globalName: "subject",
    plugins: [
      {
        name: "fixtures",
        setup(b) {
          b.onLoad({ filter: /detailEpisodeShuffle\.js$/ }, () => ({
            contents:
              "export const detailShuffleSettings = () => ({}); export const canShuffleDetailEpisodes = () => false; export const selectDetailShuffle = () => null; export const detailShuffleResume = () => null;",
            loader: "js"
          }));
          b.onLoad(
            {
              filter: /(?:config|tmdbSettingsStore|pluginServiceClient)\.js$|platform\/index\.js$/
            },
            ({ path }) => {
              const contents = path.endsWith("config.js")
                ? `export const TMDB_API_KEY = "fixture-key";
export const TRAILER_API_URL = "";
export const AVATAR_PUBLIC_BASE_URL = "";
export const DEVICE_LOGIN_WEB_BASE_URL = "";
export const SUPABASE_ANON_KEY = "";
export const SUPABASE_FALLBACK_URL = "";
export const SUPABASE_URL = "";
export const TV_LOGIN_WEB_BASE_URL = "";`
                : path.endsWith("tmdbSettingsStore.js")
                  ? "export const { TmdbSettingsStore, normalizeTmdbLanguageCode } = fixtures;"
                  : path.endsWith("pluginServiceClient.js")
                    ? "export const { PluginServiceClient } = fixtures;"
                    : "export const { Platform } = fixtures;";
              return { contents, loader: "js" };
            }
          );
          b.onLoad(
            { filter: /metaDetailsScreenMethods-(?:01|02|03|05|06|07)-[^/]+\.js$/ },
            async ({ path }) => ({
              contents: (await readFile(path, "utf8")).replace(
                /^import \* as internals from [^;]+;/m,
                "const internals = fixtures;"
              ),
              loader: "js"
            })
          );
        }
      }
    ]
  });
  const context = vm.createContext({
    fixtures,
    document: { getElementById: () => ({ querySelector: () => null }) },
    URL,
    AbortController,
    console: { warn: (...args) => warnings.push(args) },
    fetch: async (url, options) => {
      calls.push({ url, options });
      const data = await fixtures.respond(new URL(url));
      return { ok: data !== null, json: async () => data };
    },
    setTimeout: (fn, ms) => {
      const id = ++timerId;
      timers.set(id, { fn, at: clock + ms });
      return id;
    },
    clearTimeout: (id) => timers.delete(id)
  });
  vm.runInContext(bundle.outputFiles[0].text, context);
  const timeoutSource = await readFile(
    "js/ui/screens/detail/metaDetailsScreenHelpers-03-meta-with-route-external-ids.js",
    "utf8"
  );
  vm.runInContext(
    timeoutSource
      .slice(timeoutSource.indexOf("export async function withTimeout("))
      .replace("export ", ""),
    context
  );
  fixtures.withTimeout = context.withTimeout;
  Object.assign(fixtures, context.subject);
  return {
    ...context.subject,
    fixtures,
    calls,
    warnings,
    timers,
    advance(ms) {
      clock += ms;
      for (const [id, timer] of [...timers])
        if (timer.at <= clock) {
          timers.delete(id);
          timer.fn();
        }
    }
  };
}
const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
const plain = (value) => JSON.parse(JSON.stringify(value));

const tvData = () => ({
  name: "Localized",
  overview: "Translated description",
  networks: [{ id: 4, name: "BBC" }],
  production_companies: [],
  videos: { results: [] },
  aggregate_credits: {
    cast: [
      {
        id: 1,
        name: "Actor",
        profile_path: "/actor.jpg",
        roles: [{ character: "First" }, { character: "Second" }]
      }
    ],
    crew: [
      { id: 2, name: "Crew", department: "Writing", jobs: [{ job: "Writer" }, { job: "Producer" }] }
    ]
  }
});

test("ID fallback matches Android without changing primary-ID, cache or disabled-feature gates", async () => {
  const { TmdbService, fixtures, calls } = await setup();
  fixtures.respond = async (url) => ({
    tv_results: url.pathname.endsWith("tt123") ? [{ id: 7 }] : []
  });
  assert.equal(
    await TmdbService.ensureTmdbId("addon:unknown", "series", { fallbackImdbId: " TT123:1:2 " }),
    "7"
  );
  assert.equal(await TmdbService.ensureTmdbId("addon:unknown", "series"), null);
  assert.equal(
    await TmdbService.ensureTmdbId("tmdb:9", "series", { fallbackImdbId: "tt123" }),
    "9"
  );
  assert.equal(
    await TmdbService.ensureTmdbId("tt999", "series", { fallbackImdbId: "tt123" }),
    null
  );
  const count = calls.length;
  fixtures.settings.enabled = false;
  assert.equal(
    await TmdbService.ensureTmdbId("addon:x", "series", { fallbackImdbId: "tt123" }),
    "7"
  );
  assert.equal(
    await TmdbService.ensureTmdbId("addon:x", "series", { fallbackImdbId: "tt555" }),
    null
  );
  assert.equal(calls.length, count);
});

test("series use aggregate cast/crew, movies retain standard credits, including English name fallback", async () => {
  const { TmdbMetadataService, fixtures, calls } = await setup();
  fixtures.respond = async (url) => (url.pathname.endsWith("/videos") ? { results: [] } : tvData());
  const series = await TmdbMetadataService.fetchEnrichment({ tmdbId: "7", contentType: "series" });
  assert.equal(series.credits.cast[0].character, "First");
  assert.deepEqual(plain(series.credits.crew.map((member) => member.job)), ["Writer", "Producer"]);
  assert.ok(calls[0].url.includes("aggregate_credits"));
  fixtures.settings.language = "fr";
  fixtures.respond = async (url) => {
    if (url.pathname.endsWith("/videos")) return { results: [] };
    const data = tvData();
    data.aggregate_credits.cast[0].name =
      url.searchParams.get("language") === "en-US" ? "English Actor" : "俳優";
    return data;
  };
  assert.equal(
    (await TmdbMetadataService.fetchEnrichment({ tmdbId: "7", contentType: "series" })).credits
      .cast[0].name,
    "English Actor"
  );
  assert.ok(
    calls.some((call) => call.url.includes("en-US") && call.url.includes("aggregate_credits"))
  );
  fixtures.settings.language = "en";
  fixtures.respond = async () => ({ title: "Film", credits: { cast: [{ name: "Film Actor" }] } });
  const movie = await TmdbMetadataService.fetchEnrichment({ tmdbId: "8", contentType: "movie" });
  assert.equal(movie.credits.cast[0].name, "Film Actor");
  assert.ok(!calls.at(-1).url.includes("aggregate_credits"));
});

test("the credit line takes TMDB creators, directors or writers, as on Android", async () => {
  const { TmdbMetadataService, createMetaDetailsScreenMethods06, fixtures } = await setup();
  const names = async (contentType, data) => {
    fixtures.respond = async (url) =>
      url.pathname.endsWith("/videos") ? { results: [] } : { ...tvData(), ...data };
    const { director, writer } = await TmdbMetadataService.fetchEnrichment({
      tmdbId: "7",
      contentType
    });
    return plain({ director, writer });
  };
  const crew = [
    { name: "Cid", job: "Writer" },
    { name: "Cid", job: "Screenplay" },
    { name: "Ann", job: "Director" },
    { name: "Eve", job: "Art Director" }
  ];
  assert.deepEqual(await names("series", { created_by: [{ id: 3, name: "Bob" }] }), {
    director: ["Bob"],
    writer: []
  });
  assert.deepEqual(await names("series", {}), { director: [], writer: ["Crew"] });
  assert.deepEqual(await names("movie", { credits: { crew } }), { director: ["Ann"], writer: [] });
  assert.deepEqual(await names("movie", { credits: { crew: crew.slice(0, 2) } }), {
    director: [],
    writer: ["Cid"]
  });

  const meta = { id: "7", type: "movie", director: ["Addon"], writer: ["Addon writer"] };
  const enriched = async (enrichment) => {
    fixtures.TmdbMetadataService = { fetchEnrichment: async () => enrichment };
    const { director, writer } = await createMetaDetailsScreenMethods06().enrichMeta.call({}, meta);
    return plain({ director, writer });
  };
  const tmdb = { director: ["Ann"], writer: [] };
  const { director, writer } = meta;
  assert.deepEqual(await enriched(tmdb), { director: ["Ann"], writer });
  assert.deepEqual(await enriched({ director: [], writer: [] }), { director, writer });
  fixtures.settings.useCredits = false;
  assert.deepEqual(await enriched(tmdb), { director, writer });
});

test("the cast row opens with the TMDB creators, directors or writers, as on Android", async () => {
  const { TmdbMetadataService, createMetaDetailsScreenMethods06, fixtures } = await setup();
  const { extractCast } =
    await import("../js/ui/screens/detail/metaDetailsScreenHelpers-03-meta-with-route-external-ids.js");
  const row = (meta) =>
    extractCast(meta).map((person) => `${person.name}/${person.character}/${person.tmdbId}`);
  const credits = {
    cast: [
      { id: 1, name: "Ann", character: "Herself" },
      { id: 2, name: "Bob", character: "Hero" }
    ],
    crew: [
      { id: 3, name: "Cid", job: "Writer" },
      { id: 1, name: "Ann", job: "Director", profile_path: "/ann.jpg" }
    ]
  };
  fixtures.respond = async () => ({ title: "Film", credits });
  const enrich = async (meta) => {
    const service = { fetchEnrichment: (options) => TmdbMetadataService.fetchEnrichment(options) };
    fixtures.TmdbMetadataService = service;
    fixtures.extractCast = extractCast;
    return createMetaDetailsScreenMethods06().enrichMeta.call({}, meta);
  };
  const addon = {
    id: "7",
    type: "movie",
    app_extras: { directors: [{ name: "Eve", tmdbId: 9 }], writers: [{ name: "Fay" }] },
    cast: ["Bob"]
  };
  assert.deepEqual(row(await enrich(addon)), ["Ann/Director/1", "Bob/Hero/2"]);
  const localized = await enrich({ ...addon, cast: ["Addon actor", "Bob"] });
  assert.deepEqual(row(localized), ["Ann/Director/1", "Bob/Hero/2"]);
  const { credits: tmdbCredits } = localized;
  const twice = { ...tmdbCredits, cast: [...tmdbCredits.cast, ...tmdbCredits.cast] };
  assert.equal(extractCast({ ...localized, credits: twice }).length, 2);
  const long = Array.from({ length: 40 }, (_, id) => ({ id: id + 50, name: `Actor ${id}` }));
  assert.equal(extractCast({ ...localized, credits: { cast: long } }).length, 19);
  assert.deepEqual(row({ ...localized, credits: { cast: [] }, cast: ["Addon actor"] }), [
    "Ann/Director/1",
    "Addon actor//null"
  ]);
  assert.match(extractCast(await enrich(addon))[0].photo, /image\.tmdb\.org.*\/ann\.jpg$/);
  credits.crew.pop();
  assert.deepEqual(row(await enrich({ id: "7", type: "movie" })), [
    "Cid/Writer/3",
    "Ann/Herself/1",
    "Bob/Hero/2"
  ]);
  fixtures.settings.useCredits = false;
  assert.deepEqual(row(await enrich(addon)), ["Eve/Director/9", "Fay/Writer/null", "Bob//null"]);
});

test("callers that never show people skip the credits request and its mapping", async () => {
  const { TmdbMetadataService, fixtures, calls } = await setup();
  fixtures.settings.language = "fr";
  fixtures.respond = async (url) => (url.pathname.endsWith("/videos") ? { results: [] } : tvData());
  const hero = await TmdbMetadataService.fetchEnrichment({
    tmdbId: "7",
    contentType: "series",
    includeCredits: false
  });
  assert.equal(hero.credits, null);
  assert.ok(calls.length > 0);
  assert.ok(calls.every((call) => !call.url.includes("credits")));
});

test("metadata uses packaged webOS transport with direct fallback; Tizen/browser use bounded fetch", async () => {
  const api = await setup();
  api.fixtures.webos = true;
  api.fixtures.respond = async () => tvData();
  await api.TmdbMetadataService.fetchEnrichment({ tmdbId: "7", contentType: "series" });
  assert.equal(api.calls[0].service, true);
  assert.equal(api.calls[0].maxResponseBytes, 5 * 1024 * 1024);
  api.fixtures.PluginServiceClient.fetch = async () => {
    throw Error("Service unavailable");
  };
  await api.TmdbMetadataService.fetchEnrichment({ tmdbId: "7", contentType: "series" });
  assert.ok(api.calls.some((call) => !call.service));
  api.fixtures.webos = false;
  api.fixtures.respond = () => new Promise(() => {});
  const pending = api.fetchTmdbJson("https://api.themoviedb.org/3/tv/7");
  const rejected = assert.rejects(pending, /timed out/);
  api.advance(60_001);
  await rejected;
  assert.equal(api.calls.at(-1).options.signal.aborted, true);
  assert.equal(api.timers.size, 0);
});

test("season failures are isolated and concurrency is limited to four like Android", async () => {
  const { TmdbMetadataService, fixtures, warnings } = await setup();
  let active = 0,
    peak = 0;
  fixtures.respond = async (url) => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    if (url.pathname.endsWith("/2")) {
      return {
        get episodes() {
          throw Error("offline");
        }
      };
    }
    return { episodes: [{ episode_number: 1, name: url.pathname.split("/").at(-1) }] };
  };
  const episodes = await TmdbMetadataService.fetchEpisodeEnrichment({
    tmdbId: "7",
    seasonNumbers: [1, 2, 3, 4, 5, 1]
  });
  assert.equal(peak, 4);
  assert.equal(episodes.size, 4);
  assert.equal(episodes.has("2:1"), false);
  assert.equal(episodes.get("5:1").title, "5");
  assert.equal(warnings.length, 1);
});

test("detail starts main and episode enrichment together, preserves dates and addon company data", async () => {
  const api = await setup();
  const main = deferred(),
    episodes = deferred(),
    started = [];
  api.fixtures.TmdbMetadataService = {
    fetchEnrichment: () => {
      started.push("main");
      return main.promise;
    },
    fetchEpisodeEnrichment: () => {
      started.push("episodes");
      return episodes.promise;
    }
  };
  const screen = { params: { itemId: "7", itemType: "series" } };
  const meta = {
    id: "7",
    type: "series",
    name: "Original",
    released: "2020-01-01",
    networks: [{ name: "Addon Network" }],
    productionCompanies: [{ name: "Addon Studio" }],
    videos: [{ season: 1, episode: 1, released: "2020-02-01" }]
  };
  const task = api.createMetaDetailsScreenMethods06().enrichMeta.call(screen, meta);
  await flush();
  assert.deepEqual(started, ["main", "episodes"]);
  main.resolve({ localizedTitle: "Translated", networks: [], productionCompanies: [] });
  episodes.resolve(new Map([["1:1", { title: "Translated Episode", airDate: "2099-01-01" }]]));
  const result = await task;
  assert.equal(result.name, "Translated");
  assert.equal(result.released, meta.released);
  assert.equal(result.videos[0].released, meta.videos[0].released);
  assert.equal(result.videos[0].title, "Translated Episode");
  assert.equal(result.networks, meta.networks);
  assert.equal(result.productionCompanies, meta.productionCompanies);
});

test("detail resolves route ID and keeps successful episode data when the main request fails", async () => {
  const api = await setup();
  const meta = {
    id: "custom:x",
    type: "series",
    name: "Original",
    videos: [{ season: 1, episode: 1 }]
  };
  api.fixtures.TmdbMetadataService = {
    fetchEnrichment: async () => {
      throw Error("main offline");
    },
    fetchEpisodeEnrichment: async () => new Map([["1:1", { title: "Episode" }]])
  };
  const result = await api
    .createMetaDetailsScreenMethods06()
    .enrichMeta.call({ params: { itemId: "7", itemType: "series" } }, meta);
  assert.equal(result.name, "Original");
  assert.equal(result.videos[0].title, "Episode");
  api.fixtures.settings.enabled = false;
  assert.equal(await api.createMetaDetailsScreenMethods06().enrichMeta.call({}, meta), meta);
});

test("special episodes and per-field opt-outs preserve addon data", async () => {
  const api = await setup();
  let requestedSeasons;
  const meta = {
    id: "7",
    type: "series",
    name: "Addon",
    networks: [{ name: "Addon Network" }],
    productionCompanies: [{ name: "Addon Studio" }],
    videos: [{ season: 0, episode: 1, title: "Original special" }, { episode: 1 }]
  };
  Object.assign(api.fixtures.settings, {
    useBasicInfo: false,
    useNetworks: false,
    useProductions: false
  });
  api.fixtures.TmdbMetadataService = {
    fetchEnrichment: async () => ({
      localizedTitle: "Translated",
      networks: [{ name: "TMDB Network" }],
      productionCompanies: [{ name: "TMDB Studio" }]
    }),
    fetchEpisodeEnrichment: async ({ seasonNumbers }) => {
      requestedSeasons = seasonNumbers;
      return new Map([["0:1", { title: "Translated special" }]]);
    }
  };
  const result = await api.createMetaDetailsScreenMethods06().enrichMeta.call({}, meta);
  assert.deepEqual(plain(requestedSeasons), [0]);
  assert.equal(result.videos[0].title, "Translated special");
  assert.equal(result.videos[1], meta.videos[1]);
  assert.equal(result.name, meta.name);
  assert.equal(result.networks, meta.networks);
  assert.equal(result.productionCompanies, meta.productionCompanies);
  api.fixtures.settings.useEpisodes = false;
  const disabled = await api.createMetaDetailsScreenMethods06().enrichMeta.call({}, meta);
  assert.equal(disabled.videos, meta.videos);
});

test("season posters load with episodes off without applying episode fields", async () => {
  const api = await setup();
  const meta = {
    id: "7",
    type: "series",
    name: "Addon",
    videos: [{ season: 1, episode: 1, title: "Addon title" }]
  };
  Object.assign(api.fixtures.settings, { useEpisodes: false, useSeasonPosters: true });
  api.fixtures.respond = async (url) =>
    url.pathname.endsWith("/season/1")
      ? { poster_path: "/season1.jpg", episodes: [{ episode_number: 1, name: "TMDB title" }] }
      : tvData();

  const result = await api
    .createMetaDetailsScreenMethods06()
    .enrichMeta.call({ params: { itemId: "7", itemType: "series" } }, meta);

  assert.equal(result.videos[0].title, "Addon title");
  assert.equal(
    api.TmdbMetadataService.seasonPoster("7", 1),
    "https://image.tmdb.org/t/p/w500/season1.jpg"
  );
});

test("season posters are fetched and cached while Episodes is off, like Android TV", async () => {
  const api = await setup();
  const { TmdbMetadataService, fixtures, calls } = api;
  fixtures.settings.useEpisodes = false;
  fixtures.settings.useSeasonPosters = true;
  fixtures.respond = async () => ({
    poster_path: "/season1.jpg",
    episodes: [{ episode_number: 1, name: "Pilot", overview: "Plot" }]
  });
  const episodes = await TmdbMetadataService.fetchEpisodeEnrichment({
    tmdbId: "1000",
    seasonNumbers: [1]
  });
  assert.equal(calls.length, 1);
  assert.equal(episodes.size, 0);
  assert.equal(
    TmdbMetadataService.seasonPoster("1000", 1),
    "https://image.tmdb.org/t/p/w500/season1.jpg"
  );

  fixtures.settings.useSeasonPosters = false;
  await TmdbMetadataService.fetchEpisodeEnrichment({ tmdbId: "1001", seasonNumbers: [1] });
  assert.equal(calls.length, 1);
  assert.equal(TmdbMetadataService.seasonPoster("1001", 1), "");
});

async function loadScreen(
  api,
  enrichment,
  extractCast = () => ["cast"],
  progressPromise = null,
  onScreen = () => {}
) {
  const meta = {
    id: "7",
    type: api.fixtures.contentType || "series",
    name: "Original",
    videos: api.fixtures.videos || []
  };
  Object.assign(api.fixtures, {
    metaRepository: { getMetaFromAllAddons: async () => ({ status: "success", data: meta }) },
    savedLibraryRepository: { isSaved: async () => false },
    watchProgressRepository: { getResumeByContentId: async () => null },
    watchedItemsRepository: { isWatched: async () => false, getAll: async () => [] },
    getDetailAllProgressPromise: async () => progressPromise || api.fixtures.progressItems || [],
    mdbListRepository: {
      getCachedRatingsForMeta: () => null,
      getRatingsForMeta: async () => null,
      ...api.fixtures.mdbListRepository
    },
    metaWithRouteExternalIds: (meta) => meta,
    isDetailTitleWatched: async () => false,
    buildResumeContentIds: () => [],
    buildDetailContentReference: () => ({}),
    hasCompletedSimklMovieProgress: () => false,
    hasInProgressSimklMovieProgress: () => false,
    normalizeEpisodes: (videos) => videos,
    extractCast,
    isSimklProgressSourceSelected: () => false,
    resolveTrailerSource: () => null,
    addonRatingsBySeason: () => ({}),
    mergeSeasonRatings: () => ({})
  });
  const screen = {
    ...api.createMetaDetailsScreenMethods03(),
    detailLoadToken: 1,
    params: { itemId: "7", itemType: meta.type },
    updates: [],
    resolveCanonicalDetailItemId: async (id) => id,
    enrichMeta: () => enrichment.promise,
    render(value) {
      this.initial = value;
    },
    updateRenderedDetailSections(value) {
      this.updates.push(value);
    },
    buildEpisodeState(...args) {
      this.episodeState = args;
    },
    getLatestSeriesProgress(progress) {
      return progress;
    },
    computeNextEpisodeToWatch() {},
    resolveInitialSelectedSeason() {},
    refreshLibraryMembership() {},
    searchContinueWatchingSources() {},
    maybeAutoOpenContinueWatchingStream() {},
    playbackRequests: 0,
    maybePlayOnLoad() {
      this.playbackRequests++;
    },
    refreshTrailerSource() {},
    refreshRatingSource() {},
    loadTraktComments() {},
    fetchMoreLikeThis: async () => [],
    loadMdbListRatings() {},
    fetchMovieCollection: async () => ({ items: [], name: "" }),
    fetchSeriesRatingsBySeason: api.fixtures.fetchSeriesRatingsBySeason || (async () => ({}))
  };
  onScreen(screen);
  await api.createMetaDetailsScreenMethods03().loadDetail.call(screen);
  await flush();
  return screen;
}

test("late enrichment updates the already-rendered page, but cannot update a different route", async () => {
  for (const navigateAway of [false, true]) {
    const api = await setup(),
      enrichment = deferred();
    const screen = await loadScreen(api, enrichment);
    assert.equal(screen.initial.name, "Original");
    api.advance(15_000);
    await flush();
    assert.equal(screen.meta.name, "Original");
    if (navigateAway) screen.detailLoadToken++;
    enrichment.resolve({ id: "7", type: "series", name: "Translated", videos: [] });
    await flush();
    assert.equal(screen.meta.name, navigateAway ? "Original" : "Translated");
  }
});

test("navigation during cast fallback cannot overwrite the next page's cast", async () => {
  const api = await setup(),
    enrichment = deferred(),
    fallback = deferred();
  const screen = await loadScreen(api, enrichment, () => []);
  screen.fetchTmdbCastFallback = () => fallback.promise;
  enrichment.resolve({ id: "7", type: "series", name: "Translated", videos: [] });
  await flush();
  screen.detailLoadToken++;
  screen.castItems = ["Next page cast"];
  const updateCount = screen.updates.length;
  fallback.resolve(["Old page cast"]);
  await flush();
  assert.deepEqual(screen.castItems, ["Next page cast"]);
  assert.equal(screen.updates.length, updateCount);
});

test("late metadata rebuilds episode state from current progress and watched items", async () => {
  const api = await setup(),
    enrichment = deferred();
  const screen = await loadScreen(api, enrichment);
  const progress = [{ contentId: "7", season: 1, episode: 1, positionMs: 50 }];
  const watched = [{ contentId: "7", season: 1, episode: 2 }];
  api.fixtures.progressItems = progress;
  api.fixtures.watchedItemsRepository.getAll = async () => watched;
  enrichment.resolve({ id: "7", type: "series", name: "Translated", videos: [] });
  await flush();
  assert.equal(screen.episodeState[1], watched);
  assert.deepEqual(screen.episodeState[0], progress);
});

test("ratings start and finish while remote progress remains pending; stale metadata cannot start them", async () => {
  for (const stale of [false, true]) {
    const api = await setup(),
      progress = deferred(),
      enrichment = deferred();
    let ratingsLoaded = false,
      episodeRatingsLoaded = false,
      screen;
    api.fixtures.videos = [{ season: 1, episode: 1 }];
    api.fixtures.fetchSeriesRatingsBySeason = async (_meta, episodes) => {
      assert.equal(episodes.length, 1);
      episodeRatingsLoaded = true;
      return {};
    };
    api.fixtures.mdbListRepository = {
      getRatingsForMeta: async (meta) => {
        assert.equal(meta.id, "7");
        ratingsLoaded = true;
        return { ratings: { imdb: 8 } };
      }
    };
    const loading = loadScreen(
      api,
      enrichment,
      () => ["cast"],
      progress.promise,
      (value) => {
        screen = value;
        if (stale) queueMicrotask(() => screen.detailLoadToken++);
      }
    );
    await flush();
    assert.equal(ratingsLoaded, !stale);
    assert.equal(episodeRatingsLoaded, !stale);
    if (!stale) {
      // Android draws the page with the metadata and applies the progress later.
      api.advance(150);
      await flush();
      assert.equal(screen.initial?.name, "Original", "remote progress must not hold the page");
      assert.equal(screen.playbackRequests, 0, "playback waits for the resume point");
      const watched = [{ contentId: "7", season: 1, episode: 1 }];
      progress.resolve(watched);
      await loading;
      await flush();
      assert.deepEqual(screen.episodeState[0], watched);
      assert.equal(screen.updates.length > 0, true, "late progress updates the visible page");
      assert.equal(screen.playbackRequests, 1);
      continue;
    }
    progress.resolve([]);
    await loading;
    assert.equal(screen.initial, undefined, "a page left behind is never drawn");
  }
});

test("details follow the add-on order of the setting and wait for slow add-ons", async () => {
  const episodes = [{ season: 1, episode: 1 }];
  const answer = (name) => ({
    status: "success",
    data: { id: "7", type: "series", name, videos: episodes }
  });
  const missing = { status: "error", message: "Meta not found", code: 404 };
  for (const { external, addonBaseUrl = "https://catalog.example", answers, order } of [
    { external: true, addonBaseUrl: "", answers: { all: answer("all") }, order: ["all"] },
    { external: true, answers: { all: answer("all") }, order: ["all"] },
    {
      external: true,
      answers: { all: missing, catalog: answer("catalog") },
      order: ["all", "catalog"]
    },
    { external: false, answers: { catalog: answer("catalog") }, order: ["catalog"] },
    {
      external: false,
      answers: { catalog: missing, all: answer("all") },
      order: ["catalog", "all"]
    }
  ]) {
    const api = await setup();
    const asked = [];
    const pending = { all: deferred(), catalog: deferred() };
    const ask = (who) => {
      asked.push(who);
      return pending[who].promise;
    };
    let screen;
    const loading = loadScreen(api, deferred(), undefined, null, (value) => {
      screen = value;
      screen.params.addonBaseUrl = addonBaseUrl;
      api.fixtures.LayoutPreferences = { get: () => ({ preferExternalMetaAddonDetail: external }) };
      api.fixtures.metaRepository = {
        getMeta: () => ask("catalog"),
        getMetaFromAllAddons: () => ask("all")
      };
    });
    for (const who of order) {
      await flush();
      api.advance(15_000);
      await flush();
      assert.equal(screen.initial, undefined, "the page must wait for the add-on");
      pending[who].resolve(answers[who]);
    }
    await loading;
    assert.deepEqual(asked, order);
    assert.equal(screen.initial.name, order[order.length - 1]);
    assert.deepEqual(plain(screen.episodes), episodes);
  }
});

test("without details the page shows the error, except for a TMDB title", async () => {
  const failed = { status: "error", attemptedAddonNames: ["Addon"], failures: [] };
  for (const [itemId, tmdbAnswers] of [
    ["7", true],
    ["tmdb:7", false],
    ["tmdb:7", true]
  ]) {
    const api = await setup();
    if (tmdbAnswers) api.fixtures.respond = async () => tvData();
    let error;
    const screen = await loadScreen(api, deferred(), undefined, null, (value) => {
      Object.assign(value.params, { itemId, addonBaseUrl: "https://catalog.example" });
      value.renderError = (...args) => (error = args);
      api.fixtures.LayoutPreferences = { get: () => ({}) };
      api.fixtures.metaRepository = {
        getMeta: async () => ({ status: "error", message: "catalog" }),
        getMetaFromAllAddons: async () => failed
      };
    });
    if (itemId === "tmdb:7" && tmdbAnswers) {
      assert.equal(error, undefined);
      assert.equal(screen.initial.name, tvData().name);
    } else {
      assert.deepEqual(error, [failed, "series", itemId]);
      assert.equal(screen.initial, undefined);
      assert.equal(screen.playbackRequests, 0);
    }
  }
});

test("a slow add-on cannot hold a Continue Watching card, which opens its own episode", async () => {
  const api = await setup();
  let screen, target;
  const loading = loadScreen(api, deferred(), undefined, null, (value) => {
    screen = value;
    Object.assign(screen.params, {
      autoOpenContinueWatching: true,
      resumeVideoId: "7:2:3",
      resumeSeason: 2,
      resumeEpisode: 3
    });
    screen.maybeAutoOpenContinueWatchingStream = () => {
      target = api
        .createMetaDetailsScreenMethods05()
        .findContinueWatchingEpisodeTarget.call(screen);
    };
    api.fixtures.metaRepository = { getMetaFromAllAddons: () => new Promise(() => {}) };
  });
  await flush();
  api.advance(4_500);
  await loading;
  assert.deepEqual(plain(target), { id: "7:2:3", season: 2, episode: 3, title: "" });
});

test("a failed tracking request leaves the detail page usable", async () => {
  const api = await setup();
  const screen = await loadScreen(
    api,
    deferred(),
    () => ["cast"],
    Promise.reject(new Error("offline"))
  );
  assert.equal(screen.initial.name, "Original");
  assert.equal(screen.playbackRequests, 1);
});

test("late progress does not move a season the viewer picked", async () => {
  const api = await setup(),
    progress = deferred();
  let screen;
  const loading = loadScreen(
    api,
    deferred(),
    () => ["cast"],
    progress.promise,
    (value) => {
      screen = value;
      screen.resolveInitialSelectedSeason = (_progress, items) => (items.length ? 3 : 1);
    }
  );
  await flush();
  api.advance(150);
  await flush();
  assert.equal(screen.selectedSeason, 1);
  screen.selectedSeason = 2;
  progress.resolve([{ contentId: "7", season: 3, episode: 1 }]);
  await loading;
  await flush();
  assert.equal(screen.selectedSeason, 2);
});

test("prefetched ratings are reused, stale completions are ignored, and enriched IDs remain a fallback", async () => {
  const api = await setup();
  let requests = 0;
  api.fixtures.metaWithRouteExternalIds = (meta) => meta;
  api.fixtures.mdbListRepository = {
    getRatingsForMeta: async () => {
      requests++;
      return { ratings: { imdb: 9 }, hasImdbRating: true };
    }
  };
  const screen = {
    detailLoadToken: 1,
    params: { itemId: "7", itemType: "series" },
    meta: { name: "Fresh" },
    updateRenderedDetailSections() {}
  };
  const load = api.createMetaDetailsScreenMethods07().loadMdbListRatings;
  await load.call(screen, {}, 1, Promise.resolve({ ratings: { imdb: 8 }, hasImdbRating: true }));
  assert.equal(requests, 0);
  assert.equal(screen.meta.mdbListRatings.imdb, 8);
  assert.equal(screen.meta.name, "Fresh");
  await load.call(screen, {}, 1, Promise.resolve(null));
  assert.equal(requests, 1);
  const pending = deferred();
  const stale = load.call(screen, {}, 1, pending.promise);
  screen.detailLoadToken++;
  pending.resolve({ ratings: { imdb: 1 } });
  await stale;
  assert.equal(screen.meta.mdbListRatings.imdb, 9);
  assert.equal(requests, 1);
});

test("Continue Watching Back resumes interrupted enrichment and preserves the detail snapshot", async () => {
  for (const [contentType, leaveAgain] of [
    ["series", false],
    ["series", true],
    ["movie", false],
    ["movie", true]
  ]) {
    const api = await setup(),
      enrichment = deferred();
    Object.assign(api.fixtures, {
      contentType,
      videos: contentType === "series" ? [{ id: "7:1:1", season: 1, episode: 1 }] : [],
      Router: { getCurrent: () => "detail" },
      ScreenUtils: { show() {} },
      hasMdbListRatings: () => true,
      captureHorizontalScrollMap: () => ({ cast: 240 })
    });
    let snapshot,
      enrichmentCalls = 0;
    const screen = await loadScreen(
      api,
      enrichment,
      (meta) => [{ name: "Actor", photo: meta.credits ? "https://example.com/actor.jpg" : "" }],
      null,
      (screen) => {
        Object.assign(
          screen,
          api.createMetaDetailsScreenMethods01(),
          api.createMetaDetailsScreenMethods02(),
          {
            maybeAutoOpenContinueWatchingStream:
              api.createMetaDetailsScreenMethods05().maybeAutoOpenContinueWatchingStream,
            findContinueWatchingEpisodeTarget:
              api.createMetaDetailsScreenMethods05().findContinueWatchingEpisodeTarget,
            container: { querySelector: () => ({ scrollTop: 120 }) },
            captureDetailFocus: () => ({ rail: "cast", index: 2 }),
            stopTrailerPlayback() {},
            cancelTraktCommentsRequest() {},
            bindTrailerProxyMessaging() {},
            refreshEpisodePlaybackState: async () => {},
            navigateToStreamScreenForMovie() {
              snapshot = this.captureRouteState();
              this.detailLoadToken++;
            },
            navigateToStreamScreenForEpisode() {
              this.navigateToStreamScreenForMovie();
            },
            enrichMeta() {
              enrichmentCalls++;
              return enrichment.promise;
            }
          }
        );
        screen.params.autoOpenContinueWatching = true;
      }
    );
    assert.equal(snapshot.detailEnrichmentComplete, false);
    assert.equal(snapshot.castItems[0].photo, "");
    snapshot.selectedSeason = 3;
    await screen.mount(screen.params, { isBackNavigation: true, restoredState: snapshot });
    assert.equal(enrichmentCalls, 1);
    assert.equal(screen.initial.name, "Original");
    assert.deepEqual(plain(screen.pendingFocusRestore), { rail: "cast", index: 2 });
    assert.equal(screen.restoredContentScrollTop, 120);
    assert.equal(screen.restoredTrackScrollLeftByKey.cast, 240);
    if (leaveAgain) screen.detailLoadToken++;
    enrichment.resolve({
      id: "7",
      type: contentType,
      name: "Enriched",
      videos: [],
      credits: { cast: [] }
    });
    await flush();
    assert.equal(screen.castItems[0].photo, leaveAgain ? "" : "https://example.com/actor.jpg");
    assert.equal(screen.detailEnrichmentComplete, !leaveAgain);
    assert.equal(screen.selectedSeason, 3, "enrichment preserves the restored season");
    if (!leaveAgain) {
      const completed = screen.captureRouteState();
      await screen.mount(screen.params, { isBackNavigation: true, restoredState: completed });
      await flush();
      assert.equal(enrichmentCalls, 1, "completed enrichment is not restarted on Back");
      assert.equal(screen.castItems[0].photo, "https://example.com/actor.jpg");
    }
  }
});

test("stored MDBList ratings are in the first frame of Details", async () => {
  const api = await setup();
  const ratings = { imdb: 8.1 };
  api.fixtures.mdbListRepository = {
    getCachedRatingsForMeta: (meta, itemId, itemType) => {
      assert.deepEqual([meta.id, itemId, itemType], ["7", "7", "series"]);
      return { ratings, hasImdbRating: true };
    }
  };
  const screen = await loadScreen(api, deferred());
  assert.equal(screen.initial.mdbListRatings, ratings);
  assert.equal(screen.initial.showMdbListImdb, true);
  assert.equal(screen.meta, screen.initial);
});
