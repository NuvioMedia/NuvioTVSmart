import test from "node:test";
import assert from "node:assert/strict";
import { findAutoSyncTimeline } from "./subtitleAutoSyncEngine.js";

const cues = Array.from({ length: 68 }, (_, i) => {
  const startTimeMs = 9000 + i * 5300 + ((i * i * 113) % 1807);
  return { startTimeMs, endTimeMs: startTimeMs + 1100 + (i % 5) * 307 };
});
const shifted = (input, delta) =>
  input.map(({ startTimeMs, endTimeMs }) => ({
    startTimeMs: startTimeMs + delta,
    endTimeMs: endTimeMs + delta
  }));

test("sparse cues recover exact starts between activity bins in either direction", () => {
  const sparse = cues.filter((_, i) => i % 7 === 0);
  for (const delta of [1237, -467]) {
    const result = findAutoSyncTimeline(cues, shifted(sparse, delta));
    assert.equal(result.confident, true);
    assert.equal(result.interceptMs, -delta);
    assert.deepEqual(
      result.cues.map((c) => c.startTimeMs),
      sparse.map((c) => c.startTimeMs)
    );
    assert.ok(
      result.cues.every(
        (c, i) => c.endTimeMs - c.startTimeMs === sparse[i].endTimeMs - sparse[i].startTimeMs
      )
    );
  }
});

test("repeated sparse subtitle patterns do not force a translation", () => {
  const repeated = Array.from({ length: 60 }, (_, i) => ({
    startTimeMs: 10000 + i * 5000,
    endTimeMs: 11000 + i * 5000
  }));
  assert.notEqual(
    findAutoSyncTimeline(repeated, shifted(repeated.slice(0, 8), 237))?.confident,
    true
  );
});

test("a validated uniform delay uses the median cue start", () => {
  const result = findAutoSyncTimeline(cues, shifted(cues, 1237));
  assert.equal(result.confident, true);
  assert.equal(result.interceptMs, -1237);
});
