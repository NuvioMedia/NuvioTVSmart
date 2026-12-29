import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

const storage = new Map();
globalThis.localStorage ??= {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { PlayerController } = await import("./playerController.js");
const { createPlayerScreenMethods31 } =
  await import("../../ui/screens/player/playerScreenMethods-31-seek-playback-seconds.js");
const screenMethods = createPlayerScreenMethods31();
const originalDocument = globalThis.document;
const originalVideo = PlayerController.video;

afterEach(() => {
  globalThis.document = originalDocument;
  PlayerController.video = originalVideo;
  PlayerController.nativeStartSeconds = 0;
});

function createVideo() {
  const sources = [];
  return {
    sources,
    loads: 0,
    readyState: 0,
    currentTime: 0,
    paused: false,
    src: "",
    querySelectorAll: () =>
      sources.map((node) => ({ remove: () => sources.splice(sources.indexOf(node), 1) })),
    removeAttribute(name) {
      if (name === "src") this.src = "";
    },
    appendChild: (node) => sources.push(node),
    load() {
      this.loads += 1;
    }
  };
}

function open(startSeconds) {
  globalThis.document = { createElement: (tag) => ({ tag }) };
  PlayerController.video = createVideo();
  PlayerController.applyWebOsStagedNativeSource(
    "https://cdn.example/a.mkv",
    "native-file",
    startSeconds
  );
  return PlayerController.video;
}

function restoreScreen(video, timeSeconds) {
  const seeks = [];
  return {
    ...screenMethods,
    seeks,
    paused: false,
    pendingPlaybackRestore: { timeSeconds, paused: false, attempts: 0, lastAttemptAt: 0 },
    isLivePlayback: () => false,
    isTizenAvPlaySeekActive: () => false,
    getPlaybackDurationSeconds: () => 5000,
    getPlaybackCurrentSeconds: () => video.currentTime,
    seekPlaybackSeconds: (seconds) => seeks.push(seconds) > 0
  };
}

test("a resumed title hands its position to the LG player with the source", () => {
  const video = open(1015.2191);
  assert.equal(video.src, "");
  assert.equal(video.loads, 1);
  const [source] = video.sources;
  assert.equal(source.src, "https://cdn.example/a.mkv");
  const [type, option] = source.type.split(";mediaOption=");
  assert.equal(type, "video/mp4");
  assert.deepEqual(JSON.parse(decodeURIComponent(option)), {
    option: { transmission: { playTime: { start: 1015219 } } }
  });
});

test("a title without a saved position keeps the plain source", () => {
  const video = open(0);
  assert.equal(video.src, "https://cdn.example/a.mkv");
  assert.equal(video.sources.length, 0);
  assert.equal(PlayerController.isNativeStartPending(), false);
});

test("the restore waits for the first frame and does not seek again", () => {
  const video = open(1000);
  const screen = restoreScreen(video, 1000);
  screen.attemptPendingPlaybackRestore({ force: true });
  video.readyState = 4;
  screen.attemptPendingPlaybackRestore({ force: true });
  assert.ok(screen.pendingPlaybackRestore);
  video.currentTime = 999.4;
  screen.attemptPendingPlaybackRestore({ force: true });
  assert.equal(screen.pendingPlaybackRestore, null);
  assert.deepEqual(screen.seeks, []);
});

test("a TV that ignores the position still gets the seek", () => {
  const video = open(1000);
  const screen = restoreScreen(video, 1000);
  video.readyState = 4;
  video.currentTime = 0.04;
  screen.attemptPendingPlaybackRestore({ force: true });
  assert.deepEqual(screen.seeks, [1000]);
});

test("a paused start does not wait for a clock that cannot move", () => {
  const video = open(1000);
  const screen = restoreScreen(video, 1000);
  video.readyState = 4;
  video.paused = true;
  screen.attemptPendingPlaybackRestore({ force: true });
  assert.deepEqual(screen.seeks, [1000]);
});
