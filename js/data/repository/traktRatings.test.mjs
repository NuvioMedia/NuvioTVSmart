import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage ||= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { TraktRatings } = await import("./traktRatings.js");
const { TraktAuthService } = await import("./traktAuthService.js");
const { TraktEpisodeMappingService } = await import("./traktEpisodeMappingService.js");

const json = (body, pageCount = 1) => ({
  ok: true,
  status: 200,
  headers: { get: (name) => (name === "X-Pagination-Page-Count" ? String(pageCount) : null) },
  text: async () => JSON.stringify(body)
});

test("Trakt ratings are read for movies, shows and episodes in Trakt numbering, and written back", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalToken = TraktAuthService.getValidAccessToken;
  const originalMapping = TraktEpisodeMappingService.resolveTraktEpisode;
  const posts = [];
  TraktAuthService.getValidAccessToken = async () => "token";
  TraktEpisodeMappingService.resolveTraktEpisode = async () => ({
    status: "mapped",
    entry: { season: 1, episode: 13 }
  });
  globalThis.fetch = async (url, options = {}) => {
    if (options.method === "POST") {
      posts.push({ url: String(url), body: JSON.parse(options.body) });
      return json(
        String(url).endsWith("/remove")
          ? { deleted: { movies: 1 }, not_found: {} }
          : { added: { movies: 1 }, not_found: {} }
      );
    }
    if (String(url).includes("/sync/ratings/movies"))
      return json([{ type: "movie", rating: 8, movie: { ids: { imdb: "tt1", tmdb: 10 } } }]);
    if (String(url).includes("/sync/ratings/shows"))
      return json([{ type: "show", rating: 7, show: { ids: { imdb: "tt2" } } }]);
    return json([
      {
        type: "episode",
        rating: 9,
        show: { ids: { imdb: "tt2" } },
        episode: { season: 1, number: 13 }
      }
    ]);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    TraktAuthService.getValidAccessToken = originalToken;
    TraktEpisodeMappingService.resolveTraktEpisode = originalMapping;
    TraktRatings.__resetForTests();
  });

  await TraktRatings.refresh();
  assert.equal(TraktRatings.userRating({ itemType: "movie", tmdbId: 10 }), 8);
  assert.equal(TraktRatings.userRating({ itemType: "series", imdbId: "tt2" }), 7);
  const episode = { itemType: "series", itemId: "kitsu:1", imdbId: "tt2", season: 2, episode: 1 };
  assert.equal(TraktRatings.userRating(episode), null, "mapping resolves in the background");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(TraktRatings.userRating(episode), 9);

  assert.equal(await TraktRatings.rate({ itemType: "movie", imdbId: "tt1" }, 6), true);
  assert.deepEqual(posts[0].body, { movies: [{ ids: { imdb: "tt1" }, rating: 6 }] });
  assert.equal(await TraktRatings.rate({ itemType: "movie", imdbId: "tt1" }, null), true);
  assert.match(posts[1].url, /\/sync\/ratings\/remove$/);
  assert.equal(TraktRatings.supportsRating({ itemType: "movie" }), false);
});

test("an episode whose Trakt numbering is unknown is not rated or written", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = TraktAuthService.getValidAccessToken;
  const originalMapping = TraktEpisodeMappingService.resolveTraktEpisode;
  let requests = 0;
  TraktAuthService.getValidAccessToken = async () => "token";
  TraktEpisodeMappingService.resolveTraktEpisode = async () => ({
    status: "unavailable",
    entry: null
  });
  globalThis.fetch = async () => {
    requests += 1;
    return json([]);
  };
  try {
    TraktRatings.__resetForTests();
    await TraktRatings.refresh();
    requests = 0;
    const episode = { itemType: "series", itemId: "kitsu:1", imdbId: "tt2", season: 2, episode: 1 };
    assert.equal(TraktRatings.userRating(episode), null);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(TraktRatings.userRating(episode), null);
    assert.equal(await TraktRatings.rate(episode, 7), false);
    assert.equal(await TraktRatings.rate(episode, null), false);
    assert.equal(requests, 0, "an unresolved episode sends no rating write");
  } finally {
    globalThis.fetch = originalFetch;
    TraktAuthService.getValidAccessToken = originalToken;
    TraktEpisodeMappingService.resolveTraktEpisode = originalMapping;
    TraktRatings.__resetForTests();
  }
});

test("persisted Trakt ratings are reused until last_activities ratings change", async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = TraktAuthService.getValidAccessToken;
  const originalActivities = TraktAuthService.fetchLastActivities;
  const { TraktProgressSnapshotStore } =
    await import("../local/traktProgressSnapshotStore.js");
  const originalLoad = TraktProgressSnapshotStore.loadRatings;
  const originalSave = TraktProgressSnapshotStore.saveRatings;
  let stored = {
    ratings: [{ type: "movie", ids: { imdb: "tt1", tmdb: 10 }, rating: 8 }],
    activity: {
      all: "2026-12-01T00:00:00.000Z",
      moviesRatedAt: "2026-12-01T00:00:00.000Z",
      showsRatedAt: null,
      episodesRatedAt: null
    }
  };
  let ratingRequests = 0;
  let currentActivities = {
    all: "2026-12-01T00:00:00.000Z",
    movies: { rated_at: "2026-12-01T00:00:00.000Z" }
  };
  TraktAuthService.getValidAccessToken = async () => "token";
  TraktAuthService.fetchLastActivities = async () => currentActivities;
  TraktProgressSnapshotStore.loadRatings = async () => stored;
  TraktProgressSnapshotStore.saveRatings = async (_profileId, _accountKey, ratings, activity) => {
    stored = { ratings, activity };
  };
  globalThis.fetch = async (url) => {
    ratingRequests += 1;
    if (String(url).includes("/sync/ratings/movies")) {
      return json([{ type: "movie", rating: 7, movie: { ids: { imdb: "tt1", tmdb: 10 } } }]);
    }
    return json([]);
  };
  try {
    TraktRatings.__resetForTests();
    await TraktRatings.refresh();
    assert.equal(ratingRequests, 0, "unchanged ratings activity reuses the stored snapshot");
    assert.equal(TraktRatings.userRating({ itemType: "movie", imdbId: "tt1" }), 8);

    currentActivities = {
      all: "2026-12-15T00:00:00.000Z",
      movies: { rated_at: "2026-12-15T00:00:00.000Z" }
    };
    await TraktRatings.refresh();
    assert.equal(ratingRequests, 3, "a changed rating activity refetches every rating type");
    assert.equal(TraktRatings.userRating({ itemType: "movie", imdbId: "tt1" }), 7);
    assert.equal(stored.ratings[0].rating, 7);
  } finally {
    globalThis.fetch = originalFetch;
    TraktAuthService.getValidAccessToken = originalToken;
    TraktAuthService.fetchLastActivities = originalActivities;
    TraktProgressSnapshotStore.loadRatings = originalLoad;
    TraktProgressSnapshotStore.saveRatings = originalSave;
    TraktRatings.__resetForTests();
  }
});
