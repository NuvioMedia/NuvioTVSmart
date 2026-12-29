import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { reconcileDtsClock } = require("../services/webos/src/audioTranscodeClock.js");

// 2688 samples = one 56 ms DTS core frame at 48 kHz; 12 frames per unit.
const SAMPLES = 2688 * 12;
const UNIT_MS = SAMPLES / 48;

// Units as the Matroska parser produces them: `first` comes from the container
// timestamps, sampleCount from the DTS headers. `skew` moves a unit's timestamps.
function units(count, skew = {}) {
  return Array.from({ length: count }, (_, i) => {
    const first = 5000 + i * UNIT_MS + (skew[i] || 0);
    return {
      input: [Buffer.alloc(1)],
      sourceSamples: SAMPLES,
      first,
      last: first + UNIT_MS,
      slots: [
        { sampleCount: SAMPLES / 2, pts: 0, end: 0 },
        { crc: true },
        { sampleCount: SAMPLES / 2, pts: 0, end: 0 }
      ]
    };
  });
}
const session = () => ({ dtsAnchor: null, dtsSamples: 0, clockCorrections: 0, cancelled: false });
async function run(list, s = session()) {
  const load = async (i) => list[i] || null;
  for (let i = 0; i < list.length; i++) await reconcileDtsClock(s, i, list[i], load);
  return s;
}

test("contiguous units keep the container clock and need no correction", async () => {
  const list = units(6);
  const s = await run(list);
  assert.equal(s.clockCorrections, 0);
  assert.equal(s.dtsSamples, SAMPLES * 6);
  list.forEach((u, i) => {
    assert.ok(Math.abs(u.first - (5000 + i * UNIT_MS)) < 1e-6);
    assert.ok(Math.abs(u.last - (u.first + UNIT_MS)) < 1e-6);
  });
});

test("an isolated 42 ms timestamp outlier is re-stamped from the sample clock", async () => {
  // The 1.5.4 guard failed the conversion here with audio-discontinuity.
  const list = units(6, { 3: 42.333333 });
  const s = await run(list);
  assert.equal(s.clockCorrections, 1);
  assert.ok(Math.abs(list[3].first - (5000 + 3 * UNIT_MS)) < 1e-6);
  const slots = list[3].slots.filter((slot) => !slot.crc);
  assert.ok(Math.abs(slots[0].pts - list[3].first) < 1e-6);
  assert.ok(Math.abs(slots[0].end - slots[1].pts) < 1e-6);
  assert.ok(Math.abs(slots[1].end - list[3].last) < 1e-6);
});

test("a generation that starts in the outlier takes the anchor of the next units", async () => {
  const list = units(6, { 0: -42.333333 });
  const s = await run(list);
  assert.equal(s.clockCorrections, 1);
  assert.ok(Math.abs(s.dtsAnchor - 5000) < 1e-6);
  assert.ok(Math.abs(list[1].first - (5000 + UNIT_MS)) < 1e-6);
});

test("a large outlier is accepted only when a later unit confirms the sample clock", async () => {
  const list = units(6, { 3: 400 });
  const s = await run(list);
  assert.equal(s.clockCorrections, 1);
  assert.ok(Math.abs(list[3].first - (5000 + 3 * UNIT_MS)) < 1e-6);
});

test("a real gap that persists still fails with audio-discontinuity", async () => {
  const skew = {};
  for (let i = 3; i < 8; i++) skew[i] = 400;
  const list = units(8, skew);
  await assert.rejects(run(list), /audio-discontinuity/);
});

test("a gap at the end of the stream is not confirmed and fails", async () => {
  await assert.rejects(run(units(4, { 3: 400 })), /audio-discontinuity/);
});

test("units without sample counts are rejected", async () => {
  const list = units(2);
  list[1].sourceSamples = undefined;
  await assert.rejects(run(list), /audio-sample-count/);
});

test("slot sample counts must add up to the unit", async () => {
  const list = units(2);
  list[1].slots[0].sampleCount -= 48;
  await assert.rejects(run(list), /audio-sample-count/);
});

test("a cancelled generation stops while looking ahead", async () => {
  const s = session();
  const list = units(3, { 1: 400 });
  await reconcileDtsClock(s, 0, list[0], async () => list[1]);
  const load = async () => {
    s.cancelled = true;
    return list[2];
  };
  await assert.rejects(reconcileDtsClock(s, 1, list[1], load), /cancelled/);
});

// One 512-sample block after another, with their own timestamps.
function detailed(count, skewFirst = 0) {
  const step = 512 / 48;
  const slots = Array.from({ length: count }, (_, i) => ({
    sampleCount: 512,
    pts: 5000 + i * step + (i === 0 ? skewFirst : 0),
    end: 5000 + (i + 1) * step
  }));
  return {
    input: [Buffer.alloc(1)],
    sourceSamples: 512 * count,
    first: slots[0].pts,
    last: slots.at(-1).end,
    slots
  };
}

test("a unit with enough blocks sets its clock without asking for the next one", async () => {
  for (const skew of [0, 42]) {
    const s = session();
    await reconcileDtsClock(s, 0, detailed(90, skew), async () => {
      throw new Error("asked for the next unit");
    });
    assert.ok(Math.abs(s.dtsAnchor - 5000) < 1, `anchor ${s.dtsAnchor}`);
    assert.equal(s.clockCorrections, skew ? 1 : 0);
  }
});
