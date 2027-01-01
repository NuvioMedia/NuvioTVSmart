import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { createPlayerControllerMethods13 } =
  await import("../js/core/player/playerControllerMethods-13-resolve-remote-media-source-type.js");

// hls.js retries a 416 fragment for about a minute before it turns fatal. The
// startup watchdog on Tizen is 45 s, so the player must surface the 416 at the
// first response for its existing replay-from-start recovery to run (#1431).
const HLS_EVENTS = {
  ERROR: "hlsError",
  MEDIA_ATTACHED: "mediaAttached",
  MANIFEST_LOADED: "manifestLoaded",
  MANIFEST_PARSED: "manifestParsed",
  FRAG_BUFFERED: "fragBuffered",
  BUFFER_CODECS: "bufferCodecs",
  BUFFER_APPENDED: "bufferAppended"
};

class FakeHls {
  static Events = HLS_EVENTS;
  static ErrorTypes = { NETWORK_ERROR: "networkError", MEDIA_ERROR: "mediaError" };
  static ErrorDetails = { BUFFER_STALLED_ERROR: "bufferStalledError" };

  static isSupported() {
    return true;
  }

  constructor() {
    this.handlers = new Map();
    this.loadedUrl = "";
  }

  on(event, handler) {
    this.handlers.set(event, [...(this.handlers.get(event) || []), handler]);
  }

  attachMedia() {
    this.emit(HLS_EVENTS.MEDIA_ATTACHED);
  }

  loadSource(url) {
    this.loadedUrl = url;
  }

  startLoad() {}
  stopLoad() {}
  destroy() {}

  emit(event, data) {
    this.handlers.get(event)?.forEach((handler) => handler({}, data));
  }
}

function createController() {
  return {
    video: {
      removeAttribute() {},
      play: () => Promise.resolve()
    },
    events: [],
    hlsInstance: null,
    lastPlaybackErrorCode: 0,
    playbackEngine: "none",
    canUseHlsJs: () => true,
    isPlaybackRequestActive: () => true,
    teardownHlsInstance() {
      this.hlsInstance = null;
    },
    teardownDashInstance() {},
    buildHlsConfig: () => ({}),
    captureHlsErrorDiagnostic(data) {
      this.hlsDiagnostic = data;
    },
    emitVideoEvent(name, detail) {
      this.events.push({ name, detail });
    },
    isExpectedPlayInterruption: () => false,
    handleNativePlayStartedUnderStartupGate() {},
    applyStartupAudioGateToVideo() {}
  };
}

function startPlayback(controller) {
  globalThis.Hls = FakeHls;
  const started = createPlayerControllerMethods13().playWithHlsJs.call(
    controller,
    "http://129.225.106.195/d/master.m3u8?d=live.mpd&h_x_cnc_plugin=PlayFyProvider",
    {},
    1
  );
  assert.equal(started, true);
  return controller.hlsInstance;
}

test("a non-fatal HLS 416 is surfaced immediately for replay-from-start recovery", () => {
  const controller = createController();
  const hls = startPlayback(controller);

  hls.emit(HLS_EVENTS.ERROR, {
    fatal: false,
    type: FakeHls.ErrorTypes.NETWORK_ERROR,
    details: "fragLoadError",
    response: { code: 416 }
  });

  assert.equal(controller.lastPlaybackErrorCode, 2);
  assert.equal(controller.hlsInstance, null);
  assert.deepEqual(
    controller.events.map((entry) => entry.name),
    ["error"]
  );
  assert.equal(controller.events[0].detail.hlsResponseCode, 416);
  assert.equal(controller.events[0].detail.hlsErrorDetails, "fragLoadError");
});

test("a transient HLS 500 still goes through the normal retry budget", () => {
  const controller = createController();
  const hls = startPlayback(controller);

  hls.emit(HLS_EVENTS.ERROR, {
    fatal: false,
    type: FakeHls.ErrorTypes.NETWORK_ERROR,
    details: "fragLoadError",
    response: { code: 500 }
  });

  assert.equal(controller.hlsInstance, hls);
  assert.equal(controller.events.length, 0);
});

// #1614: a TV that cannot decode the stream audio reports a decode error on the
// audio SourceBuffer and hls.js keeps resetting it without a fatal event, which
// left the player frozen on the first frame instead of running the engine ladder.
function emitAudioAppendFailure(hls) {
  hls.emit(HLS_EVENTS.ERROR, {
    fatal: false,
    type: FakeHls.ErrorTypes.MEDIA_ERROR,
    details: "bufferAppendingError",
    sourceBufferName: "audio",
    parent: "audio"
  });
}

