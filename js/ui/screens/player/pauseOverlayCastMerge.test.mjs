import assert from "node:assert/strict";
import test from "node:test";
import { extractPauseOverlayCast } from "./playerScreenHelpers-03-normalize-web-os-html-subtitle-text.js";

test("a director who also acts gets one chip with both roles", () => {
  const cast = extractPauseOverlayCast({
    directors: [{ name: "Olivia Wilde", tmdbId: 59174 }],
    castMembers: [
      { name: "Olivia Wilde", character: "Angela", tmdbId: 59174 },
      { name: "Sam Rockwell", character: "Joe" }
    ],
    cast: ["Olivia Wilde", "Sam Rockwell"]
  });
  assert.deepEqual(cast, [
    { name: "Olivia Wilde", character: "Director / Angela" },
    { name: "Sam Rockwell", character: "Joe" }
  ]);
});
