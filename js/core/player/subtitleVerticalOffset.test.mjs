import assert from "node:assert/strict";
import { test } from "node:test";
import { getSubtitleVerticalOffsetVh } from "./subtitleVerticalOffset.js";

test("subtitle position keeps Android values up to 50 and climbs to the top at 100", () => {
  for (const [value, vh] of [
    [-20, 8],
    [0, 2],
    [5, 0],
    [50, -18],
    [51, -19.24],
    [100, -80],
    [500, -80]
  ]) {
    assert.equal(getSubtitleVerticalOffsetVh(value), vh, `position at ${value} %`);
  }
});
