import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const avPlayerObject = { style: {} };
globalThis.window = {
  innerWidth: 1920,
  innerHeight: 1080,
  webapis: {}
};
globalThis.document = {
  visibilityState: "visible",
  documentElement: {
    clientWidth: 1920,
    clientHeight: 1080
  },
  getElementById: (id) => (id === "avPlayerObject" ? avPlayerObject : null)
};

const { Platform } = await import("../../platform/index.js");
const { PlayerController } = await import("./playerController.js");
const { createPlayerScreenMethods22 } =
  await import("../../ui/screens/player/playerScreenMethods-22-should-show-next-episode-card.js");

function createFakeVideo() {
  const events = [];
  return {
    events,
    paused: false,
    muted: false,
    currentTime: 0,
    duration: 0,
    pause() {
      this.paused = true;
    },
    load() {},
    removeAttribute() {},
    querySelectorAll() {
      return [];
    },
    dispatchEvent(event) {
      events.push({ type: event?.type, detail: event?.detail });
      return true;
    }
  };
}

function createFakeAvPlay({
  state = "PLAYING",
  throwOnGetState = false,
  autoPrepare = true,
  currentTimeMs = 45_000,
  durationMs = 120_000
} = {}) {
  const calls = [];
  let listener = null;
  const api = {
    calls,
    state,
    throwOnGetState,
    currentTimeMs,
    durationMs,
    get listener() {
      return listener;
    },
    open(url) {
      calls.push(["open", url]);
      this.state = "IDLE";
    },
    setListener(next) {
      calls.push(["setListener", next ? Object.keys(next) : []]);
      listener = next;
    },
    setDisplayRect() {},
    setDisplayMethod() {},
    setBufferingParam() {},
    setSilentSubtitle(flag) {
      calls.push(["setSilentSubtitle", flag]);
    },
    getState() {
      if (this.throwOnGetState) {
        throw new Error("AVPLAY_IPC_BROKEN");
      }
      return this.state;
    },
    getCurrentTime() {
      if (this.state === "NONE") {
        return 0;
      }
      return this.currentTimeMs;
    },
    getDuration() {
      if (this.state === "NONE") {
        return 0;
      }
      return this.durationMs;
    },
    getTotalTrackInfo: () => [],
    getCurrentStreamInfo: () => [],
    getStreamingProperty: () => "",
    prepareAsync(onPrepared) {
      this.state = "READY";
      if (autoPrepare) {
        onPrepared?.();
      }
    },
    play() {
      calls.push(["play"]);
      this.state = "PLAYING";
    },
    stop() {
      calls.push(["stop"]);
      this.state = "IDLE";
    },
    close() {
      calls.push(["close"]);
      this.state = "NONE";
    }
  };
  return api;
}

async function withTizenAvPlay(avplay, run) {
  const origIsTizen = Platform.isTizen;
  const origWebapis = globalThis.webapis;
  const origWindowWebapis = globalThis.window.webapis;
  const origVideo = PlayerController.video;
  const origSessionActive = PlayerController.playbackSessionActive;
  const origPlaybackEngine = PlayerController.playbackEngine;
  const origCurrentUrl = PlayerController.currentPlaybackUrl;
  const origPlayToken = PlayerController.playRequestToken;

  Platform.isTizen = () => true;
  globalThis.webapis = { avplay };
  globalThis.window.webapis = { avplay };
  const video = createFakeVideo();
  PlayerController.video = video;

  try {
    return await run({ video });
  } finally {
    try {
      PlayerController.teardownAvPlay();
    } catch (_) {}
    Platform.isTizen = origIsTizen;
    globalThis.webapis = origWebapis;
    globalThis.window.webapis = origWindowWebapis;
    PlayerController.video = origVideo;
    PlayerController.playbackSessionActive = origSessionActive;
    PlayerController.playbackEngine = origPlaybackEngine;
    PlayerController.currentPlaybackUrl = origCurrentUrl;
    PlayerController.playRequestToken = origPlayToken;
  }
}

