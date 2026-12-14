import assert from "node:assert/strict";
import test from "node:test";
import { isPercentOnlyResume, resolveWatchProgressResumePositionMs } from "./watchProgress.js";

test("provider rows with only a percentage resume on the stream's own duration", () => {
  for (const source of ["trakt_playback", "simkl_playback", "mdblist_playback"]) {
    const row = { source, positionMs: 0, durationMs: 50 * 60000, progressPercent: 40 };
    assert.equal(isPercentOnlyResume(row), true, source);
    assert.equal(resolveWatchProgressResumePositionMs(row, row.durationMs), 0, source);
  }
});

test("rows with a position of their own keep it", () => {
  const local = { source: "local", positionMs: 0, durationMs: 50 * 60000, progressPercent: 40 };
  assert.equal(resolveWatchProgressResumePositionMs(local, local.durationMs), 20 * 60000);
  const played = {
    source: "trakt_playback",
    positionMs: 90000,
    durationMs: 0,
    progressPercent: 40
  };
  assert.equal(resolveWatchProgressResumePositionMs(played), 90000);
});
