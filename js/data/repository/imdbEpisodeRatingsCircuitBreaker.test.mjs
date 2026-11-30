import assert from "node:assert/strict";
import test from "node:test";

// Configure the ratings endpoint before importing the repository module.
globalThis.__NUVIO_ENV__ = {
  IMDB_RATINGS_API_BASE_URL: "https://seriesgraph.com/"
};

const {
  imdbEpisodeRatingsRepository,
  resetImdbEpisodeRatingsCircuitBreaker,
  __resetImdbEpisodeRatingsRepositoryForTests
} = await import("./imdbEpisodeRatingsRepository.js");

const ADDON_EPISODES = [{ season: 1, episode: 1, released: "2020-01-01T00:00:00.000Z" }];
const SAMPLE_PAYLOAD = [
  {
    season_number: 1,
    episodes: [
      {
        season_number: 1,
        episode_number: 1,
        vote_average: 8.7,
        air_date: "2020-01-01"
      }
    ]
  }
];

function createSuccessResponse(payload = SAMPLE_PAYLOAD) {
  return {
    ok: true,
    status: 200,
    json: async () => payload
  };
}

test("opens circuit after 3 consecutive network failures, skips fetches during 15m cooldown, and recovers without negative-caching", async () => {
  const originalFetch = globalThis.fetch;
  const originalDateNow = Date.now;
  let now = 1_700_000_000_000;
  Date.now = () => now;

  let fetchCalls = 0;
  let failNetwork = true;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    if (failNetwork) {
      throw new TypeError("Failed to fetch");
    }
    return createSuccessResponse();
  };

  try {
    __resetImdbEpisodeRatingsRepositoryForTests();

    // 3 consecutive network/CORS rejections trip the breaker.
    for (const tmdbId of [101, 102, 103]) {
      const ratings = await imdbEpisodeRatingsRepository.getEpisodeRatings({
        tmdbId,
        addonEpisodes: ADDON_EPISODES
      });
      assert.deepEqual(ratings, {});
    }
    assert.equal(fetchCalls, 3);

    // Within the 15-minute cooldown, new shows short-circuit with zero network requests.
    now += 14 * 60 * 1000;
    const blocked = await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 104,
      addonEpisodes: ADDON_EPISODES
    });
    assert.deepEqual(blocked, {});
    assert.equal(
      fetchCalls,
      3,
      "open circuit must suppress further network fetches during cooldown"
    );

    // Once the 15-minute cooldown expires, requests resume AND earlier network-failed IDs
    // were NOT negative-cached, so tmdbId 101 fetches fresh ratings immediately.
    now += 60 * 1000 + 1;
    failNetwork = false;
    const recovered = await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 101,
      addonEpisodes: ADDON_EPISODES
    });
    assert.equal(fetchCalls, 4, "previously network-failed show must not be negative-cached");
    assert.deepEqual(recovered, { 1: [{ episode: 1, rating: 8.7 }] });
  } finally {
    __resetImdbEpisodeRatingsRepositoryForTests();
    globalThis.fetch = originalFetch;
    Date.now = originalDateNow;
  }
});

