// A UE50RU7400 decodes about 60 frames/s at 1080p through the HTML5 pipeline:
// 24 fps keeps time up to 2x, 60 fps above 1.25x stalls and freezes until a
// seek. Tizen therefore offers the Android TV speeds the measured rate allows.
import assert from "node:assert/strict";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.__NUVIO_PLATFORM__ = "tizen";

const { PlayerController } = await import("../js/core/player/playerController.js");
const ALL = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

function playVideo(fps) {
  const video = {
    playbackRate: 1,
    currentTime: 10,
    currentSrc: `blob:${fps}`,
    paused: false,
    seeking: false,
    frames: 0,
    getVideoPlaybackQuality() {
      return { totalVideoFrames: this.frames };
    }
  };
  PlayerController.video = video;
  PlayerController.tizenFrameRateSample = null;
  let now = 1000;
  const advance = (seconds) => {
    now += seconds * 1000;
    video.currentTime += seconds * video.playbackRate;
    video.frames += Math.round(seconds * video.playbackRate * fps);
    PlayerController.measureTizenVideoFrameRate(now);
  };
  return { video, advance };
}

PlayerController.isUsingAvPlay = () => false;

// Unknown frame rate (start-up): the Android TV list.
let { video, advance } = playVideo(24);
assert.deepEqual(PlayerController.getSupportedPlaybackRates(), ALL);

// 24 fps film: every speed.
advance(0);
advance(7);
advance(7);
assert.deepEqual(PlayerController.getSupportedPlaybackRates(), ALL);
assert.equal(await PlayerController.setPlaybackRate(2), true);
assert.equal(video.playbackRate, 2);

// 60 fps: nothing above 1x (1.25x would need 75 frames/s).
({ video, advance } = playVideo(60));
advance(0);
advance(7);
advance(7);
assert.deepEqual(PlayerController.getSupportedPlaybackRates(), [0.25, 0.5, 0.75, 1]);
assert.equal(await PlayerController.setPlaybackRate(1.5), false);
assert.equal(video.playbackRate, 1);
// Watch-party sync nudges stay close to 1x and still apply at 24-30 fps.
({ video, advance } = playVideo(30));
advance(0);
advance(7);
advance(7);
assert.equal(await PlayerController.setPlaybackRate(1.05), true);

// A forward seek between samples restarts the window instead of reading a low rate.
({ video, advance } = playVideo(60));
advance(0);
advance(7);
advance(7);
video.currentTime += 300;
advance(7);
assert.deepEqual(PlayerController.getSupportedPlaybackRates(), [0.25, 0.5, 0.75, 1]);

PlayerController.isUsingAvPlay = () => true;
assert.deepEqual(PlayerController.getSupportedPlaybackRates(), [1]);

console.log("Tizen playback speed fixtures passed.");