test("teardownAvPlay stops before closing when avplay.getState() throws or returns empty", async () => {
  const throwingAvPlay = createFakeAvPlay({ state: "PLAYING", throwOnGetState: true });
  await withTizenAvPlay(throwingAvPlay, () => {
    PlayerController.teardownAvPlay();
    const callNames = throwingAvPlay.calls.map(([name]) => name);
    assert.ok(callNames.includes("stop"), "must attempt avplay.stop() when getState() throws");
    assert.ok(callNames.includes("close"), "must call avplay.close() after stop()");
    assert.ok(
      callNames.indexOf("stop") < callNames.indexOf("close"),
      "stop() must precede close()"
    );
  });

  const emptyStateAvPlay = createFakeAvPlay({ state: "" });
  await withTizenAvPlay(emptyStateAvPlay, () => {
    PlayerController.teardownAvPlay();
    const callNames = emptyStateAvPlay.calls.map(([name]) => name);
    assert.ok(
      callNames.includes("stop"),
      "must attempt avplay.stop() when getState() returns empty"
    );
    assert.ok(
      callNames.indexOf("stop") < callNames.indexOf("close"),
      "stop() must precede close()"
    );
  });
});

test("PlayerController.stop retries teardownAvPlay when playbackSessionActive is false but native AVPlay is still open", async () => {
  const stuckAvPlay = createFakeAvPlay({ state: "PLAYING" });
  await withTizenAvPlay(stuckAvPlay, async () => {
    PlayerController.playbackSessionActive = false;
    PlayerController.avplayActive = false;

    await PlayerController.stop({ flushProgress: false });

    const callNames = stuckAvPlay.calls.map(([name]) => name);
    assert.ok(callNames.includes("stop"), "must stop lingering native AVPlay session");
    assert.ok(callNames.includes("close"), "must close lingering native AVPlay session");
    assert.equal(stuckAvPlay.state, "NONE");
  });

  const closedAvPlay = createFakeAvPlay({ state: "NONE" });
  await withTizenAvPlay(closedAvPlay, async () => {
    PlayerController.playbackSessionActive = false;
    PlayerController.avplayActive = false;

    await PlayerController.stop({ flushProgress: false });

    assert.deepEqual(
      closedAvPlay.calls,
      [],
      "must not call stop/close when native AVPlay is already NONE"
    );
  });
});

test("AVPlay onstreamcompleted stops and closes native AVPlay while preserving the ended timeline", async () => {
  const avplay = createFakeAvPlay({ state: "NONE", currentTimeMs: 119_500, durationMs: 120_000 });
  await withTizenAvPlay(avplay, ({ video }) => {
    PlayerController.playbackSessionActive = true;
    PlayerController.currentPlaybackUrl = "https://cdn.example/hdr-movie.mkv";
    PlayerController.playRequestToken = 71;

    assert.equal(
      PlayerController.playWithAvPlay(
        "https://cdn.example/hdr-movie.mkv",
        {},
        "video/x-matroska",
        71
      ),
      true
    );
    avplay.calls.length = 0;

    avplay.listener.onstreamcompleted();

    const callNames = avplay.calls.map(([name]) => name);
    assert.ok(callNames.includes("stop"), "onstreamcompleted must stop native AVPlay");
    assert.ok(
      callNames.includes("close"),
      "onstreamcompleted must close native AVPlay to release HDR"
    );
    assert.ok(
      callNames.indexOf("stop") < callNames.indexOf("close"),
      "stop() must precede close()"
    );
    assert.equal(avplay.state, "NONE");
    assert.equal(PlayerController.isPlaybackEnded(), true);
    assert.equal(PlayerController.getCurrentTimeSeconds(), 120);
    assert.equal(PlayerController.getDurationSeconds(), 120);
    assert.ok(video.events.some((event) => event.type === "ended"));
  });
});

