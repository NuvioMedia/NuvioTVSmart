import assert from "node:assert/strict";
import test from "node:test";
import { createSubtitleClock } from "./subtitleClock.js";

function createPlayback({ rate = 1 } = {}) {
  const state = { position: 10, paused: false };
  const read = createSubtitleClock({
    getCurrentTime: () => state.position,
    isPaused: () => state.paused,
    getPlaybackRate: () => rate
  });
  return { state, read };
}

const near = (actual, expected, tolerance = 0.001) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test("runs on between two readings of the position", () => {
  const { read } = createPlayback();
  near(read(0), 10);
  near(read(16), 10.016);
  near(read(100), 10.1);
  const fast = createPlayback({ rate: 2 });
  fast.read(0);
  near(fast.read(100), 10.2);
});

test("stops when the position stops for longer", () => {
  const { read } = createPlayback();
  read(0);
  near(read(5000), 10.4);
});

test("smooths readings that are late or early and never runs backwards", () => {
  const { state, read } = createPlayback();
  let previous = read(0);
  for (let now = 16; now <= 6000; now += 16) {
    // A new reading every 48 ms that is up to 40 ms late.
    if (now % 48 === 0) state.position = 10 + (now - (now % 5) * 10) / 1000;
    const time = read(now);
    assert.ok(time >= previous, `${time} after ${previous}`);
    near(time, 10 + now / 1000, 0.045);
    previous = time;
  }
});

test("waits for a reading that is behind instead of running backwards", () => {
  const { state, read } = createPlayback();
  read(0);
  const before = read(200);
  state.position = 10.01;
  near(read(216), before);
  assert.ok(read(400) > before);
});

test("follows a seek and a pause at once", () => {
  const { state, read } = createPlayback();
  read(0);
  state.position = 10.5;
  near(read(8), 10.5);
  state.position = 70;
  near(read(16), 70);
  state.position = 40;
  near(read(32), 40);
  near(read(132), 40.1);
  state.paused = true;
  near(read(148), 40);
  near(read(9000), 40);
  state.paused = false;
  near(read(9016), 40.016);
});
