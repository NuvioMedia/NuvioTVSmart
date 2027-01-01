import assert from "node:assert/strict";
import test from "node:test";

globalThis.__NUVIO_ENV__ = { TMDB_API_KEY: "test" };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };

const { TmdbMetadataService } = await import("./tmdbMetadataService.js");
const { fetchTmdbImages, fetchTmdbShowDetails } =
  await import("./tmdbMetadataServiceHelpers-03-fetch-tmdb-images.js");
const { TmdbSettingsStore } = await import("../../data/local/tmdbSettingsStore.js");
const { flushTmdbNegativeCacheForTests, resetTmdbNegativeCacheForTests } =
  await import("../network/tmdbNegativeCache.js");

function fakeStorage() {
  const rows = new Map();
  return {
    getItem: (key) => (rows.has(key) ? rows.get(key) : null),
    setItem: (key, value) => rows.set(key, String(value)),
    removeItem: (key) => rows.delete(key)
  };
}

// A 404 is remembered by fetchTmdbJson's negative cache. A bare fetch caller
// asks again, so the second call reaching the network proves which path ran.
function installStatusFetch(status) {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return { ok: false, status, json: async () => ({}) };
  };
  return calls;
}

test("entity header, rail and season ratings go through the shared TMDB path", async () => {
  globalThis.localStorage = fakeStorage();
  TmdbSettingsStore.set({ enabled: true });
  resetTmdbNegativeCacheForTests();
  const calls = installStatusFetch(404);

  assert.equal(
    await TmdbMetadataService.fetchEntityHeader({ entityKind: "company", entityId: "2" }),
    null
  );
  assert.equal(
    await TmdbMetadataService.fetchEntityHeader({ entityKind: "company", entityId: "2" }),
    null
  );
  assert.equal(calls.length, 1, "header 404 must be negative-cached");

  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.deepEqual(
      await TmdbMetadataService.fetchEntityRailPage({
        entityKind: "company",
        entityId: "2",
        mediaType: "movie",
        railType: "popular"
      }),
      { items: [], hasMore: false }
    );
  }
  assert.equal(calls.length, 2, "rail 404 must be negative-cached");

  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.deepEqual(
      await TmdbMetadataService.fetchSeasonRatings({
        tmdbId: "2",
        seasonNumber: 1,
        language: "en"
      }),
      []
    );
  }
  assert.equal(calls.length, 3, "season 404 must be negative-cached");

  resetTmdbNegativeCacheForTests();
  flushTmdbNegativeCacheForTests();
});

test("images and show details go through the shared TMDB path", async () => {
  globalThis.localStorage = fakeStorage();
  resetTmdbNegativeCacheForTests();
  const calls = installStatusFetch(404);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal(
      await fetchTmdbImages({
        type: "movie",
        tmdbId: "2",
        apiKey: "test",
        includeImageLanguage: "en,null"
      }),
      null
    );
  }
  assert.equal(calls.length, 1, "images 404 must be negative-cached");

  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal(await fetchTmdbShowDetails({ tmdbId: "2", apiKey: "test", language: "en" }), null);
  }
  assert.equal(calls.length, 2, "details 404 must be negative-cached");

  resetTmdbNegativeCacheForTests();
  flushTmdbNegativeCacheForTests();
});

test("a stalled entity header is dropped by the 60 s deadline, like Android's read timeout", async () => {
  globalThis.localStorage = fakeStorage();
  resetTmdbNegativeCacheForTests();
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms === 60_000 ? 20 : ms, ...args);
  globalThis.fetch = () => new Promise(() => {});
  try {
    assert.equal(
      await TmdbMetadataService.fetchEntityHeader({ entityKind: "network", entityId: "3" }),
      null
    );
  } finally {
    globalThis.setTimeout = realSetTimeout;
    resetTmdbNegativeCacheForTests();
    flushTmdbNegativeCacheForTests();
  }
});

test("resolveTmdbCredits caps cast at 100 for TV and movie credits while preserving crew", async () => {
  const { resolveTmdbCredits, TMDB_MAX_CAST_MEMBERS } =
    await import("./tmdbMetadataServiceHelpers-01-tmdb-base-url.js");
  assert.equal(TMDB_MAX_CAST_MEMBERS, 100);

  const manyTvCast = Array.from({ length: 250 }, (_, index) => ({
    id: index + 1,
    name: `Actor ${index + 1}`,
    roles: [{ character: `Role ${index + 1}` }]
  }));
  const manyCrew = Array.from({ length: 120 }, (_, index) => ({
    id: 1000 + index,
    name: `Crew ${index + 1}`,
    jobs: [{ job: "Director" }]
  }));
  const tvCredits = resolveTmdbCredits(
    { aggregate_credits: { cast: manyTvCast, crew: manyCrew } },
    "tv"
  );
  assert.equal(tvCredits.cast.length, 100);
  assert.equal(tvCredits.cast[0].character, "Role 1");
  assert.equal(tvCredits.cast[99].id, 100);
  assert.equal(tvCredits.crew.length, 120);

  const manyMovieCast = Array.from({ length: 220 }, (_, index) => ({
    id: index + 1,
    name: `Movie Actor ${index + 1}`
  }));
  const movieCredits = resolveTmdbCredits(
    { credits: { cast: manyMovieCast, crew: [{ id: 9, name: "Director" }] } },
    "movie"
  );
  assert.equal(movieCredits.cast.length, 100);
  assert.equal(movieCredits.cast[99].id, 100);
  assert.equal(movieCredits.crew.length, 1);

  const shortCredits = { cast: [{ id: 1, name: "Only" }], crew: [] };
  assert.equal(resolveTmdbCredits({ credits: shortCredits }, "movie"), shortCredits);
});
