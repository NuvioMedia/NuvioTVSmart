import assert from "node:assert/strict";
import test from "node:test";
import { matchStreamBadges } from "./streamBadgeRules.js";

const filter = (name, pattern) => ({
  id: name,
  name,
  pattern,
  imageURL: `https://fixture.invalid/${name}.png`
});
const rules = {
  imports: [
    {
      sourceUrl: "badges",
      isActive: true,
      filters: [filter("hdr", "HDR10"), filter("atmos", "Atmos")]
    }
  ]
};
const names = (stream) =>
  matchStreamBadges(stream, rules)
    .map((badge) => badge.name)
    .sort();

test("badges match a pipe-delimited behaviorHints.bingeGroup", () => {
  assert.deepEqual(
    names({ name: "Addon", behaviorHints: { bingeGroup: "addon|2160p|HDR10|Atmos" } }),
    ["atmos", "hdr"]
  );
});

test("null, blank and oversized groups fall back to the filename", () => {
  assert.deepEqual(names({ behaviorHints: { bingeGroup: null, filename: "Show.HDR10.mkv" } }), [
    "hdr"
  ]);
  assert.deepEqual(names({ behaviorHints: { bingeGroup: "  " } }), []);
  assert.deepEqual(
    names({ behaviorHints: { bingeGroup: `${"x".repeat(1025)}|Atmos`, filename: "Show.mkv" } }),
    []
  );
});
