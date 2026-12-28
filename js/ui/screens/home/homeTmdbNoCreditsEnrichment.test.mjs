import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { isLiveContinueWatchingItem } from "./liveContinueWatching.js";

function stripModule(source) {
  return source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");
}

const [src26, src27] = await Promise.all([
  readFile(new URL("./homeScreenMethods-26-build-next-up-items.js", import.meta.url), "utf8").then(
    stripModule
  ),
  readFile(
    new URL("./homeScreenMethods-27-enrich-continue-watching.js", import.meta.url),
    "utf8"
  ).then(stripModule)
]);

test("Home CW and Hero TMDB fetchEnrichment callers pass includeCredits: false", async () => {
  const fetchCalls = [];
  const tmdbMetaStub = {
    fetchEnrichment: async (params) => {
      fetchCalls.push(params);
      return { localizedTitle: "Localized", description: "Desc", backdrop: "https://img/bg.jpg" };
    },
    fetchEpisodeEnrichment: async () => new Map()
  };

  // 1. homeScreenMethods-26: enrichContinueWatchingMetaWithTmdb
  const ctx26 = vm.createContext({
    console,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Map,
    Set,
    Promise,
    Object,
    JSON,
    Math,
    watchedItemsShareIdentity: () => false,
    EpisodeShuffleStore: { get: () => ({ enabled: false }) },
    selectShuffleEpisode: () => null,
    episodeKey: (p) => `${p.season}:${p.episode}`,
    ProfileManager: { getActiveProfileId: () => "p1" },
    NoNextUpSeedStore: { all: () => ({}), save: () => {} },
    earliestUpcomingReleaseMs: () => null,
    isNoNextUpStillConfirmed: () => false,
    noNextUpRecheckAt: () => 0,
    isLiveContinueWatchingItem,
    internals: {
      watchProgressRepository: {},
      ContinueWatchingPreferences: { getDismissedNextUpKeys: () => [] },
      TmdbService: { ensureTmdbId: async () => 12345 },
      TmdbMetadataService: tmdbMetaStub,
      TmdbSettingsStore: {
        get: () => ({
          enabled: true,
          enrichContinueWatching: true,
          useBasicInfo: true,
          useArtwork: true,
          useDetails: true,
          useEpisodes: false,
          language: "en"
        })
      },
      LocalStore: { get: () => ({}), set: () => {} },
      TMDB_API_KEY: "test-key",
      shouldKeepNextUpForAiringSetting: () => true,
      CW_DISPLAY_SNAPSHOT_KEY: "snap",
      CW_MAX_NEXT_UP_CONCURRENCY: 4,
      CW_MAX_NEXT_UP_LOOKUPS: 24,
      CW_NEXT_UP_META_TIMEOUT_MS: 1800,
      resolveNextUpCandidates: async () => [],
      shouldSurfaceNextUpForUntrackedSeries: () => true,
      firstNonEmpty: (...vals) => vals.find(Boolean) || "",
      prettyId: (v) => String(v || ""),
      resolveImdbRating: () => null,
      withTimeout: async (p) => p,
      isSeriesTypeForContinueWatching: (t) => t === "series",
      findEpisodeEntry: () => null,
      hasEpisodeAiredForContinueWatching: () => true,
      resolveNextUpReleaseState: () => ({}),
      getContinueWatchingNextUpSeedOptions: () => ({}),
      writeContinueWatchingDisplaySnapshot: () => {}
    }
  });
  ctx26.globalThis = ctx26;
  vm.runInContext(`${src26}\nglobalThis.api = createHomeScreenMethods26();`, ctx26);
  await ctx26.api.enrichContinueWatchingMetaWithTmdb(
    { id: "tt1", type: "series", name: "Show" },
    { contentId: "tt1", contentType: "series" }
  );

  // 2. homeScreenMethods-27: enrichHero
  const ctx27 = vm.createContext({
    console,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Map,
    Set,
    Promise,
    Object,
    Math,
    resolveContinueWatchingEpisodeRating: async () => null,
    dedupeContinueWatchingInProgress: (items) => items,
    isServerContentId: () => false,
    resolveContinueWatchingSeriesContentId: (id) => id,
    isLiveContinueWatchingItem,
    internals: {
      Router: { getCurrent: () => "home" },
      mapWithConcurrency: async (items, _c, fn) => Promise.all(items.map(fn)),
      TmdbService: { ensureTmdbId: async () => 54321 },
      TmdbMetadataService: tmdbMetaStub,
      TmdbSettingsStore: {
        get: () => ({
          enabled: true,
          modernHomeEnabled: true,
          useBasicInfo: true,
          useArtwork: true,
          language: "en"
        })
      },
      TMDB_API_KEY: "test-key",
      CW_MAX_ENRICHMENT_CONCURRENCY: 4,
      CW_MAX_VISIBLE_ITEMS: 300,
      firstNonEmpty: (...vals) => vals.find(Boolean) || "",
      prettyId: (v) => String(v || ""),
      resolveImdbRating: () => null,
      parseRuntimeMinutes: () => 0,
      isCollectionFolderItem: () => false,
      normalizeCollectionFolderItem: (x) => x,
      normalizeHomeRowItem: (_r, x) => x,
      withTimeout: async (p) => p,
      isSeriesTypeForContinueWatching: (t) => t === "series",
      findEpisodeEntry: () => null,
      sortContinueWatchingItemsForDisplay: (x) => x,
      normalizeCatalogItem: (x) => x,
      isCloudContinueWatchingItem: () => false,
      needsContinueWatchingMetadataRefresh: () => false,
      applyCachedContinueWatchingEnrichment: (x) => x,
      saveContinueWatchingEnrichments: () => {}
    }
  });
  ctx27.globalThis = ctx27;
  vm.runInContext(`${src27}\nglobalThis.api = createHomeScreenMethods27();`, ctx27);
  const heroScreen = Object.assign(Object.create(ctx27.api), { layoutMode: "classic", rows: [] });
  await heroScreen.enrichHeroTitle({ id: "tt2", type: "series", name: "Classic Hero" });

  assert.equal(fetchCalls.length, 2);
  assert.deepEqual(
    fetchCalls.map((c) => ({ tmdbId: c.tmdbId, includeCredits: c.includeCredits })),
    [
      { tmdbId: 12345, includeCredits: false },
      { tmdbId: 54321, includeCredits: false }
    ]
  );
});

