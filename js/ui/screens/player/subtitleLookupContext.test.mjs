import assert from "node:assert/strict";
import { test } from "node:test";

const stored = new Map();
globalThis.localStorage = {
  getItem: (key) => stored.get(key) ?? null,
  setItem: (key, value) => stored.set(key, value),
  removeItem: (key) => stored.delete(key)
};

const { createPlayerScreenMethods07 } =
  await import("./playerScreenMethods-07-build-subtitle-lookup-context.js");

function lookup(params) {
  return {
    ...createPlayerScreenMethods07(),
    params,
    getCurrentStreamCandidate: () => null
  }.buildSubtitleLookupContext();
}

test("keeps the full add-on id when no IMDb id is known", () => {
  assert.equal(lookup({ itemId: "kitsu:1234", itemType: "movie" }).id, "kitsu:1234");
  assert.equal(lookup({ itemId: "tmdb:550", itemType: "movie" }).id, "tmdb:550");
});

test("still prefers the resolved IMDb id", () => {
  assert.equal(
    lookup({ itemId: "tmdb:550", itemType: "movie", imdbId: "tt0111161" }).id,
    "tt0111161"
  );
});

test("builds the episode id from the full series id", () => {
  const context = lookup({ itemId: "kitsu:1234", itemType: "series", season: 1, episode: 2 });
  assert.equal(context.id, "kitsu:1234");
  assert.equal(context.videoId, "kitsu:1234:1:2");
});

test("keeps the route episode id for series", () => {
  const context = lookup({
    itemId: "kitsu:1234",
    itemType: "series",
    videoId: "kitsu:1234:5:6",
    season: 5,
    episode: 6
  });
  assert.equal(context.id, "kitsu:1234");
  assert.equal(context.videoId, "kitsu:1234:5:6");
});

test("keeps the anime entry id next to the resolved IMDb id", () => {
  const context = lookup({
    itemId: "kitsu:50024",
    itemType: "series",
    imdbId: "tt7441658",
    videoId: "kitsu:50024:11",
    season: 1,
    episode: 11
  });
  assert.equal(context.id, "tt7441658");
  assert.equal(context.contentId, "kitsu:50024");
  assert.equal(context.videoId, "kitsu:50024:11");
});
