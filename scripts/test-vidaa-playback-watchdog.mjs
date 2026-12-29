import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { watchVidaaFrozenPlayback } from "../js/platform/vidaa/vidaaPlaybackWatchdog.js";

function fixture() {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setInterval"] });
  const video = { paused: false, seeking: false, readyState: 4, currentTime: 10, muted: false, plays: 0 };
  video.play = async () => void (video.plays += 1);
  const controller = {
    video,
    setStartupPresentationAudioMuted: (muted) => void (video.muted = muted)
  };
  const screen = { paused: false, startupAudioGateActive: false, isStartupErrorVisible: () => false };
  const stop = watchVidaaFrozenPlayback(screen, controller);
  const run = (checks, step = 0) => {
    for (let index = 0; index < checks; index += 1) {
      video.currentTime += step;
      mock.timers.tick(1500);
    }
  };
  return { video, screen, stop, run };
}

test("moving playback is never touched, and a leftover mute is lifted", () => {
  const { video, run } = fixture();
  video.muted = true;
  run(10, 1.5);
  assert.equal(video.currentTime, 25);
  assert.equal(video.plays, 0);
  assert.equal(video.muted, false);
});

test("the mute of the startup audio gate is left alone", () => {
  const { video, screen, run } = fixture();
  screen.startupAudioGateActive = true;
  video.muted = true;
  run(5, 1.5);
  assert.equal(video.muted, true);
});

test("a stopped clock is nudged three times at most, then again after it moved", () => {
  const { video, run } = fixture();
  run(40);
  assert.equal(video.plays, 3);
  assert.ok(Math.abs(video.currentTime - 10.03) < 1e-6);
  run(3, 1.5);
  run(10);
  assert.ok(video.plays > 3);
});

test("pause, seek, buffering and a closed player are not freezes", () => {
  for (const state of [{ paused: true }, { seeking: true }, { readyState: 2 }]) {
    const { video, run } = fixture();
    Object.assign(video, state);
    run(20);
    assert.equal(video.plays, 0, JSON.stringify(state));
  }
  const { video, stop, run } = fixture();
  stop();
  run(20);
  assert.equal(video.plays, 0);
});
