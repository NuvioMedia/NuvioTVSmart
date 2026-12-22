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

// Outro at 2524-2563 s in a file of 2574 s: the tail is shorter than the threshold window.
const shortTail = { type: "outro", startTime: 2524, endTime: 2563 };
const cardAt = (positionSeconds, thresholdMode, skipIntervals = [shortTail]) =>
  shouldShowNextEpisodeCard({
    positionSeconds,
    durationSeconds: 2574,
    skipIntervals,
    thresholdMode,
    thresholdPercent: 99,
    thresholdMinutesBeforeEnd: 1
  });

test("a short tail after the credits shows the card once the outro ends", () => {
  for (const mode of ["PERCENTAGE", "MINUTES_BEFORE_END"]) {
    assert.equal(cardAt(2562.9, mode), false);
    assert.equal(cardAt(2563, mode), true);
    assert.equal(cardAt(2574, mode), true);
  }
});

test("a long tail follows the threshold and a known scene holds the card", () => {
  const early = [{ type: "outro", startTime: 2400, endTime: 2420 }];
  assert.equal(cardAt(2513.9, "MINUTES_BEFORE_END", early), false);
  assert.equal(cardAt(2514, "MINUTES_BEFORE_END", early), true);
  const scene = { type: "post-credits", startTime: 2563, endTime: 2571, provider: "introdb" };
  for (const mode of ["PERCENTAGE", "MINUTES_BEFORE_END"]) {
    assert.equal(cardAt(2570.9, mode, [shortTail, scene]), false);
    assert.equal(cardAt(2571, mode, [shortTail, scene]), true);
  }
});
