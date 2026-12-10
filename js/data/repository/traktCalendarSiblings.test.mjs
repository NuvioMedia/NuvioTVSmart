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

const { buildTraktShowIdSiblings } = await import("./watchedItemsRepository.js");

const show = (ids) => ({
  type: "series",
  contentId: ids.imdb || `tmdb:${ids.tmdb}`,
  imdbId: ids.imdb || null,
  tmdbId: ids.tmdb ?? null,
  traktId: ids.trakt ?? null,
  tvdbId: ids.tvdb ?? null,
  slug: ids.slug || null
});

test("trakt watched shows expose every alias as a sibling", () => {
  const siblings = buildTraktShowIdSiblings([show({ imdb: "tt1", tmdb: 10, trakt: 100 })]);
  assert.deepEqual(siblings.tt1.sort(), ["tmdb:10", "trakt:100"]);
  assert.deepEqual(siblings["tmdb:10"].sort(), ["trakt:100", "tt1"]);
});

test("an alias shared by two shows is ambiguous", () => {
  const siblings = buildTraktShowIdSiblings([
    show({ imdb: "tt1", tmdb: 10 }),
    show({ imdb: "tt1", tmdb: 20 })
  ]);
  assert.deepEqual(siblings.tt1, ["__ambiguous__"]);
});

test("single id shows create no siblings", () => {
  assert.deepEqual(buildTraktShowIdSiblings([show({ imdb: "tt1" })]), {});
});
