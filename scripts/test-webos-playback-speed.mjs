// LG TVs drop frames after switching to a faster rate until the next seek, so
// the player seeks to the current position itself. A C5 cannot sustain 2x on 4K
// Dolby Vision: the list stops at 1.75x, but a watch party still applies the
// host's rate and its nudges like the Android client does.
import assert from "node:assert/strict";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.__NUVIO_PLATFORM__ = "webos";

const { PlayerController } = await import("../js/core/player/playerController.js");

PlayerController.video = { mediaId: "_fixture", playbackRate: 1 };
PlayerController.isUsingNativePlayback = () => true;
const commands = [];
PlayerController.requestWebOsMediaCommand = async (method, payload) => {
  commands.push({ method, ...payload });
  return { returnValue: true };
};

assert.deepEqual(
  PlayerController.getSupportedPlaybackRates(),
  [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75]
);
assert.equal(await PlayerController.setPlaybackRate(2.5), false);
assert.equal(commands.length, 0);
assert.equal(await PlayerController.setPlaybackRate(0.5), true);
assert.deepEqual(commands, [
  { method: "setPlayRate", mediaId: "_fixture", playRate: 0.5, audioOutput: true }
]);

// Party rate and +-5% nudge: applied even above the selectable list.
assert.equal(await PlayerController.setPlaybackRate(1.25), true);
assert.equal(await PlayerController.setPlaybackRate(1.05), true);

// Faster rates seek to the current position once applied; slower ones do not.
// The dialog closes after a choice, like on Android TV.
const { createPlayerScreenMethods62 } =
  await import("../js/ui/screens/player/playerScreenMethods-62-render-audio-control-item.js");
let closed = 0;
const screen = {
  ...createPlayerScreenMethods62(),
  renderControlButtons() {},
  renderSpeedDialog() {},
  closeSpeedDialog() {
    closed += 1;
  }
};
const seeks = [];
PlayerController.seekToSeconds = (seconds) => seeks.push(seconds);
PlayerController.video.currentTime = 42;
assert.equal(await screen.applyPlaybackSpeed(0.75), true);
assert.deepEqual(seeks, []);
assert.equal(await screen.applyPlaybackSpeed(1.5), true);
assert.deepEqual(seeks, [42]);
assert.equal(closed, 2);

// MSE-backed playback has no mediaId the media server can address.
PlayerController.isUsingNativePlayback = () => false;
assert.deepEqual(PlayerController.getSupportedPlaybackRates(), [1]);

console.log("webOS playback speed fixtures passed.");
