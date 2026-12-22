import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage ||= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { normalizeWatchedShowItem } = await import("./traktAuthService.js");
const { countTraktWatchedStats } =
  await import("./traktAuthServiceMethods-01-get-current-auth-state.js");

const show = (resetAt) => ({
  show: { title: "Show", ids: { imdb: "tt1", trakt: 1 }, runtime: 30 },
  reset_at: resetAt,
  seasons: [
    {
      number: 1,
      episodes: [
        { number: 1, plays: 1, last_watched_at: "2026-01-01T10:00:00.000Z" },
        { number: 2, plays: 1, last_watched_at: "2026-03-01T10:00:00.000Z" }
      ]
    }
  ]
});

test("episodes watched before a Trakt reset no longer count, stats still count every play", () => {
  const reset = normalizeWatchedShowItem(show("2026-02-01T00:00:00.000Z"));
  assert.deepEqual(
    reset.seasons[0].episodes.map((episode) => episode.number),
    [2]
  );
  assert.equal(countTraktWatchedStats([], [reset]).episodesWatched, 2);
  const plain = normalizeWatchedShowItem(show(null));
  assert.equal(plain.seasons, plain.allSeasons);
  assert.equal(plain.seasons[0].episodes.length, 2);
});

test("specials are kept apart from the seasons that count", () => {
  const item = show("2026-02-01T00:00:00.000Z");
  item.seasons.push({
    number: 0,
    episodes: [
      { number: 1, plays: 1, last_watched_at: "2026-01-01T10:00:00.000Z" },
      { number: 2, plays: 1, last_watched_at: "2026-03-01T10:00:00.000Z" }
    ]
  });
  const normalized = normalizeWatchedShowItem(item);
  assert.deepEqual(
    [...normalized.allSeasons, ...normalized.seasons].map((season) => season.number),
    [1, 1]
  );
  assert.deepEqual(
    normalized.specials[0].episodes.map((episode) => episode.number),
    [2]
  );
});
