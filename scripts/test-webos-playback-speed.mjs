// A G5 keeps the source cadence when the media server changes the rate: on a
// 24p film 1.25x and above drop frames and judder, while slower rates only
// repeat frames. webOS therefore offers the speeds up to normal only.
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

assert.deepEqual(PlayerController.getSupportedPlaybackRates(), [0.25, 0.5, 0.75, 1]);
assert.equal(await PlayerController.setPlaybackRate(1.25), false);
assert.equal(await PlayerController.setPlaybackRate(2), false);
assert.equal(commands.length, 0);
assert.equal(await PlayerController.setPlaybackRate(0.5), true);
assert.deepEqual(commands, [
  { method: "setPlayRate", mediaId: "_fixture", playRate: 0.5, audioOutput: true }
]);

// MSE-backed playback has no mediaId the media server can address.
PlayerController.isUsingNativePlayback = () => false;
assert.deepEqual(PlayerController.getSupportedPlaybackRates(), [1]);

console.log("webOS playback speed fixtures passed.");