test("repeated audio append failures with no buffered media surface the media error", () => {
  const controller = createController();
  const hls = startPlayback(controller);

  emitAudioAppendFailure(hls);
  emitAudioAppendFailure(hls);
  assert.equal(controller.events.length, 0, "the first retries stay with hls.js");

  emitAudioAppendFailure(hls);

  assert.equal(controller.lastPlaybackErrorCode, 3);
  assert.equal(controller.hlsInstance, null);
  assert.deepEqual(
    controller.events.map((entry) => entry.name),
    ["error"]
  );
  assert.equal(controller.events[0].detail.mediaErrorCode, 3);
  assert.equal(controller.events[0].detail.hlsErrorDetails, "bufferAppendingError");
});

// #2702: Chromium 76 never accepts this audio, so hls.js must not try again.
test("MP2 audio the TV refuses leaves hls.js at the first error", () => {
  const message =
    ": Invalid MP3 (bitrate_index, channel_mode) combination : bitrate_index c channel_mode 0";
  for (const [live, currentTime, events] of [
    [true, 0, 1],
    [true, 30, 1],
    [false, 0, 1],
    [false, 30, 0]
  ]) {
    const controller = createController();
    controller.isLivePlaybackItemType = () => live;
    const hls = startPlayback(controller);
    controller.video.currentTime = currentTime;
    controller.video.error = { code: 3, message };
    emitAudioAppendFailure(hls);
    assert.equal(controller.events.length, events);
    assert.equal(controller.lastPlaybackErrorCode, events ? 3 : 0);
  }
});

test("audio append failures stop counting as soon as a fragment is buffered", () => {
  const controller = createController();
  const hls = startPlayback(controller);

  emitAudioAppendFailure(hls);
  emitAudioAppendFailure(hls);
  hls.emit(HLS_EVENTS.FRAG_BUFFERED, {});
  emitAudioAppendFailure(hls);
  emitAudioAppendFailure(hls);

  assert.equal(controller.events.length, 0);
  assert.equal(controller.hlsInstance, hls);
});

test("an audio append failure while media is already playing is left to hls.js", () => {
  const controller = createController();
  const hls = startPlayback(controller);
  controller.video.readyState = 3;
  controller.video.currentTime = 12;

  emitAudioAppendFailure(hls);
  emitAudioAppendFailure(hls);
  emitAudioAppendFailure(hls);

  assert.equal(controller.events.length, 0);
  assert.equal(controller.hlsInstance, hls);
});

// hls.js 1.7.4 reports the failed audio pipeline with details the old
// audio-only rule did not match, so the player waited for the retry ladder
// instead of running the engine ladder (#1853).
test("media errors before playback starts surface whatever the detail", () => {
  const controller = createController();
  const hls = startPlayback(controller);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal(controller.events.length, 0, "the first retries stay with hls.js");
    hls.emit(HLS_EVENTS.ERROR, {
      fatal: false,
      type: FakeHls.ErrorTypes.MEDIA_ERROR,
      details: "bufferAppendNoProgress",
      sourceBufferName: "audio"
    });
  }

  assert.equal(controller.lastPlaybackErrorCode, 3);
  assert.equal(controller.hlsInstance, null);
  assert.equal(controller.events.length, 1);
  assert.equal(controller.events[0].detail.hlsErrorDetails, "bufferAppendNoProgress");
});

test("a buffering stall is not counted as an unplayable pipeline", () => {
  const controller = createController();
  const hls = startPlayback(controller);

  for (let attempt = 0; attempt < 4; attempt += 1) {
    hls.emit(HLS_EVENTS.ERROR, {
      fatal: false,
      type: FakeHls.ErrorTypes.MEDIA_ERROR,
      details: "bufferStalledError"
    });
  }

  assert.equal(controller.events.length, 0);
  assert.equal(controller.hlsInstance, hls);
});

const mainFragment = { frag: { type: "main" } };

test("a live channel whose video never buffers leaves hls.js (#2340)", () => {
  const controller = createController();
  const hls = startPlayback(controller);
  hls.emit(HLS_EVENTS.BUFFER_CODECS, { audio: {}, video: {} });
  hls.emit(HLS_EVENTS.BUFFER_APPENDED, {
    timeRanges: { audio: { length: 1 }, video: { length: 0 } }
  });
  hls.emit(HLS_EVENTS.FRAG_BUFFERED, mainFragment);
  assert.equal(controller.events.length, 0);
  hls.emit(HLS_EVENTS.FRAG_BUFFERED, mainFragment);
  assert.equal(controller.events[0].detail.hlsErrorDetails, "videoNotBuffered");
  assert.equal(controller.lastPlaybackErrorCode, 3);
});

test("buffered video and audio-only channels stay on hls.js", () => {
  for (const video of [{ length: 1 }, undefined]) {
    const controller = createController();
    const hls = startPlayback(controller);
    hls.emit(HLS_EVENTS.BUFFER_CODECS, video ? { video: {} } : { audio: {} });
    hls.emit(HLS_EVENTS.BUFFER_APPENDED, { timeRanges: { audio: { length: 1 }, video } });
    for (let count = 0; count < 4; count += 1) hls.emit(HLS_EVENTS.FRAG_BUFFERED, mainFragment);
    assert.equal(controller.events.length, 0);
  }
});