for (const [name, currentTimeMs, clockAtEndMs, expectedSeconds, early] of [
  ["data ending at 30% keeps the real position", 180_000, 180_000, 180, true],
  ["a clock reset at the early end keeps the last known position", 180_000, 0, 180, true],
  ["an end past the completion threshold still completes", 545_000, 545_000, 600, false],
  ["a clock that never reported a position still completes", 0, 0, 600, false]
]) {
  test(`AVPlay onstreamcompleted: ${name}`, async () => {
    const avplay = createFakeAvPlay({ state: "NONE", currentTimeMs, durationMs: 600_000 });
    await withTizenAvPlay(avplay, ({ video }) => {
      const url = "https://cdn.example/cut.mkv";
      PlayerController.playbackSessionActive = true;
      PlayerController.currentPlaybackUrl = url;
      PlayerController.playRequestToken = 72;
      PlayerController.lastKnownDurationSeconds = 0;
      assert.equal(PlayerController.playWithAvPlay(url, {}, "video/x-matroska", 72), true);
      avplay.currentTimeMs = clockAtEndMs;
      PlayerController.avplayTimelinePolledAt = 0;

      avplay.listener.onstreamcompleted();

      assert.equal(PlayerController.getCurrentTimeSeconds(), expectedSeconds);
      assert.equal(PlayerController.getDurationSeconds(), 600);
      assert.equal(PlayerController.isPlaybackEnded(), true);
      const screen = {
        ...createPlayerScreenMethods22(),
        hasPresentedPlaybackFrame: true,
        isStartupErrorVisible: () => false
      };
      assert.equal(screen.isNaturalPlaybackCompletionEligible(600), !early);
      assert.equal(video.events.filter((event) => event.type === "ended").length, 1);
    });
  });
}

test("AVPlay onerror before playback starts keeps the native session for deferred startup recovery", async () => {
  const avplay = createFakeAvPlay({ state: "NONE", autoPrepare: false });
  await withTizenAvPlay(avplay, () => {
    PlayerController.playbackSessionActive = true;
    PlayerController.currentPlaybackUrl = "https://cdn.example/hdr-startup.mkv";
    PlayerController.playRequestToken = 73;

    assert.equal(
      PlayerController.playWithAvPlay(
        "https://cdn.example/hdr-startup.mkv",
        {},
        "video/x-matroska",
        73
      ),
      true
    );
    assert.equal(avplay.state, "READY", "prepareAsync succeeded but playback has not started");
    avplay.calls.length = 0;

    avplay.listener.onerror("PLAYER_ERROR_CONNECTION_FAILED");

    const callNames = avplay.calls.map(([name]) => name);
    assert.ok(!callNames.includes("stop"), "must not stop a session that was never started");
    assert.ok(
      !callNames.includes("close"),
      "must not close before the deferred startup recovery can play"
    );
    assert.equal(avplay.state, "READY");
  });
});

test("AVPlay onerror captures diagnostics before closing native AVPlay and preserves engine/timeline for retry", async () => {
  const avplay = createFakeAvPlay({ state: "NONE", currentTimeMs: 45_000, durationMs: 120_000 });
  await withTizenAvPlay(avplay, ({ video }) => {
    PlayerController.playbackSessionActive = true;
    PlayerController.currentPlaybackUrl = "https://cdn.example/hdr-stream.mkv";
    PlayerController.playRequestToken = 72;

    assert.equal(
      PlayerController.playWithAvPlay(
        "https://cdn.example/hdr-stream.mkv",
        {},
        "video/x-matroska",
        72
      ),
      true
    );
    avplay.listener.onerrormsg("PLAYER_ERROR_CONNECTION_FAILED", "upstream socket reset");
    avplay.calls.length = 0;

    avplay.listener.onerror("PLAYER_ERROR_CONNECTION_FAILED");

    const callNames = avplay.calls.map(([name]) => name);
    assert.ok(callNames.includes("stop"), "onerror must stop native AVPlay");
    assert.ok(callNames.includes("close"), "onerror must close native AVPlay to release HDR");
    assert.ok(
      callNames.indexOf("stop") < callNames.indexOf("close"),
      "stop() must precede close()"
    );
    assert.equal(avplay.state, "NONE");
    assert.equal(PlayerController.playbackEngine, "tizen-avplay");
    assert.equal(PlayerController.getCurrentTimeSeconds(), 45);
    assert.ok(PlayerController.getLastAvPlayErrorDiagnostic());

    const errorEvent = video.events.find((event) => event.type === "error");
    assert.ok(errorEvent, "must emit error event");
    assert.equal(
      errorEvent.detail.avplaySnapshot?.state,
      "PLAYING",
      "snapshot must be captured before closing"
    );
    assert.ok(errorEvent.detail.avplayErrorDetail, "error detail must be attached to event");
  });
});
