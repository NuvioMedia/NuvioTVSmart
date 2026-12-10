import assert from "node:assert/strict";
import test from "node:test";

const CACHE_KEY = "homeContinueWatchingEnrichmentCache";

function installLocalStorage() {
  const storage = new Map();
  const previousLocalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key)
  };
  return {
    storage,
    restore() {
      if (previousLocalStorage === undefined) {
        delete globalThis.localStorage;
      } else {
        globalThis.localStorage = previousLocalStorage;
      }
    }
  };
}

test("movie progress with null season/episode hits CW enrichment cache, migrates legacy :0:0 keys, and preserves series specials", async () => {
  const localStorage = installLocalStorage();
  try {
    const { normalizeContinueWatchingItem, continueWatchingEnrichmentCacheKey } =
      await import("./homeScreenHelpers-09-normalize-continue-watching-item.js");
    const { saveContinueWatchingEnrichments, getCachedContinueWatchingEnrichment } =
      await import("./homeScreenHelpers-10-get-cached-continue-watching-enrichment.js");

    const rawMovie = {
      contentId: "tt28535715",
      contentType: "movie",
      season: null,
      episode: null,
      title: "Sample Movie",
      poster: "https://img/sample-poster.jpg",
      backdrop: "https://img/sample-bg.jpg"
    };

    const normalizedMovie = normalizeContinueWatchingItem(rawMovie);
    assert.equal(normalizedMovie.season, null, "movie season must remain null, not 0");
    assert.equal(normalizedMovie.episode, null, "movie episode must remain null, not 0");
    assert.equal(continueWatchingEnrichmentCacheKey(normalizedMovie), "movie:tt28535715::");
    assert.equal(continueWatchingEnrichmentCacheKey(rawMovie), "movie:tt28535715::");

    // Series specials (season 0) must still preserve 0.
    const special = normalizeContinueWatchingItem({
      contentId: "tt12345",
      contentType: "series",
      season: 0,
      episode: 1,
      title: "Special Show",
      poster: "https://img/special.jpg"
    });
    assert.equal(special.season, 0);
    assert.equal(special.episode, 1);
    assert.equal(continueWatchingEnrichmentCacheKey(special), "series:tt12345:0:1");

    // Pre-seed legacy :0:0 cache entry (as written by older builds).
    localStorage.storage.set(
      CACHE_KEY,
      JSON.stringify({
        "movie:tt28535715:0:0": {
          cachedAt: Date.now(),
          title: "Sample Movie (Legacy)",
          poster: "https://img/sample-legacy.jpg",
          continueWatchingMetaResolved: true
        }
      })
    );
    assert.equal(
      getCachedContinueWatchingEnrichment(rawMovie)?.title,
      "Sample Movie (Legacy)",
      "legacy :0:0 cache entries must still hit on read"
    );

    // Re-saving migrates to canonical :: key and removes legacy :0:0 duplicate.
    saveContinueWatchingEnrichments([rawMovie]);
    const cacheAfterSave = JSON.parse(localStorage.storage.get(CACHE_KEY));
    assert.ok(cacheAfterSave["movie:tt28535715::"], "canonical :: key must be written");
    assert.equal(
      Object.prototype.hasOwnProperty.call(cacheAfterSave, "movie:tt28535715:0:0"),
      false,
      "legacy :0:0 key must be removed on migration"
    );
    assert.equal(getCachedContinueWatchingEnrichment(rawMovie)?.title, "Sample Movie");
  } finally {
    localStorage.restore();
  }
});