test("CW and Next Up enrichment skip eager episode rating lookups at boot while keeping inline ratings and cache hits", async () => {
  let externalRatingCalls = 0;
  let fetchMetaCalls = 0;

  const ctx27 = vm.createContext({
    console,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Map,
    Set,
    Promise,
    Object,
    Math,
    resolveContinueWatchingEpisodeRating: async () => {
      externalRatingCalls += 1;
      return 8.5;
    },
    dedupeContinueWatchingInProgress: (items) => items,
    isServerContentId: () => false,
    resolveContinueWatchingSeriesContentId: (id) => id,
    isLiveContinueWatchingItem,
    internals: {
      Router: { getCurrent: () => "home" },
      mapWithConcurrency: async (items, _c, fn) => Promise.all(items.map(fn)),
      TmdbService: {},
      TmdbMetadataService: {},
      TmdbSettingsStore: {},
      TMDB_API_KEY: "",
      CW_MAX_ENRICHMENT_CONCURRENCY: 4,
      CW_MAX_VISIBLE_ITEMS: 300,
      firstNonEmpty: (...vals) => vals.find((v) => v != null && v !== "") || "",
      prettyId: (v) => String(v || ""),
      resolveImdbRating: () => 7.8,
      parseRuntimeMinutes: () => 45,
      isCollectionFolderItem: () => false,
      normalizeCollectionFolderItem: (x) => x,
      normalizeHomeRowItem: (_r, x) => x,
      withTimeout: async (p) => p,
      isSeriesTypeForContinueWatching: (t) => t === "series",
      findEpisodeEntry: (videos, s, e) =>
        (videos || []).find((v) => v.season === s && v.episode === e) || null,
      sortContinueWatchingItemsForDisplay: (x) => x,
      normalizeCatalogItem: (x) => x,
      isCloudContinueWatchingItem: () => false,
      needsContinueWatchingMetadataRefresh: (items) => !items[0]?.poster,
      applyCachedContinueWatchingEnrichment: (x) => x,
      saveContinueWatchingEnrichments: () => {}
    }
  });
  ctx27.globalThis = ctx27;
  vm.runInContext(`${src27}\nglobalThis.api = createHomeScreenMethods27();`, ctx27);

  const screen27 = Object.assign(Object.create(ctx27.api), {
    layoutPrefs: {},
    async fetchMetaForContinueWatching(_type, contentId) {
      fetchMetaCalls += 1;
      return {
        id: contentId,
        type: "series",
        name: `Show ${contentId}`,
        poster: "https://img/p.jpg",
        videos: [
          {
            id: `${contentId}:1:1`,
            season: 1,
            episode: 1,
            title: "Pilot",
            imdbRating: contentId === "tt1001" ? 8.9 : null
          }
        ]
      };
    },
    async enrichContinueWatchingMetaWithTmdb(meta) {
      return meta;
    },
    async buildNextUpItems() {
      return [];
    }
  });

  // Cached series item lacking episodeImdbRating must NOT trigger a network metadata re-fetch.
  const cachedSeries = {
    contentId: "tt1000",
    contentType: "series",
    season: 1,
    episode: 1,
    title: "Cached Show",
    poster: "https://img/cached.jpg"
  };
  const uncachedWithInlineRating = {
    contentId: "tt1001",
    contentType: "series",
    season: 1,
    episode: 1,
    title: "Show tt1001"
  };
  const uncachedWithoutInlineRating = {
    contentId: "tt1002",
    contentType: "series",
    season: 1,
    episode: 1,
    title: "Show tt1002"
  };

  const cwResult = await screen27.enrichContinueWatching([
    cachedSeries,
    uncachedWithInlineRating,
    uncachedWithoutInlineRating
  ]);
  assert.equal(
    fetchMetaCalls,
    2,
    "cached series item without episodeImdbRating must reuse cached metadata"
  );
  assert.equal(
    externalRatingCalls,
    0,
    "enrichContinueWatching must not eagerly fetch external episode ratings"
  );
  assert.equal(cwResult.find((item) => item.contentId === "tt1001")?.episodeImdbRating, 8.9);
  assert.equal(cwResult.find((item) => item.contentId === "tt1002")?.episodeImdbRating, null);

  // Verify buildNextUpItems preserves inline addon rating without external lookup.
  const ctx26 = vm.createContext({
    console,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Map,
    Set,
    Promise,
    Object,
    JSON,
    Math,
    watchedItemsShareIdentity: () => false,
    EpisodeShuffleStore: { get: () => ({ enabled: false }) },
    selectShuffleEpisode: () => null,
    episodeKey: (p) => `${p.season}:${p.episode}`,
    ProfileManager: { getActiveProfileId: () => "p1" },
    NoNextUpSeedStore: { all: () => ({}), save: () => {} },
    earliestUpcomingReleaseMs: () => null,
    isNoNextUpStillConfirmed: () => false,
    noNextUpRecheckAt: () => 0,
    isLiveContinueWatchingItem,
    internals: {
      watchProgressRepository: {
        isHiddenForContinueWatching: () => false,
        isTrackedAsWatching: () => true
      },
      ContinueWatchingPreferences: { getDismissedNextUpKeys: () => [] },
      TmdbService: {},
      TmdbMetadataService: {},
      TmdbSettingsStore: { get: () => ({ enabled: false }) },
      LocalStore: { get: () => ({}), set: () => {} },
      TMDB_API_KEY: "",
      shouldKeepNextUpForAiringSetting: () => true,
      CW_DISPLAY_SNAPSHOT_KEY: "snap",
      CW_MAX_NEXT_UP_CONCURRENCY: 4,
      CW_MAX_NEXT_UP_LOOKUPS: 24,
      CW_NEXT_UP_META_TIMEOUT_MS: 1800,
      resolveNextUpCandidates: async (candidates, resolver, { maxLookups }) => {
        const out = [];
        for (const candidate of candidates.slice(0, maxLookups)) {
          const res = await resolver(candidate);
          if (res) out.push(res);
        }
        return out;
      },
      shouldSurfaceNextUpForUntrackedSeries: () => true,
      firstNonEmpty: (...vals) => vals.find(Boolean) || "",
      prettyId: (v) => String(v || ""),
      resolveImdbRating: () => 8.0,
      withTimeout: async (p) => p,
      isSeriesTypeForContinueWatching: (t) => t === "series",
      findEpisodeEntry: (videos, s, e) =>
        (videos || []).find((v) => v.season === s && v.episode === e) || null,
      hasEpisodeAiredForContinueWatching: () => true,
      resolveNextUpReleaseState: () => ({ hasAired: true }),
      getContinueWatchingNextUpSeedOptions: () => ({}),
      writeContinueWatchingDisplaySnapshot: () => {}
    }
  });
  ctx26.globalThis = ctx26;
  vm.runInContext(`${src26}\nglobalThis.api = createHomeScreenMethods26();`, ctx26);

  const screen26 = Object.assign(Object.create(ctx26.api), {
    shuffleVisit: 1,
    layoutPrefs: { showUnairedNextUp: true },
    buildWatchedEpisodeIndex: () => new Map(),
    fetchMetaForContinueWatching: async (_type, contentId) => ({
      id: contentId,
      type: "series",
      name: `Series ${contentId}`,
      poster: "https://img/p.jpg",
      videos: [
        {
          id: `${contentId}:1:2`,
          season: 1,
          episode: 2,
          title: "Episode 2",
          imdbRating: contentId === "tt3000" ? 8.4 : null,
          released: "2024-01-01T00:00:00.000Z"
        }
      ]
    }),
    resolveNextUpEpisode: (meta) => meta.videos[0],
    enrichContinueWatchingMetaWithTmdb: async (meta) => meta
  });

  const nextUp = await screen26.buildNextUpItems({
    nextUpProgressCandidates: [
      { contentId: "tt3000", contentType: "series", season: 1, episode: 1, updatedAt: 2000 },
      { contentId: "tt3001", contentType: "series", season: 1, episode: 1, updatedAt: 1000 }
    ]
  });
  assert.equal(nextUp.length, 2);
  assert.equal(nextUp.find((item) => item.contentId === "tt3000")?.episodeImdbRating, 8.4);
  assert.equal(nextUp.find((item) => item.contentId === "tt3001")?.episodeImdbRating, null);
});

