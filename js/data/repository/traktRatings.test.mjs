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
  const originalMapping = TraktEpisodeMappingService.resolveAddonToTrakt;
  const posts = [];
  TraktAuthService.getValidAccessToken = async () => "token";
  TraktEpisodeMappingService.resolveAddonToTrakt = async () => ({ season: 1, episode: 13 });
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
    TraktEpisodeMappingService.resolveAddonToTrakt = originalMapping;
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
