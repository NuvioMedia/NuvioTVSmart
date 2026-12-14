import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage ||= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { countTraktWatchedStats } =
  await import("./traktAuthServiceMethods-01-get-current-auth-state.js");

test("Trakt account stats are counted from the watched lists", () => {
  const stats = countTraktWatchedStats(
    [
      { plays: 2, runtimeMinutes: 120 },
      { plays: 0, runtimeMinutes: 90 }
    ],
    [
      {
        runtimeMinutes: 45,
        seasons: [
          {
            number: 1,
            episodes: [
              { number: 1, plays: 1 },
              { number: 2, plays: 2 }
            ]
          }
        ]
      },
      { runtimeMinutes: 30, seasons: [] }
    ]
  );
  assert.deepEqual(stats, {
    moviesWatched: 1,
    showsWatched: 1,
    episodesWatched: 2,
    totalWatchedHours: 6
  });
});
