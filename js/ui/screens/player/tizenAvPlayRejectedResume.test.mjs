import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = { innerWidth: 1920, innerHeight: 1080, webapis: {} };
globalThis.document = {
  visibilityState: "visible",
  documentElement: { clientWidth: 1920, clientHeight: 1080 },
  getElementById: () => null
};

const { Platform } = await import("../../../platform/index.js");
const { PlayerController } = await import("../../../core/player/playerController.js");
const { createPlayerScreenMethods30 } =
  await import("./playerScreenMethods-30-schedule-buffering-spinner-refresh.js");
const { createPlayerScreenMethods31 } =
  await import("./playerScreenMethods-31-seek-playback-seconds.js");
const { createPlayerScreenMethods38 } =
  await import("./playerScreenMethods-38-schedule-playback-stall-guard.js");

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

// A file that declares 10:00 but has no data from `dataEndMs` on. As on the
// S90F, a rejected seek followed by an audio switch makes the next seek hang.
function createAvPlay({ dataEndMs, throws, error }) {
  let rejected = false;
  let switched = false;
  const avplay = {
    calls: [],
    frozen: false,
    state: "NONE",
    position: 0,
    open() {
      avplay.calls.push("open");
      avplay.state = "IDLE";
      avplay.position = 0;
      rejected = false;
      switched = false;
    },
    prepareAsync(done) {
      setTimeout(() => {
        avplay.state = "READY";
        done();
      }, 0);
    },
    setListener() {},
    setDisplayRect() {},
    getState: () => avplay.state,
    getCurrentTime: () => avplay.position,
    getDuration: () => 600000,
    getTotalTrackInfo: () => [
      { type: "VIDEO", index: 0 },
      { type: "AUDIO", index: 1 },
      { type: "AUDIO", index: 2 }
    ],
    getCurrentStreamInfo: () => [{ type: "AUDIO", index: switched ? 2 : 1 }],
    setSelectTrack(type, index) {
      avplay.calls.push(`${type} ${index}`);
      switched = true;
    },
    seekTo(ms, done, failed) {
      avplay.calls.push(`seek ${ms}`);
      if (rejected && switched) {
        avplay.frozen = true;
        return;
      }
      if (ms >= dataEndMs) {
        rejected = true;
        const failure = Object.assign(new Error("Invalid values"), { name: error });
        if (throws) throw failure;
        setTimeout(() => failed(failure), 0);
        return;
      }
      setTimeout(() => {
        avplay.position = ms;
        done();
      }, 0);
    },
    play() {
      avplay.calls.push("play");
      avplay.state = "PLAYING";
    },
    pause() {
      avplay.state = "PAUSED";
    },
    stop() {
      avplay.state = "IDLE";
    },
    close() {
      avplay.state = "NONE";
    }
  };
  return avplay;
}

async function resumeAt(
  timeSeconds,
  { dataEndMs = 180000, throws = false, error = "InvalidValuesError", whilePlaying = null } = {}
) {
  const isTizen = Platform.isTizen;
  const avplay = createAvPlay({ dataEndMs, throws, error });
  Platform.isTizen = () => true;
  globalThis.webapis = { avplay };
  globalThis.window.webapis = { avplay };
  const url = "https://cdn.example.invalid/episode.mkv";
  const screen = {};
  Object.assign(screen, createPlayerScreenMethods30(), createPlayerScreenMethods31(), {
    ...createPlayerScreenMethods38(),
    activePlaybackUrl: url,
    paused: false,
    hasPresentedPlaybackFrame: false,
    pendingPlaybackRestore: { timeSeconds, paused: false, attempts: 0, lastAttemptAt: 0 },
    isLivePlayback: () => false,
    getPlaybackCurrentSeconds: () => PlayerController.getCurrentTimeSeconds(),
    getPlaybackDurationSeconds: () => PlayerController.getDurationSeconds(),
    getStreamCandidateByUrl: () => null,
    getCurrentStreamCandidate: () => null,
    seekPlaybackSeconds: (seconds) => PlayerController.seekToSeconds(seconds),
    async playStreamByUrl(_url, { preservePendingRestore = false } = {}) {
      if (!preservePendingRestore) screen.pendingPlaybackRestore = null;
      // The real method ignores events of the outgoing session in this state.
      screen.hdrAwaitingStreamStart = "pending-bootstrap";
      await null;
      screen.hdrAwaitingStreamStart = false;
      PlayerController.playRequestToken += 1;
      PlayerController.playWithAvPlay(url, {}, null, PlayerController.playRequestToken);
      // The preferred audio language is the second track.
      PlayerController.pendingAvPlayAudioTrackIndex = 2;
    }
  });
  PlayerController.video = {
    dispatchEvent({ type, detail }) {
      if (type === "avplayseekrejected") screen.reopenAfterRejectedSeek(detail);
      if (type === "loadedmetadata") screen.attemptPendingPlaybackRestore({ force: true });
      if (["canplay", "seeked", "timeupdate", "playing"].includes(type))
        screen.attemptPendingPlaybackRestore();
      return true;
    }
  };
  PlayerController.playbackSessionActive = true;
  PlayerController.currentPlaybackUrl = url;
  PlayerController.startupAudioGateActive = false;
  PlayerController.avplaySeekSettledAt = 0;
  PlayerController.avplayLastSeekOutcome = null;
  try {
    await screen.playStreamByUrl(url, { preservePendingRestore: true });
    for (let step = 0; step < 20; step += 1) await tick();
    if (whilePlaying) {
      avplay.calls.length = 0;
      whilePlaying({ avplay, screen });
      for (let step = 0; step < 20; step += 1) await tick();
    }
    return { avplay, screen, playing: PlayerController.isPlaying, state: avplay.state };
  } finally {
    PlayerController.teardownAvPlay();
    PlayerController.playbackSessionActive = false;
    PlayerController.isPlaying = false;
    Platform.isTizen = isTizen;
  }
}

