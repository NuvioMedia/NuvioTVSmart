import assert from "node:assert/strict";
import { test } from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key)
};

const [
  { subtitleRepository },
  { addonRepository },
  { SubtitleApi },
  { catalogRepository },
  { metaRepository }
] = await Promise.all([
  import("./subtitleRepository.js"),
  import("./addonRepository.js"),
  import("../remote/api/subtitleApi.js"),
  import("./catalogRepository.js"),
  import("./metaRepository.js")
]);

const BASE_URL = "https://subs.example.test";
let requestedUrls = [];

function installAddon(
  t,
  { idPrefixes = [], resourcePrefixes = null, types = ["movie", "series"] } = {}
) {
  const original = addonRepository.getInstalledAddons;
  addonRepository.getInstalledAddons = async () => [
    {
      id: "subs",
      name: "Subs",
      displayName: "Subs",
      baseUrl: BASE_URL,
      idPrefixes,
      resources: [{ name: "subtitles", types, idPrefixes: resourcePrefixes }]
    }
  ];
  t.after(() => {
    addonRepository.getInstalledAddons = original;
  });
}

function stubSubtitleApi(t) {
  const original = SubtitleApi.getSubtitles;
  SubtitleApi.getSubtitles = async (url) => {
    requestedUrls.push(url);
    return { subtitles: [{ id: "s1", url: "https://x.test/s.srt", lang: "eng" }] };
  };
  t.after(() => {
    SubtitleApi.getSubtitles = original;
  });
}

test("asks the add-on that declares the kitsu: prefix for a kitsu id", async (t) => {
  installAddon(t, { idPrefixes: ["kitsu:"], resourcePrefixes: ["kitsu:"] });
  stubSubtitleApi(t);
  requestedUrls = [];

  const subtitles = await subtitleRepository.getSubtitles("movie", "kitsu:1234", null, {});
  assert.deepEqual(requestedUrls, [`${BASE_URL}/subtitles/movie/kitsu:1234.json`]);
  assert.equal(subtitles.length, 1);
});

test("asks the add-on that declares the tmdb: prefix for a tmdb id", async (t) => {
  installAddon(t, { idPrefixes: ["tmdb:"], resourcePrefixes: ["tmdb:"] });
  stubSubtitleApi(t);
  requestedUrls = [];

  await subtitleRepository.getSubtitles("movie", "tmdb:550", null, {});
  assert.deepEqual(requestedUrls, [`${BASE_URL}/subtitles/movie/tmdb:550.json`]);
});

test("asks the kitsu: add-on with the episode id for a series", async (t) => {
  installAddon(t, { idPrefixes: ["kitsu:"], resourcePrefixes: ["kitsu:"] });
  stubSubtitleApi(t);
  requestedUrls = [];

  await subtitleRepository.getSubtitles("series", "kitsu:1234", "kitsu:1234:1:2", {});
  assert.deepEqual(requestedUrls, [`${BASE_URL}/subtitles/series/kitsu:1234:1:2.json`]);
});

test("keeps filtering the add-on by the resource types", async (t) => {
  installAddon(t, { idPrefixes: ["kitsu:"], resourcePrefixes: ["kitsu:"], types: ["movie"] });
  stubSubtitleApi(t);
  requestedUrls = [];

  await subtitleRepository.getSubtitles("series", "kitsu:1234", "kitsu:1234:1:2", {});
  assert.deepEqual(requestedUrls, []);
});

test("falls back to the add-on level idPrefixes like Android TV", async (t) => {
  installAddon(t, { idPrefixes: ["kitsu:"], resourcePrefixes: null });
  stubSubtitleApi(t);
  requestedUrls = [];

  await subtitleRepository.getSubtitles("movie", "kitsu:1234", null, {});
  assert.deepEqual(requestedUrls, [`${BASE_URL}/subtitles/movie/kitsu:1234.json`]);
});

test("sends only real ids, not the bare prefix, to an add-on without idPrefixes", async (t) => {
  installAddon(t);
  stubSubtitleApi(t);
  requestedUrls = [];

  await subtitleRepository.getSubtitles("movie", "kitsu:1234", null, {});
  assert.deepEqual(requestedUrls, [`${BASE_URL}/subtitles/movie/kitsu:1234.json`]);
});

test("keeps a tt-only add-on off a title with no IMDb id", async (t) => {
  installAddon(t, { idPrefixes: ["tt"], resourcePrefixes: ["tt"] });
  stubSubtitleApi(t);
  requestedUrls = [];

  const subtitles = await subtitleRepository.getSubtitles("movie", "tmdb:550", null, {});
  assert.deepEqual(requestedUrls, []);
  assert.deepEqual(subtitles, []);
});

