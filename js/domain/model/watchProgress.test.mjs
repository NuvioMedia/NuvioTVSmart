import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isWatchProgressCompleted,
  isWatchProgressInProgress,
  watchProgressCompletedThreshold
} from "./watchProgress.js";

test("a provider playback position never completes on its percentage", () => {
  for (const source of ["simkl_playback", "mdblist_playback"]) {
    const progress = { source, progressPercent: 100 };
    assert.equal(watchProgressCompletedThreshold(progress), Number.POSITIVE_INFINITY);
    assert.equal(isWatchProgressCompleted(progress), false);
    assert.equal(isWatchProgressInProgress(progress), true);
  }
});

test("MDBList rows complete at 80 percent, local ones at 90", () => {
  assert.equal(isWatchProgressCompleted({ source: "mdblist", progressPercent: 80 }), true);
  assert.equal(isWatchProgressCompleted({ source: "mdblist", progressPercent: 79.99 }), false);
  assert.equal(isWatchProgressCompleted({ source: "mdblist_local", progressPercent: 85 }), false);
  assert.equal(
    isWatchProgressCompleted({ progressPercent: 85, completionThresholdOverride: 0.8 }),
    true
  );
});

test("local progress at 85 percent keeps the default 90 percent threshold", () => {
  const progress = { source: "local", progressPercent: 85 };

  assert.equal(watchProgressCompletedThreshold(progress), 0.9);
  assert.equal(isWatchProgressCompleted(progress), false);
  assert.equal(isWatchProgressInProgress(progress), true);
});
