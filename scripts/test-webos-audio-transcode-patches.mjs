import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const patches = require("../services/webos/src/audioTranscodePatches.js");
const { planPrepare } = require("../services/webos/src/audioTranscodeUnits.js");

test("compact prepared units only keep rewritten audio slots", () => {
  const out = Buffer.alloc(1200, 0x55);
  const slots = [
    { e: { start: 100, declaredDataEnd: 220 } },
    { e: { start: 600, declaredDataEnd: 700 } }
  ];
  for (let i = 100; i < 220; i++) out[i] = i & 0xff;
  for (let i = 600; i < 700; i++) out[i] = (i * 3) & 0xff;
  const entry = patches.compact({ slots }, out);
  assert.equal(entry.prepared, true);
  assert.equal(entry.length, out.length);
  assert.equal(entry.pool.length, 220);
  assert.ok(entry.bytes >= entry.pool.length);
  const source = Buffer.alloc(1200, 0x55);
  patches.apply(entry, source, 50, 800);
  assert.deepEqual(source, out);
  const partial = Buffer.alloc(1200, 0x55);
  patches.apply(entry, partial, 200, 650);
  assert.deepEqual(partial.subarray(0, 200), Buffer.alloc(200, 0x55));
  assert.deepEqual(partial.subarray(200, 220), out.subarray(200, 220));
  assert.deepEqual(partial.subarray(220, 600), Buffer.alloc(380, 0x55));
  assert.deepEqual(partial.subarray(600, 650), out.subarray(600, 650));
  assert.deepEqual(partial.subarray(650), Buffer.alloc(550, 0x55));
});

function ordinaryUnits() {
  const cues = [
    { timeMs: 0, start: 10 },
    { timeMs: 10000, start: 1010 },
    { timeMs: 20000, start: 2010 },
    { timeMs: 30000, start: 3010 }
  ];
  const units = cues.map((cue, i) => ({
    start: cue.start,
    end: cues[i + 1] ? cues[i + 1].start : 4010,
    timeMs: cue.timeMs
  }));
  const at = async (pos) => units.find((u) => pos >= u.start && pos < u.end) || null;
  return { cues, units, at, cuesOffset: 4010 };
}

test("eviction skips pinned and not yet served prepared units", () => {
  const prepared = { prepared: true, bytes: 10 };
  const full = Buffer.alloc(4);
  assert.equal(patches.evictable(prepared, 0, new Set([0]), Infinity), false);
  assert.equal(patches.evictable(prepared, 1, new Set(), 1), false);
  assert.equal(patches.evictable(prepared, 0, new Set(), 1), true);
  assert.equal(patches.evictable(full, 1, new Set(), 0), true);
});

test("prepare keeps the cue at/before the target and the next cue interval", async () => {
  const { cues, at, cuesOffset } = ordinaryUnits();
  const list = await planPrepare(cues, cuesOffset, { at }, 15000, {}, 15000, 60000);
  assert.deepEqual(
    list.map((u) => u.timeMs),
    [10000, 20000]
  );
});

test("prepare collects every split unit of an oversized cue interval", async () => {
  const cues = [
    { timeMs: 0, start: 10 },
    { timeMs: 10000, start: 1000 },
    { timeMs: 20000, start: 2000 }
  ];
  const units = [
    { start: 10, end: 400, timeMs: 0 },
    { start: 400, end: 700, timeMs: 3000 },
    { start: 700, end: 1000, timeMs: 6000 },
    { start: 1000, end: 1400, timeMs: 10000 },
    { start: 1400, end: 2000, timeMs: 15000 },
    { start: 2000, end: 2400, timeMs: 20000 }
  ];
  const at = async (pos) => units.find((u) => pos >= u.start && pos < u.end) || null;
  const list = await planPrepare(cues, 2400, { at }, 5000, {}, 15000, 60000);
  assert.deepEqual(
    list.map((u) => u.start),
    [10, 400, 700, 1000, 1400]
  );
});

test("prepare read-ahead stops at the bounded window and the cue end", async () => {
  const cues = Array.from({ length: 8 }, (_, i) => ({
    timeMs: i * 1000,
    start: 10 + i * 100
  }));
  const units = cues.map((cue, i) => ({
    start: cue.start,
    end: cues[i + 1] ? cues[i + 1].start : 810,
    timeMs: cue.timeMs
  }));
  const at = async (pos) => units.find((u) => pos >= u.start && pos < u.end) || null;
  const list = await planPrepare(cues, 810, { at }, 2000, {}, 3000, 60000);
  assert.equal(list[list.length - 1].timeMs, 4000);
});
