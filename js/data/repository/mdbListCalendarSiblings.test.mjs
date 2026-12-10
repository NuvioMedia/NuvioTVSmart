import assert from "node:assert/strict";
import test from "node:test";
import { buildMdbShowIdSiblings } from "./mdbListTrackingProjection.js";

const show = (ids) => ({ type: "show", media: { title: "Show", ids } });

test("mdb rows sharing an alias form one sibling group", () => {
  const siblings = buildMdbShowIdSiblings({
    watched: [show({ imdb: "tt1", tmdb: 10, tvdb: 20 })],
    playback: []
  });
  assert.deepEqual(siblings.tt1.sort(), ["imdb:tt1", "tmdb:10", "tvdb:20"]);
  assert.deepEqual(siblings["tmdb:10"].sort(), ["imdb:tt1", "tt1", "tvdb:20"]);
});

test("transitive rows merge into the same group", () => {
  const siblings = buildMdbShowIdSiblings({
    watched: [show({ imdb: "tt1", tmdb: 10 }), show({ tmdb: 10, tvdb: 20 })],
    playback: []
  });
  assert.deepEqual(siblings["tvdb:20"].sort(), ["imdb:tt1", "tmdb:10", "tt1"]);
});

test("movies and single id rows do not create siblings", () => {
  assert.deepEqual(
    buildMdbShowIdSiblings({
      watched: [{ type: "movie", media: { ids: { imdb: "tt1", tmdb: 1 } } }, show({ tmdb: 5 })],
      playback: []
    }),
    {}
  );
});
