import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(String(key)) ? storage.get(String(key)) : null),
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key)),
  key: (index) => Array.from(storage.keys())[index] ?? null,
  get length() {
    return storage.size;
  }
};

const { buildCalendarTargetData, calendarWatchedEpisodeMap, mergePremiereTargets } =
  await import("./calendarRepository.js");

const libraryEntry = (id, overrides = {}) => ({
  id,
  type: "series",
  name: id,
  listedAt: 10,
  listKeys: [],
  releaseInfo: "2026",
  ...overrides
});

test("targets keep the library, progress and the never watched premieres in order", () => {
  const targets = buildCalendarTargetData({
    library: [libraryEntry("tt-library"), libraryEntry("tt-premiere", { listedAt: 20 })],
    progress: [
      {
        contentId: "tt-watched",
        contentType: "series",
        name: "Watched",
        videoId: "tt-watched:1:2",
        updatedAt: Date.now()
      }
    ],
    watched: [],
    now: Date.now()
  });
  assert.deepEqual(
    targets.map((target) => target.contentId),
    ["tt-watched", "tt-premiere", "tt-library"]
  );
});

test("premieres that are already followed under a sibling id are not repeated", () => {
  const merged = mergePremiereTargets([{ contentId: "kitsu:7" }], [{ contentId: "tt-show" }], {
    "kitsu:7": ["tt-show"],
    "tt-show": ["kitsu:7"]
  });
  assert.deepEqual(
    merged.map((target) => target.contentId),
    ["kitsu:7"]
  );
});

test("watched episodes are indexed by every identity alias", () => {
  const map = calendarWatchedEpisodeMap([
    {
      contentId: "tt1",
      contentType: "series",
      imdbId: "tt1",
      tmdbId: 10,
      season: 1,
      episode: 2
    }
  ]);
  assert.deepEqual([...map.tt1], ["1:2"]);
  assert.deepEqual([...map["tmdb:10"]], ["1:2"]);
});