for (const throws of [false, true]) {
  test(`a resume position without data reopens the file slightly earlier (${throws ? "thrown" : "callback"} error)`, async () => {
    const { avplay, screen, playing } = await resumeAt(180.076, { throws });
    assert.equal(avplay.frozen, false);
    assert.equal(playing, true);
    assert.equal(screen.pendingPlaybackRestore, null);
    assert.deepEqual(avplay.calls.slice(0, 4), ["open", "seek 180076", "open", "seek 175076"]);
    assert.ok(avplay.position >= 175000);
  });

  test(`a second rejection starts from the beginning in a new session (${throws ? "thrown" : "callback"} error)`, async () => {
    const { avplay, playing } = await resumeAt(180.076, { throws, dataEndMs: 60000 });
    assert.equal(avplay.frozen, false);
    assert.equal(playing, true);
    assert.deepEqual(avplay.calls.slice(0, 5), [
      "open",
      "seek 180076",
      "open",
      "seek 175076",
      "open"
    ]);
    assert.equal(avplay.calls.filter((call) => call === "open").length, 3);
  });
}

test("a valid resume position and other seek errors keep a single session", async () => {
  const valid = await resumeAt(120);
  assert.equal(valid.playing, true);
  assert.equal(valid.avplay.calls.filter((call) => call === "open").length, 1);

  const nearStart = await resumeAt(4, { dataEndMs: 1000 });
  assert.equal(nearStart.avplay.calls.filter((call) => call === "open").length, 1);

  const other = await resumeAt(180.076, { error: "InvalidAccessError" });
  assert.equal(other.avplay.calls.filter((call) => call === "open").length, 1);
});

for (const throws of [false, true]) {
  test(`a skip past the data during playback goes back to where the video was (${throws ? "thrown" : "callback"} error)`, async () => {
    const { avplay, screen, playing, state } = await resumeAt(120, {
      throws,
      whilePlaying: ({ avplay }) => {
        avplay.position = 170000;
        PlayerController.seekToSeconds(190);
      }
    });
    assert.equal(avplay.frozen, false);
    assert.equal(playing, true);
    assert.equal(state, "PLAYING");
    assert.equal(screen.pendingPlaybackRestore, null);
    assert.deepEqual(avplay.calls.slice(0, 3), ["seek 190000", "open", "seek 170000"]);
    assert.equal(avplay.calls.filter((call) => call === "open").length, 1);
    assert.ok(avplay.position >= 169000 && avplay.position <= 170000);
  });
}

test("a skip past the data while paused stays paused where the video was", async () => {
  const { avplay, screen, state } = await resumeAt(120, {
    whilePlaying: ({ avplay, screen }) => {
      avplay.position = 170000;
      PlayerController.pause();
      screen.paused = true;
      PlayerController.seekToSeconds(190);
    }
  });
  assert.equal(avplay.calls.filter((call) => call === "open").length, 1);
  assert.equal(screen.paused, true);
  assert.equal(state, "PAUSED");
  assert.ok(avplay.position >= 169000 && avplay.position <= 170000);
});

test("a valid skip and a rejected silent track resync keep the session", async () => {
  const { avplay } = await resumeAt(120, {
    whilePlaying: () => PlayerController.seekToSeconds(150)
  });
  assert.deepEqual(avplay.calls, ["seek 150000"]);

  const resync = await resumeAt(120, {
    whilePlaying: () => PlayerController.seekAvPlayTo(190000, { emitEvents: false })
  });
  assert.deepEqual(resync.avplay.calls, ["seek 190000"]);
});
