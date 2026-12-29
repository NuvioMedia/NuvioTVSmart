import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { PlayerController } = await import("./playerController.js");

// Behaves like the affected firmware: seekTo() works only on the first TEXT track.
function start({ silent = false, sourceType = "video/x-matroska" } = {}) {
  const calls = [];
  let text = 3;
  let muted = false;
  let onSeeked = null;
  const avplay = {
    calls,
    getText: () => text,
    isMuted: () => muted,
    settle: () => onSeeked(),
    getState: () => "PLAYING",
    getCurrentTime: () => 5000,
    getDuration: () => 600000,
    getTotalTrackInfo: () => [
      { type: "VIDEO", index: 0 },
      { type: "AUDIO", index: 1 },
      { type: "TEXT", index: 3 },
      { type: "TEXT", index: 4 }
    ],
    getCurrentStreamInfo: () => [
      { type: "AUDIO", index: 1 },
      { type: "TEXT", index: text }
    ],
    setSilentSubtitle: (value) => {
      muted = value;
    },
    setSelectTrack: (type, index) => {
      calls.push(`${type} ${index}`);
      text = index;
    },
    seekTo: (_ms, ok) => {
      calls.push(`seekTo on ${text}`);
      onSeeked = ok;
    },
    stop() {},
    close() {}
  };
  Object.assign(PlayerController, {
    video: null,
    playbackEngine: "tizen-avplay",
    isUsingAvPlay: () => true,
    getAvPlay: () => avplay,
    emitVideoEvent() {},
    startAvPlayTickTimer() {},
    currentPlaybackMediaSourceType: sourceType,
    avplaySeekInFlight: false
  });
  PlayerController.syncAvPlayTrackInfo({ force: true });
  assert.equal(PlayerController.setAvPlaySubtitleTrack(4, { renderMode: "html" }), true);
  if (silent) PlayerController.setAvPlaySubtitleTrack(-1);
  // The bounded "desired track" window has expired, as in normal playback.
  PlayerController.desiredAvPlaySubtitleTrackUntil = 0;
  calls.length = 0;
  return avplay;
}

test.afterEach(() => PlayerController.teardownAvPlay());

test("a seek runs on the first text track and restores the wanted one", () => {
  const avplay = start();
  for (let round = 0; round < 2; round += 1) {
    avplay.calls.length = 0;
    assert.equal(PlayerController.seekAvPlayTo(15000), true);
    assert.deepEqual(avplay.calls, ["TEXT 3", "seekTo on 3"]);
    assert.equal(PlayerController.getSelectedAvPlaySubtitleTrackIndex(), 4);
    avplay.settle();
    assert.equal(avplay.getText(), 4);
    assert.equal(avplay.isMuted(), true, "HTML mode keeps the native output muted");
    assert.equal(PlayerController.getSelectedAvPlaySubtitleTrackIndex(), 4);
    assert.equal(PlayerController.pendingAvPlaySubtitleTrackIndex, -1);
  }
});

test("a pending audio choice does not replace the restored subtitle", () => {
  const avplay = start();
  PlayerController.seekAvPlayTo(15000);
  PlayerController.pendingAvPlayAudioTrackIndex = 1;
  avplay.settle();
  assert.equal(avplay.getText(), 4);
  assert.equal(PlayerController.getSelectedAvPlaySubtitleTrackIndex(), 4);
});

test("subtitles turned off before or during the seek stay off", () => {
  const before = start({ silent: true });
  PlayerController.seekAvPlayTo(15000);
  before.settle();
  assert.deepEqual(before.calls, ["TEXT 3", "seekTo on 3"]);
  assert.equal(PlayerController.getSelectedAvPlaySubtitleTrackIndex(), -1);
  assert.equal(before.isMuted(), true);
  PlayerController.teardownAvPlay();

  const during = start();
  PlayerController.seekAvPlayTo(15000);
  PlayerController.setAvPlaySubtitleTrack(-1);
  during.settle();
  assert.deepEqual(during.calls, ["TEXT 3", "seekTo on 3"]);
  assert.equal(PlayerController.getSelectedAvPlaySubtitleTrackIndex(), -1);
});

test("the first text track and adaptive streams seek without a track switch", () => {
  const first = start();
  PlayerController.setAvPlaySubtitleTrack(3);
  first.calls.length = 0;
  PlayerController.seekAvPlayTo(15000);
  assert.deepEqual(first.calls, ["seekTo on 3"]);
  PlayerController.teardownAvPlay();

  const hls = start({ sourceType: "application/x-mpegurl" });
  PlayerController.seekAvPlayTo(15000);
  assert.deepEqual(hls.calls, ["seekTo on 4"]);
});