test("HTTP error responses reset consecutive network failure streak and cache empty, unlike network rejections", async () => {
  const originalFetch = globalThis.fetch;
  const originalDateNow = Date.now;
  const now = 1_700_010_000_000;
  Date.now = () => now;

  const requestedUrls = [];
  const modeById = new Map([
    ["201", "network-error"],
    ["202", "network-error"],
    ["203", "http-404"],
    ["204", "network-error"],
    ["205", "network-error"],
    ["206", "network-error"],
    ["207", "ok"]
  ]);
  globalThis.fetch = async (url) => {
    const text = String(url);
    requestedUrls.push(text);
    const match = text.match(/\/shows\/(\d+)\//);
    const mode = modeById.get(match?.[1] || "") || "ok";
    if (mode === "network-error") {
      throw new TypeError("NetworkError when attempting to fetch resource");
    }
    if (mode === "http-404") {
      return { ok: false, status: 404, json: async () => null };
    }
    return createSuccessResponse();
  };

  try {
    __resetImdbEpisodeRatingsRepositoryForTests();

    // 2 network failures, then a valid HTTP 404 response -> streak resets to 0.
    await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 201,
      addonEpisodes: ADDON_EPISODES
    });
    await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 202,
      addonEpisodes: ADDON_EPISODES
    });
    await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 203,
      addonEpisodes: ADDON_EPISODES
    });

    // Next 2 network failures should NOT open the circuit yet because 203 reset the streak.
    await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 204,
      addonEpisodes: ADDON_EPISODES
    });
    await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 205,
      addonEpisodes: ADDON_EPISODES
    });
    assert.equal(requestedUrls.length, 5);

    // 3rd consecutive network failure (206) opens the circuit; 207 is suppressed.
    await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 206,
      addonEpisodes: ADDON_EPISODES
    });
    const suppressed = await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 207,
      addonEpisodes: ADDON_EPISODES
    });
    assert.deepEqual(suppressed, {});
    assert.equal(requestedUrls.length, 6);

    // Resetting the breaker allows 207 to fetch, while HTTP 404 (203) stays cached.
    resetImdbEpisodeRatingsCircuitBreaker();
    const afterReset203 = await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 203,
      addonEpisodes: ADDON_EPISODES
    });
    assert.deepEqual(afterReset203, {});
    assert.equal(requestedUrls.length, 6, "HTTP 404 result should remain cached for CACHE_TTL_MS");

    const afterReset207 = await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 207,
      addonEpisodes: ADDON_EPISODES
    });
    assert.deepEqual(afterReset207, { 1: [{ episode: 1, rating: 8.7 }] });
    assert.equal(requestedUrls.length, 7);
  } finally {
    __resetImdbEpisodeRatingsRepositoryForTests();
    globalThis.fetch = originalFetch;
    Date.now = originalDateNow;
  }
});

test("a 200 with a non-JSON body does not count as a network failure", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  let badBody = true;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    if (badBody) {
      return {
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError("Unexpected token '<'");
        }
      };
    }
    return createSuccessResponse();
  };

  try {
    __resetImdbEpisodeRatingsRepositoryForTests();

    for (const tmdbId of [401, 402, 403]) {
      const ratings = await imdbEpisodeRatingsRepository.getEpisodeRatings({
        tmdbId,
        addonEpisodes: ADDON_EPISODES
      });
      assert.deepEqual(ratings, {});
    }
    assert.equal(fetchCalls, 3);

    // The service is healthy again: the breaker must not have opened.
    badBody = false;
    const ratings = await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 404,
      addonEpisodes: ADDON_EPISODES
    });
    assert.equal(fetchCalls, 4);
    assert.deepEqual(ratings, { 1: [{ episode: 1, rating: 8.7 }] });
  } finally {
    __resetImdbEpisodeRatingsRepositoryForTests();
    globalThis.fetch = originalFetch;
  }
});

test("already cached ratings continue to be served while the circuit breaker is open", async () => {
  const originalFetch = globalThis.fetch;
  const originalDateNow = Date.now;
  const now = 1_700_020_000_000;
  Date.now = () => now;

  let fetchCalls = 0;
  let shouldFail = false;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    if (shouldFail) {
      throw new TypeError("Failed to fetch");
    }
    return createSuccessResponse();
  };

  try {
    __resetImdbEpisodeRatingsRepositoryForTests();

    const cached = await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 301,
      addonEpisodes: ADDON_EPISODES
    });
    assert.deepEqual(cached, { 1: [{ episode: 1, rating: 8.7 }] });
    assert.equal(fetchCalls, 1);

    shouldFail = true;
    for (const tmdbId of [302, 303, 304]) {
      await imdbEpisodeRatingsRepository.getEpisodeRatings({
        tmdbId,
        addonEpisodes: ADDON_EPISODES
      });
    }
    assert.equal(fetchCalls, 4);

    // Circuit is now open: uncached 305 is skipped, cached 301 still resolves from CACHE.
    await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 305,
      addonEpisodes: ADDON_EPISODES
    });
    assert.equal(fetchCalls, 4);
    const cachedWhileOpen = await imdbEpisodeRatingsRepository.getEpisodeRatings({
      tmdbId: 301,
      addonEpisodes: ADDON_EPISODES
    });
    assert.deepEqual(cachedWhileOpen, { 1: [{ episode: 1, rating: 8.7 }] });
    assert.equal(fetchCalls, 4);
  } finally {
    __resetImdbEpisodeRatingsRepositoryForTests();
    globalThis.fetch = originalFetch;
    Date.now = originalDateNow;
  }
});
