import assert from "node:assert/strict";
import test from "node:test";
import {
  contentEndPercent,
  contentEndWithTolerance,
  currentContentEndPercent
} from "./playerContentEndPolicy.js";
import { isWatchProgressCompleted } from "../../domain/model/watchProgress.js";

test("the earliest outro or film credits marker is the content end", () => {
  const intervals = [
    { type: "intro", startTime: 10, endTime: 90 },
    { type: "outro", startTime: 1260, endTime: 1320 },
    { type: "movie-credits", startTime: 1200, endTime: 1320 }
  ];
  assert.equal(contentEndPercent(intervals, 1_320_000), (1_200_000 / 1_320_000) * 100);
});

test("invalid markers and durations leave the user's threshold in charge", () => {
  assert.equal(contentEndPercent([], 1000), null);
  assert.equal(contentEndPercent([{ type: "outro", startTime: 10 }], 0), null);
  assert.equal(contentEndPercent([{ type: "outro", startTime: 0 }], 60_000), null);
  assert.equal(contentEndPercent([{ type: "outro", startTime: 70 }], 60_000), null);
  assert.equal(contentEndPercent([{ type: "recap", startTime: 10 }], 60_000), null);
});

test("the marker is read five seconds early", () => {
  assert.equal(contentEndWithTolerance(50, 100_000), 45);
  assert.equal(contentEndWithTolerance(2, 100_000), 0);
  assert.equal(contentEndWithTolerance(null, 100_000), null);
  assert.equal(currentContentEndPercent([{ type: "ed", startTime: 50 }], 100_000), 45);
});

test("a saved row keeps the bar it was saved with", () => {
  assert.equal(isWatchProgressCompleted({ positionMs: 92, durationMs: 100 }), true);
  assert.equal(
    isWatchProgressCompleted({
      positionMs: 92,
      durationMs: 100,
      completionThresholdOverride: 0.95
    }),
    false
  );
  assert.equal(
    isWatchProgressCompleted({
      positionMs: 96,
      durationMs: 100,
      completionThresholdOverride: 0.95
    }),
    true
  );
});

test("provider playback positions never complete on a percentage", () => {
  assert.equal(isWatchProgressCompleted({ source: "simkl_playback", progressPercent: 99 }), false);
  assert.equal(
    isWatchProgressCompleted({ source: "mdblist_playback", progressPercent: 99 }),
    false
  );
  assert.equal(
    isWatchProgressCompleted({ isProviderPlaybackPosition: true, positionMs: 99, durationMs: 100 }),
    false
  );
});
