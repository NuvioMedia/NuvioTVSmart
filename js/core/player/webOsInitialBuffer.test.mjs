import assert from "node:assert/strict";
import { after, before, test } from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { PlayerController } = await import("./playerController.js");
const { DeviceLocalPlayerPreferences } =
  await import("../../data/local/deviceLocalPlayerPreferences.js");
const { WebOsPlaybackBuffer } = await import("../../platform/webos/webosPlaybackBuffer.js");

const originalStatus = WebOsPlaybackBuffer.status;
before(() => DeviceLocalPlayerPreferences.setWebOsInitialBufferSeconds(10));
after(() => {
  WebOsPlaybackBuffer.status = originalStatus;
});

const MB = 1024 * 1024;
const URL_ = "http://127.0.0.1:11470/playback-buffer/a/media.mkv";

function controllerWith(overrides = {}) {
  const video = { paused: true, duration: 100, seeking: false, plays: 0 };
  video.play = () => {
    video.plays += 1;
    video.paused = false;
    return Promise.resolve();
  };
  const controller = Object.create(PlayerController);
  return Object.assign(controller, {
    video,
    playRequestToken: 7,
    currentPlaybackUrl: URL_,
    webOsPlaybackBufferSessionId: "session",
    webOsDtsAudioState: null,
    isPlaying: true,
    applyStartupAudioGateToVideo() {},
    ...overrides
  });
}

// 10 of 100 seconds of a 200 MB file are 20 MB.
function statuses(...aheadMb) {
  let index = 0;
  WebOsPlaybackBuffer.status = async () => ({
    aheadBytes: aheadMb[Math.min(index++, aheadMb.length - 1)] * MB,
    targetBytes: 64 * MB,
    totalBytes: 200 * MB
  });
  return () => index;
}

const start = (controller) =>
  controller.attemptVideoPlay({
    playToken: 7,
    beforePlay: () => controller.waitForWebOsInitialBuffer(7, URL_)
  });
const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("the video starts only once the chosen seconds are buffered", async () => {
  const asked = statuses(5, 21);
  const controller = controllerWith();
  start(controller);
  await tick(800);
  assert.equal(controller.video.plays, 0);
  await tick(500);
  assert.equal(asked(), 2);
  assert.equal(controller.video.plays, 1);
});

test("a buffer smaller than the chosen seconds only has to fill up", async () => {
  statuses(58);
  const controller = controllerWith({ video: { ...controllerWith().video, duration: 10 } });
  assert.equal(await controller.waitForWebOsInitialBuffer(7, URL_), true);
});

test("close to the end of the file there is nothing more to wait for", async () => {
  WebOsPlaybackBuffer.status = async () => ({
    aheadBytes: MB,
    targetBytes: 64 * MB,
    totalBytes: 200 * MB,
    complete: true
  });
  assert.equal(await controllerWith().waitForWebOsInitialBuffer(7, URL_), true);
});

test("the end of the audio track search does not start the video early", async () => {
  statuses(1);
  const controller = controllerWith();
  start(controller);
  await tick(100);
  controller.resumeNativePlaybackAfterStartupGate();
  assert.equal(controller.video.plays, 0);
  controller.playRequestToken = 8;
  await tick(600);
  assert.equal(controller.webOsInitialBufferHold, null);
});

test("a pause during the wait is kept, and a new video cancels it", async () => {
  statuses(30);
  const controller = controllerWith({ isPlaying: false });
  start(controller);
  await tick(1200);
  assert.equal(controller.video.plays, 0);
  controller.isPlaying = true;
  controller.playRequestToken = 8;
  await tick(600);
  assert.equal(controller.video.plays, 0);
});

test("a converted track waits for the same seconds before its file is opened", async () => {
  const state = {};
  const controller = controllerWith({ webOsDtsAudioState: state });
  // 10 seconds at 2 MB/s are 20 MB. A missed answer does not end the wait.
  const asked = statuses(5, 21);
  const answer = WebOsPlaybackBuffer.status;
  let missed = false;
  WebOsPlaybackBuffer.status = async (id) => (missed ? answer(id) : ((missed = true), null));
  await controller.waitForWebOsConversionBuffer(state, 2 * MB);
  assert.equal(asked(), 2);

  const waiting = controller.waitForWebOsConversionBuffer(state, 1000 * MB);
  controller.webOsDtsAudioState = {};
  await waiting;
  assert.ok(asked() <= 3, "another track ends the wait");

  WebOsPlaybackBuffer.status = () => assert.fail("nothing to wait for");
  await controller.waitForWebOsConversionBuffer(state, 0);
});

test("without the setting or the buffer the video starts at once", async () => {
  WebOsPlaybackBuffer.status = () => assert.fail("nothing to wait for");
  assert.equal(
    await controllerWith({ webOsPlaybackBufferSessionId: "" }).waitForWebOsInitialBuffer(7, URL_),
    true
  );
  DeviceLocalPlayerPreferences.setWebOsInitialBufferSeconds(0);
  assert.equal(await controllerWith().waitForWebOsInitialBuffer(7, URL_), true);
});
