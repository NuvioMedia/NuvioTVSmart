import assert from "node:assert/strict";
import test from "node:test";
import { shouldShowNextEpisodeCard } from "./playerNextEpisodeRules.js";

// IntroDB timestamps from a longer release (25 fps cut, 4% shorter): outro at 2506-2531 s, file of 2428 s.
const outroAfterFileEnd = [{ type: "outro", startTime: 2506, endTime: 2531 }];

test("an outro starting after the end of the file falls back to the percentage threshold", () => {
  const base = {
    durationSeconds: 2428,
    skipIntervals: outroAfterFileEnd,
    thresholdMode: "PERCENTAGE",
    thresholdPercent: 99
  };
  assert.equal(shouldShowNextEpisodeCard({ ...base, positionSeconds: 2400 }), false);
  assert.equal(shouldShowNextEpisodeCard({ ...base, positionSeconds: 2405 }), true);
});

test("an outro starting after the end of the file falls back to the minutes threshold", () => {
  const base = {
    durationSeconds: 2428,
    skipIntervals: outroAfterFileEnd,
    thresholdMode: "MINUTES_BEFORE_END",
    thresholdMinutesBeforeEnd: 1
  };
  assert.equal(shouldShowNextEpisodeCard({ ...base, positionSeconds: 2360 }), false);
  assert.equal(shouldShowNextEpisodeCard({ ...base, positionSeconds: 2370 }), true);
});

test("credits followed by a post-credits scene give the skip start for the preload", async () => {
  const { postCreditsSkipStartSeconds } = await import("./playerNextEpisodeRules.js");
  const intervals = [
    { type: "outro", startTime: 2300, endTime: 2380 },
    { type: "post-credits", startTime: 2390, endTime: 2420 }
  ];
  assert.equal(postCreditsSkipStartSeconds(intervals, 2428), 2300);
  assert.equal(
    postCreditsSkipStartSeconds([{ type: "intro", startTime: 10, endTime: 60 }], 2428),
    null
  );
});