test("asks a tt-only add-on with the resolved IMDb id of a tmdb title", async (t) => {
  installAddon(t, { idPrefixes: ["tt"], resourcePrefixes: ["tt"] });
  stubSubtitleApi(t);
  const originalGetCatalog = catalogRepository.getCatalog;
  catalogRepository.getCatalog = async () => ({
    status: "success",
    data: {
      items: [
        { id: "tt0111161", type: "movie", name: "The Shawshank Redemption", releaseInfo: "1994" }
      ]
    }
  });
  t.after(() => {
    catalogRepository.getCatalog = originalGetCatalog;
  });
  requestedUrls = [];

  await subtitleRepository.getSubtitles("movie", "tmdb:550", null, {
    title: "The Shawshank Redemption",
    year: "1994"
  });
  assert.deepEqual(requestedUrls, [`${BASE_URL}/subtitles/movie/tt0111161.json`]);
});

function stubMeta(t, video) {
  const original = metaRepository.getMetaFromAllAddons;
  metaRepository.getMetaFromAllAddons = async (type, id) => {
    assert.deepEqual([type, id], ["series", "kitsu:50024"]);
    return video
      ? { status: "success", data: { id, imdb_id: "tt7441658", videos: [video] } }
      : { status: "error" };
  };
  t.after(() => {
    metaRepository.getMetaFromAllAddons = original;
  });
}

const animeEpisode = { id: "kitsu:50024:11", season: 1, episode: 11 };
const kitsuUrl = `${BASE_URL}/subtitles/series/kitsu:50024:11.json`;
const imdbUrl = `${BASE_URL}/subtitles/series/tt7441658:2:11.json`;

async function requestAnimeSubtitles() {
  requestedUrls = [];
  await subtitleRepository.getSubtitles("series", "tt7441658", "kitsu:50024:11", {
    contentId: "kitsu:50024",
    season: 1,
    episode: 11
  });
  return requestedUrls;
}

for (const [prefixes, expected] of [
  [["tt"], [imdbUrl]],
  [["kitsu:"], [kitsuUrl]],
  [
    ["tt", "kitsu:"],
    [kitsuUrl, imdbUrl]
  ]
]) {
  test(`asks a ${prefixes} add-on for the IMDb season of a kitsu episode`, async (t) => {
    installAddon(t, { idPrefixes: prefixes, resourcePrefixes: prefixes });
    stubSubtitleApi(t);
    stubMeta(t, { ...animeEpisode, imdbSeason: 2, imdbEpisode: 11 });
    assert.deepEqual(await requestAnimeSubtitles(), expected);
  });
}

for (const video of [animeEpisode, null]) {
  test(`sends only the kitsu id when the IMDb season is unknown (${video ? "no numbers" : "no meta"})`, async (t) => {
    installAddon(t);
    stubSubtitleApi(t);
    stubMeta(t, video);
    assert.deepEqual(await requestAnimeSubtitles(), [kitsuUrl]);
  });
}

test("keeps the title's own numbering when an IMDb title lists kitsu episodes", async (t) => {
  installAddon(t, { idPrefixes: ["tt"], resourcePrefixes: ["tt"] });
  stubSubtitleApi(t);
  requestedUrls = [];

  await subtitleRepository.getSubtitles("series", "tt7441658", "kitsu:50024:11", {
    contentId: "tt7441658",
    season: 2,
    episode: 11
  });
  assert.deepEqual(requestedUrls, [imdbUrl]);
});

test("two add-ons reusing one subtitle id keep distinct selection ids", async (t) => {
  const originalGetInstalledAddons = addonRepository.getInstalledAddons;
  const originalGetSubtitles = SubtitleApi.getSubtitles;
  t.after(() => {
    addonRepository.getInstalledAddons = originalGetInstalledAddons;
    SubtitleApi.getSubtitles = originalGetSubtitles;
  });
  addonRepository.getInstalledAddons = async () => [
    {
      id: "subs-a",
      name: "A",
      displayName: "A",
      baseUrl: "https://a.subs.example.test",
      resources: [{ name: "subtitles", types: ["movie"] }]
    },
    {
      id: "subs-b",
      name: "B",
      displayName: "B",
      baseUrl: "https://b.subs.example.test",
      resources: [{ name: "subtitles", types: ["movie"] }]
    }
  ];
  SubtitleApi.getSubtitles = async (url) => ({
    subtitles: [
      {
        id: "shared-id",
        url: `https://${url.includes("a.subs.") ? "a" : "b"}.cdn.example.test/sub.srt`,
        lang: "eng"
      }
    ]
  });
  const subtitles = await subtitleRepository.getSubtitles("movie", "tt0133093", null, {});
  assert.equal(subtitles.length, 2);
  assert.equal(new Set(subtitles.map((subtitle) => subtitle.id)).size, 2);
  assert.equal(subtitles[0].id, "shared-id");
  assert.match(subtitles[1].id, /^shared-id\|https:\/\/b\.cdn\.example\.test\/sub\.srt$/);
});
