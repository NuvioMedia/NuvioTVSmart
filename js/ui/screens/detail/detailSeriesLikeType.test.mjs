import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { isSeriesLikeType } =
  await import("./metaDetailsScreenHelpers-02-has-in-progress-simkl-movie-progress.js");

test("every episodic type is series-like", () => {
  ["series", "tv", "show", "tvshow", " TVShow ", "anime"].forEach((type) =>
    assert.equal(isSeriesLikeType(type), true, type)
  );
});

test("anime can be left out and movies are not series-like", () => {
  assert.equal(isSeriesLikeType("anime", { includeAnime: false }), false);
  ["movie", "youtube", "", null].forEach((type) =>
    assert.equal(isSeriesLikeType(type), false, String(type))
  );
});