test("on-demand ensureContinueWatchingHeroEpisodeRating resolves, deduplicates, guards stale loads, and is invoked from ensureHeroMdbListRatings", async () => {
  let ratingLookups = 0;
  let applyHeroCalls = 0;
  let currentRoute = "home";
  const saved = [];
  let resolveDeferred = null;

  const ctx = vm.createContext({
    console,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Map,
    Set,
    Promise,
    Object,
    Math,
    resolveContinueWatchingEpisodeRating: async (hero) => {
      ratingLookups += 1;
      if (hero.contentId === "tt9999999") {
        return new Promise((resolve) => {
          resolveDeferred = resolve;
        });
      }
      return 9.1;
    },
    dedupeContinueWatchingInProgress: (items) => items,
    isServerContentId: () => false,
    resolveContinueWatchingSeriesContentId: (id) => id,
    isLiveContinueWatchingItem,
    internals: {
      Router: { getCurrent: () => currentRoute },
      mapWithConcurrency: async (items, _c, fn) => Promise.all(items.map(fn)),
      TmdbService: {},
      TmdbMetadataService: {},
      TmdbSettingsStore: {},
      TMDB_API_KEY: "",
      CW_MAX_ENRICHMENT_CONCURRENCY: 4,
      CW_MAX_VISIBLE_ITEMS: 300,
      firstNonEmpty: (...vals) => vals.find(Boolean) || "",
      prettyId: (v) => String(v || ""),
      resolveImdbRating: () => null,
      parseRuntimeMinutes: () => 0,
      isCollectionFolderItem: () => false,
      normalizeCollectionFolderItem: (x) => x,
      normalizeHomeRowItem: (_r, x) => x,
      withTimeout: async (p) => p,
      isSeriesTypeForContinueWatching: (t) => t === "series",
      findEpisodeEntry: () => null,
      sortContinueWatchingItemsForDisplay: (x) => x,
      normalizeCatalogItem: (x) => x,
      isCloudContinueWatchingItem: () => false,
      needsContinueWatchingMetadataRefresh: () => false,
      applyCachedContinueWatchingEnrichment: (x) => x,
      saveContinueWatchingEnrichments: (items) => saved.push(...items)
    }
  });
  ctx.globalThis = ctx;
  vm.runInContext(`${src27}\nglobalThis.api = createHomeScreenMethods27();`, ctx);

  const cwSeriesHero = {
    heroSource: "continueWatching",
    contentId: "tt0944947",
    id: "tt0944947",
    contentType: "series",
    type: "series",
    season: 1,
    episode: 2,
    title: "Game of Thrones",
    episodeImdbRating: null
  };
  const screen = Object.assign(Object.create(ctx.api), {
    homeLoadToken: 7,
    heroItem: cwSeriesHero,
    continueWatchingDisplay: [cwSeriesHero],
    continueWatchingRenderedItems: [cwSeriesHero],
    applyHeroToDom: () => {
      applyHeroCalls += 1;
    }
  });

  // 1. Concurrent lookups deduplicate and patch hero + display + cache.
  const [r1, r2] = await Promise.all([
    screen.ensureContinueWatchingHeroEpisodeRating(cwSeriesHero),
    screen.ensureContinueWatchingHeroEpisodeRating(cwSeriesHero)
  ]);
  assert.equal(r1, 9.1);
  assert.equal(r2, 9.1);
  assert.equal(ratingLookups, 1, "concurrent hero rating lookups must deduplicate");
  assert.equal(screen.heroItem.episodeImdbRating, 9.1);
  assert.equal(screen.continueWatchingDisplay[0].episodeImdbRating, 9.1);
  assert.equal(screen.continueWatchingRenderedItems[0].episodeImdbRating, 9.1);
  assert.equal(applyHeroCalls, 1);
  assert.equal(saved.length, 1);

  // 2. Subsequent focus with populated rating skips lookup.
  const r3 = await screen.ensureContinueWatchingHeroEpisodeRating(screen.heroItem);
  assert.equal(r3, 9.1);
  assert.equal(ratingLookups, 1);

  // 2b. Navigating back through a stale rendered card reuses the cached rating
  // and restores it on the hero, display, and rendered row without a new lookup.
  const staleRenderedCard = { ...cwSeriesHero };
  screen.continueWatchingRenderedItems = [staleRenderedCard];
  screen.continueWatchingDisplay = [staleRenderedCard];
  screen.heroItem = staleRenderedCard;
  const cachedRating = await screen.ensureContinueWatchingHeroEpisodeRating(staleRenderedCard);
  assert.equal(cachedRating, 9.1);
  assert.equal(ratingLookups, 1, "cached hero rating must not refetch");
  assert.equal(screen.heroItem.episodeImdbRating, 9.1);
  assert.equal(screen.continueWatchingDisplay[0].episodeImdbRating, 9.1);
  assert.equal(screen.continueWatchingRenderedItems[0].episodeImdbRating, 9.1);
  assert.equal(applyHeroCalls, 2);
  const applyHeroCallsBeforeStaleLoad = applyHeroCalls;

  // 3. Stale load token does not mutate heroItem or call applyHeroToDom.
  const staleHero = {
    heroSource: "continueWatching",
    contentId: "tt9999999",
    id: "tt9999999",
    contentType: "series",
    type: "series",
    season: 2,
    episode: 3,
    episodeImdbRating: null
  };
  screen.heroItem = staleHero;
  screen.continueWatchingDisplay = [staleHero];
  const pendingStale = screen.ensureContinueWatchingHeroEpisodeRating(staleHero);
  await Promise.resolve();
  screen.homeLoadToken = 8;
  resolveDeferred(8.8);
  await pendingStale;
  assert.equal(
    screen.heroItem.episodeImdbRating,
    null,
    "stale lookup must not mutate hero after homeLoadToken change"
  );
  assert.equal(applyHeroCalls, applyHeroCallsBeforeStaleLoad);

  // 4. A new Home load starts from an empty memo, so a previously failed lookup can resolve again.
  const repeatHero = {
    ...staleHero,
    contentId: "tt0903747",
    id: "tt0903747",
    episodeImdbRating: null
  };
  screen.heroItem = repeatHero;
  screen.continueWatchingDisplay = [repeatHero];
  screen.homeLoadToken = 9;
  await screen.ensureContinueWatchingHeroEpisodeRating(repeatHero);
  const lookupsBeforeRepeat = ratingLookups;
  await screen.ensureContinueWatchingHeroEpisodeRating({ ...repeatHero, episodeImdbRating: null });
  assert.equal(ratingLookups, lookupsBeforeRepeat, "the same load still deduplicates repeat focus");
  screen.homeLoadToken = 10;
  await screen.ensureContinueWatchingHeroEpisodeRating({ ...repeatHero, episodeImdbRating: null });
  assert.equal(ratingLookups, lookupsBeforeRepeat + 1, "a new Home load resolves the rating again");

  // 5. ensureHeroMdbListRatings triggers ensureContinueWatchingHeroEpisodeRating even when MDBList is disabled.
  const prevStorage = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  try {
    const { ensureHeroMdbListRatings } = await import("./homeHeroMdbListLoad.js");
    const calledWith = [];
    ensureHeroMdbListRatings.call({
      heroItem: cwSeriesHero,
      ensureContinueWatchingHeroEpisodeRating(hero) {
        calledWith.push(hero);
        return Promise.resolve(null);
      }
    });
    assert.deepEqual(calledWith, [cwSeriesHero]);
  } finally {
    if (prevStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = prevStorage;
    }
  }
});
