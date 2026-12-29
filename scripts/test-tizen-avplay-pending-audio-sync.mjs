import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

// The startup audio preference can pick a track while AVPlay is still READY
// (held by the startup audio gate). setSelectTrack only works in PLAYING, so the
// choice waits as a pending index. READY keeps reporting the default track, and
// a track sync must not treat that as the viewer's final choice.

async function loadControllerMethods04(clock) {
  const source = await readFile(
    new URL(
      "../js/core/player/playerControllerMethods-04-sync-av-play-track-info.js",
      import.meta.url
    ),
    "utf8"
  );
  const context = vm.createContext({
    internals: {
      Platform: { isTizen: () => false },
      logTizenAvPlayDebug: () => {},
      isValidAvPlayAudioTrackSelectionState: (state) => state === "PLAYING"
    },
    Date: { now: () => clock.now },
    Number,
    Array
  });
  vm.runInContext(
    source.replace(/^import .*$/gm, "").replace(/^export /gm, "") +
      "\nthis.exports = { createPlayerControllerMethods04 };",
    context
  );
  return context.exports.createPlayerControllerMethods04();
}

const tracks = ["en", "fr", "it"].map((language, index) => ({
  type: "AUDIO",
  index: index + 1,
  extra_info: JSON.stringify({ language })
}));

function createController(methods, clock, currentIndex) {
  return {
    ...methods,
    avplayAudioTracks: [],
    avplaySubtitleTracks: [],
    selectedAvPlayAudioTrackIndex: -1,
    selectedAvPlaySubtitleTrackIndex: -1,
    pendingAvPlayAudioTrackIndex: -1,
    pendingAvPlaySubtitleTrackIndex: -1,
    desiredAvPlayAudioTrackIndex: -1,
    desiredAvPlayAudioTrackUntil: 0,
    desiredAvPlaySubtitleTrackUntil: 0,
    avplayTrackSyncAt: 0,
    avplaySeekInFlight: false,
    isUsingAvPlay: () => true,
    getAvPlay: () => ({
      getTotalTrackInfo: () => tracks,
      getCurrentStreamInfo: () => [{ type: "AUDIO", index: currentIndex() }]
    }),
    normalizeAvPlayTrackType: (type) => String(type || "").toUpperCase(),
    parseAvPlayExtraInfo: (value) => (value ? JSON.parse(value) : {}),
    pickAvPlayExtraValue: (info, keys) =>
      keys.map((key) => info?.[key]).find((value) => value != null) ?? "",
    pickAvPlayTrackLabel: (_track, index) => `Track ${index + 1}`,
    pickAvPlayTrackLanguage: (track) => JSON.parse(track.extra_info).language
  };
}

test("a selection pending while READY survives syncs that still report the default track", async () => {
  const clock = { now: 1000 };
  let current = 1;
  const controller = createController(await loadControllerMethods04(clock), clock, () => current);
  controller.syncAvPlayTrackInfo({ force: true });
  assert.equal(controller.selectedAvPlayAudioTrackIndex, 1);

  // Preference chose Italian in READY: deferred, with the 5 s desired window.
  controller.pendingAvPlayAudioTrackIndex = 3;
  controller.desiredAvPlayAudioTrackIndex = 3;
  controller.desiredAvPlayAudioTrackUntil = clock.now + 5000;

  clock.now += 30000; // the startup gate keeps AVPlay READY well past the window
  controller.syncAvPlayTrackInfo({ force: true });
  assert.equal(controller.pendingAvPlayAudioTrackIndex, 3, "pending Italian is kept");
  assert.equal(controller.selectedAvPlayAudioTrackIndex, 3);

  // Once AVPlay reports the requested track, the pending state is settled.
  current = 3;
  clock.now += 1000;
  controller.syncAvPlayTrackInfo({ force: true });
  assert.equal(controller.pendingAvPlayAudioTrackIndex, -1);
  assert.equal(controller.selectedAvPlayAudioTrackIndex, 3);

  // Without anything pending, the reported track is the truth.
  current = 2;
  clock.now += 1000;
  controller.syncAvPlayTrackInfo({ force: true });
  assert.equal(controller.selectedAvPlayAudioTrackIndex, 2);
});

async function loadControllerMethods06() {
  const source = await readFile(
    new URL(
      "../js/core/player/playerControllerMethods-06-set-av-play-audio-track.js",
      import.meta.url
    ),
    "utf8"
  );
  const context = vm.createContext({
    internals: {
      logTizenAvPlayDebug: () => {},
      isValidAvPlayAudioTrackSelectionState: (state) => state === "PLAYING",
      isValidAvPlaySubtitleTrackSelectionState: () => true,
      normalizeAvPlaySubtitleRenderMode: (value) => value
    },
    Date,
    Number,
    setTimeout: () => 0
  });
  vm.runInContext(
    source.replace(/^import .*$/gm, "").replace(/^export /gm, "") +
      "\nthis.exports = { createPlayerControllerMethods06 };",
    context
  );
  return context.exports.createPlayerControllerMethods06();
}

test("a startup selection does not expire while AVPlay is still READY", async () => {
  let state = "READY";
  let applied = 0;
  const controller = {
    ...(await loadControllerMethods06()),
    pendingAvPlayAudioTrackIndex: 3,
    desiredAvPlayAudioTrackUntil: Date.now() - 1000,
    getAvPlayState: () => state,
    applyPendingAvPlayAudioTrackSelection() {
      applied += 1;
      return state === "PLAYING";
    }
  };
  assert.equal(controller.retryPendingAvPlayStartupAudioTrackSelection(), false);
  assert.equal(controller.pendingAvPlayAudioTrackIndex, 3, "kept through READY past the window");
  assert.equal(applied, 0);

  state = "PLAYING";
  assert.equal(controller.retryPendingAvPlayStartupAudioTrackSelection(), true);
  assert.equal(applied, 1, "applied once PLAYING, even past the window");

  // A selection that still cannot be applied in PLAYING after the window is dropped.
  controller.applyPendingAvPlayAudioTrackSelection = () => false;
  assert.equal(controller.retryPendingAvPlayStartupAudioTrackSelection(), false);
  assert.equal(controller.pendingAvPlayAudioTrackIndex, -1);
});

async function loadControllerMethods03() {
  const source = await readFile(
    new URL(
      "../js/core/player/playerControllerMethods-03-start-av-play-tick-timer.js",
      import.meta.url
    ),
    "utf8"
  );
  const context = vm.createContext({
    internals: { logTizenAvPlayDebug: () => {} },
    Date,
    Number,
    String,
    setTimeout: () => 0
  });
  vm.runInContext(
    source.replace(/^import .*$/gm, "").replace(/^export /gm, "") +
      "\nthis.exports = { createPlayerControllerMethods03 };",
    context
  );
  return context.exports.createPlayerControllerMethods03();
}

function createStartController(methods, avplay) {
  return {
    ...methods,
    pendingAvPlayAudioTrackIndex: 3,
    selectedAvPlayAudioTrackIndex: 3,
    desiredAvPlayAudioTrackIndex: -1,
    desiredAvPlayAudioTrackUntil: 0,
    resolveAvPlayAudioTrackIndex: (index) => ([1, 2, 3].includes(index) ? index : -1),
    getAvPlayAudioTrackSelectionIndex: (index) => index,
    getAvPlayState: () => avplay.state,
    getCurrentAvPlayAudioTrackIndex: () => avplay.current
  };
}

test("the startup language is switched in PAUSED before playback is heard", async () => {
  const calls = [];
  const avplay = {
    state: "READY",
    current: 1,
    play() {
      calls.push("play");
      this.state = "PLAYING";
    },
    pause() {
      calls.push("pause");
      this.state = "PAUSED";
    },
    setSelectTrack(type, index) {
      if (this.state === "READY") throw new Error("PLAYER_ERROR_INVALID_STATE");
      calls.push(`${type}:${index}`);
      this.current = index;
    }
  };
  const controller = createStartController(await loadControllerMethods03(), avplay);
  assert.equal(controller.selectPendingAvPlayAudioTrackBeforeStart(avplay), true);
  assert.deepEqual(calls, ["play", "pause", "AUDIO:3"]);
  assert.equal(controller.pendingAvPlayAudioTrackIndex, -1);
  assert.equal(avplay.current, 3);
});

test("a firmware that refuses the PAUSED switch keeps the pending index", async () => {
  const avplay = {
    state: "READY",
    current: 1,
    play() {
      this.state = "PLAYING";
    },
    pause() {
      this.state = "PAUSED";
    },
    setSelectTrack() {
      throw new Error("PLAYER_ERROR_INVALID_STATE");
    }
  };
  const controller = createStartController(await loadControllerMethods03(), avplay);
  assert.equal(controller.selectPendingAvPlayAudioTrackBeforeStart(avplay), false);
  assert.equal(controller.pendingAvPlayAudioTrackIndex, 3, "left for the PLAYING retries");
});

test("nothing pending or already on the chosen track starts untouched", async () => {
  const calls = [];
  const avplay = {
    state: "READY",
    current: 3,
    play: () => calls.push("play"),
    pause: () => calls.push("pause"),
    setSelectTrack: () => calls.push("sel")
  };
  const controller = createStartController(await loadControllerMethods03(), avplay);
  assert.equal(controller.selectPendingAvPlayAudioTrackBeforeStart(avplay), false);
  controller.pendingAvPlayAudioTrackIndex = -1;
  avplay.current = 1;
  assert.equal(controller.selectPendingAvPlayAudioTrackBeforeStart(avplay), false);
  assert.deepEqual(calls, []);
});

test("Tizen 6.5+ switches the startup track in PLAYING with the audio stream disabled", async () => {
  const calls = [];
  const avplay = {
    state: "READY",
    current: 1,
    disableAudioStream() {
      calls.push("disable");
    },
    enableAudioStream() {
      calls.push("enable");
    },
    play() {
      calls.push("play");
      this.state = "PLAYING";
    },
    pause() {
      calls.push("pause");
      this.state = "PAUSED";
    },
    setSelectTrack(type, index) {
      if (this.state !== "PLAYING") throw new Error("PLAYER_ERROR_INVALID_STATE");
      calls.push(`${type}:${index}`);
      this.current = index;
    }
  };
  const controller = createStartController(await loadControllerMethods03(), avplay);
  assert.equal(controller.selectPendingAvPlayAudioTrackBeforeStart(avplay), true);
  assert.deepEqual(calls, ["disable", "play", "AUDIO:3", "pause", "enable"]);
  assert.equal(avplay.state, "PAUSED", "the normal start can call play()");
});

test("a failed silent switch restores audio and leaves AVPlay startable", async () => {
  const calls = [];
  const avplay = {
    state: "READY",
    current: 1,
    disableAudioStream() {
      calls.push("disable");
    },
    enableAudioStream() {
      calls.push("enable");
    },
    play() {
      this.state = "PLAYING";
    },
    pause() {
      calls.push("pause");
      this.state = "PAUSED";
    },
    setSelectTrack() {
      throw new Error("UnknownError");
    }
  };
  const controller = createStartController(await loadControllerMethods03(), avplay);
  assert.equal(controller.selectPendingAvPlayAudioTrackBeforeStart(avplay), false);
  assert.deepEqual(calls, ["disable", "pause", "enable"]);
  assert.equal(controller.pendingAvPlayAudioTrackIndex, 3);
});

test("startPreparedAvPlayPlayback resyncs VOD seek after pre-start audio switch before playing", async () => {
  const calls = [];
  const avplay = {
    state: "READY",
    current: 1,
    currentTimeMs: 808_000,
    disableAudioStream() {
      calls.push("disable");
    },
    enableAudioStream() {
      calls.push("enable");
    },
    play() {
      calls.push("play");
      this.state = "PLAYING";
    },
    pause() {
      calls.push("pause");
      this.state = "PAUSED";
    },
    setSelectTrack(type, index) {
      calls.push(`${type}:${index}`);
      this.current = index;
    },
    getCurrentTime() {
      return this.currentTimeMs;
    },
    seekTo(targetMs) {
      calls.push(`seekTo:${targetMs}`);
    }
  };
  const controller = {
    ...createStartController(await loadControllerMethods03(), avplay),
    playRequestToken: 1,
    avplaySeekInFlight: false,
    avplayCurrentTimeMs: 808_000,
    avplayDurationMs: 3_600_000,
    avplayStartAfterSeek: null,
    isUsingAvPlay: () => true,
    getAvPlay: () => avplay,
    reapplyAvPlayPlaybackRate() {},
    reapplyTizenAvPlayDisplayRect() {},
    startAvPlayTickTimer() {},
    syncPlaybackKeepAwake() {},
    emitVideoEvent() {},
    seekAvPlayTo(targetMs, options = {}) {
      calls.push(["seekAvPlayTo", targetMs, Boolean(options.emitEvents)]);
      this.avplaySeekInFlight = true;
      return true;
    }
  };

  assert.equal(controller.startPreparedAvPlayPlayback({ syncTracks: true }), true);
  assert.deepEqual(calls, [
    "disable",
    "play",
    "AUDIO:3",
    "pause",
    "enable",
    ["seekAvPlayTo", 807_999, false]
  ]);
  assert.deepEqual({ ...controller.avplayStartAfterSeek }, { syncTracks: true });
  assert.equal(controller.pendingAvPlayAudioTrackIndex, -1);

  // When the resync seek settles, playback starts once without re-switching.
  controller.avplaySeekInFlight = false;
  const pendingStart = controller.avplayStartAfterSeek;
  controller.avplayStartAfterSeek = null;
  assert.equal(controller.startPreparedAvPlayPlayback(pendingStart), true);
  assert.equal(calls.filter((entry) => entry === "play").length, 2);
  assert.equal(
    calls.filter((entry) => Array.isArray(entry) && entry[0] === "seekAvPlayTo").length,
    1
  );
});

test("startPreparedAvPlayPlayback handles 0 ms VOD vs live streams and sync seek returns safely", async () => {
  const createPlaybackController = async ({
    currentTimeMs = 0,
    durationMs = 0,
    seekBehavior = "async",
    isLiveProperty = null
  } = {}) => {
    const calls = [];
    const avplay = {
      state: "READY",
      current: 1,
      disableAudioStream() {},
      enableAudioStream() {},
      getStreamingProperty: isLiveProperty === null ? undefined : () => isLiveProperty,
      play() {
        calls.push("play");
        this.state = "PLAYING";
      },
      pause() {
        calls.push("pause");
        this.state = "PAUSED";
      },
      setSelectTrack(_type, index) {
        calls.push(`select:${index}`);
        this.current = index;
      },
      getCurrentTime() {
        return currentTimeMs;
      },
      seekTo() {}
    };
    const controller = {
      ...createStartController(await loadControllerMethods03(), avplay),
      playRequestToken: 1,
      avplaySeekInFlight: false,
      avplayCurrentTimeMs: currentTimeMs,
      avplayDurationMs: durationMs,
      avplayStartAfterSeek: null,
      isUsingAvPlay: () => true,
      getAvPlay: () => avplay,
      reapplyAvPlayPlaybackRate() {},
      reapplyTizenAvPlayDisplayRect() {},
      startAvPlayTickTimer() {},
      syncPlaybackKeepAwake() {},
      emitVideoEvent() {},
      seekAvPlayTo(targetMs, options = {}) {
        calls.push(["seekAvPlayTo", targetMs, Boolean(options.emitEvents)]);
        if (seekBehavior === "async") {
          this.avplaySeekInFlight = true;
          return true;
        }
        if (seekBehavior === "sync-settle") {
          const pending = this.avplayStartAfterSeek;
          this.avplayStartAfterSeek = null;
          this.startPreparedAvPlayPlayback(pending);
          return false;
        }
        return false;
      }
    };
    return { calls, controller };
  };

  // VOD at 0 ms still resyncs at 0 ms before play().
  {
    const { calls, controller } = await createPlaybackController({
      currentTimeMs: 0,
      durationMs: 1_800_000,
      seekBehavior: "async"
    });
    controller.startPreparedAvPlayPlayback({ syncTracks: true });
    assert.deepEqual(calls, ["play", "select:3", "pause", ["seekAvPlayTo", 0, false]]);
    assert.deepEqual({ ...controller.avplayStartAfterSeek }, { syncTracks: true });
  }

  // Live stream (0 ms, 0 duration) skips resync seek and starts directly.
  {
    const { calls, controller } = await createPlaybackController({
      currentTimeMs: 0,
      durationMs: 0,
      seekBehavior: "async"
    });
    controller.startPreparedAvPlayPlayback({ syncTracks: true });
    assert.deepEqual(calls, ["play", "select:3", "pause", "play"]);
    assert.equal(controller.avplayStartAfterSeek, null);
  }

  // A live channel reports its loaded window as duration: never reposition it.
  {
    const { calls, controller } = await createPlaybackController({
      currentTimeMs: 0,
      durationMs: 1_800_000,
      seekBehavior: "async"
    });
    controller.isLivePlaybackItemType = () => true;
    controller.startPreparedAvPlayPlayback({ syncTracks: true });
    assert.deepEqual(calls, ["play", "select:3", "pause", "play"]);
    assert.equal(controller.avplayStartAfterSeek, null);
  }

  // A live HLS source played as a VOD item is recognised by IS_LIVE.
  {
    const { calls, controller } = await createPlaybackController({
      currentTimeMs: 0,
      durationMs: 1_800_000,
      seekBehavior: "async",
      isLiveProperty: "1"
    });
    controller.startPreparedAvPlayPlayback({ syncTracks: true });
    assert.deepEqual(calls, ["play", "select:3", "pause", "play"]);
    assert.equal(controller.avplayStartAfterSeek, null);
  }

  // Synchronous settle inside seekAvPlayTo() starts playback once, never twice.
  {
    const { calls, controller } = await createPlaybackController({
      currentTimeMs: 120_000,
      durationMs: 1_800_000,
      seekBehavior: "sync-settle"
    });
    controller.startPreparedAvPlayPlayback({ syncTracks: true });
    assert.deepEqual(calls, [
      "play",
      "select:3",
      "pause",
      ["seekAvPlayTo", 119_999, false],
      "play"
    ]);
    assert.equal(controller.avplayStartAfterSeek, null);
  }

  // Immediate false return without settling clears avplayStartAfterSeek and plays once.
  {
    const { calls, controller } = await createPlaybackController({
      currentTimeMs: 120_000,
      durationMs: 1_800_000,
      seekBehavior: "false"
    });
    controller.startPreparedAvPlayPlayback({ syncTracks: true });
    assert.deepEqual(calls, [
      "play",
      "select:3",
      "pause",
      ["seekAvPlayTo", 119_999, false],
      "play"
    ]);
    assert.equal(controller.avplayStartAfterSeek, null);
  }
});

test("PLAYING audio switches change the track in place without seeking", async () => {
  const methods06 = await loadControllerMethods06();
  const createAudioController = ({
    currentTrack = 1,
    currentMs = 50_000,
    durationMs = 1_800_000,
    seekInFlight = false
  } = {}) => {
    const calls = [];
    const avplay = {
      current: currentTrack,
      setSelectTrack(_type, index) {
        calls.push(["setSelectTrack", index]);
        this.current = index;
      },
      getCurrentTime: () => currentMs,
      seekTo() {}
    };
    const controller = {
      ...methods06,
      playRequestToken: 1,
      playbackEngine: "tizen-avplay",
      avplaySeekInFlight: seekInFlight,
      avplayCurrentTimeMs: currentMs,
      avplayDurationMs: durationMs,
      pendingAvPlayAudioTrackIndex: -1,
      selectedAvPlayAudioTrackIndex: currentTrack,
      desiredAvPlayAudioTrackIndex: -1,
      desiredAvPlayAudioTrackUntil: 0,
      isUsingAvPlay: () => true,
      getAvPlay: () => avplay,
      getAvPlayState: () => "PLAYING",
      resolveAvPlayAudioTrackIndex: (index) =>
        [1, 2, 3].includes(Number(index)) ? Number(index) : -1,
      getAvPlayAudioTrackSelectionIndex: (index) => Number(index),
      getCurrentAvPlayAudioTrackIndex: () => avplay.current,
      trySelectAvPlayAudioTrackIndex(selectionIndex) {
        avplay.setSelectTrack("AUDIO", selectionIndex);
        return true;
      },
      retryAvPlayAudioTrackSelection(targetIndex) {
        if (this.avplaySeekInFlight) return false;
        if (this.getCurrentAvPlayAudioTrackIndex() === targetIndex) return true;
        return this.trySelectAvPlayAudioTrackIndex(targetIndex);
      },
      syncAvPlayTrackInfo() {},
      emitAvPlayTracksChanged() {},
      emitVideoEvent() {},
      seekAvPlayTo(targetMs, options = {}) {
        calls.push(["seekAvPlayTo", targetMs, Boolean(options.emitEvents)]);
        return true;
      }
    };
    return { calls, controller };
  };

  // A 1 ms seekTo() here would snap AVPlay to a keyframe and jump playback
  // forward by up to a GOP (#1991), so the switch must stay in place.
  {
    const { calls, controller } = createAudioController({
      currentTrack: 1,
      currentMs: 0,
      durationMs: 1_800_000
    });
    assert.equal(controller.setAvPlayAudioTrack(2), true);
    assert.deepEqual(calls, [["setSelectTrack", 2]]);
    assert.equal(controller.selectedAvPlayAudioTrackIndex, 2);
  }

  // No-op applyPending when already on track 2 does not switch or seek.
  {
    const { calls, controller } = createAudioController({
      currentTrack: 2,
      currentMs: 50_000,
      durationMs: 1_800_000
    });
    controller.pendingAvPlayAudioTrackIndex = 2;
    assert.equal(controller.applyPendingAvPlayAudioTrackSelection(), true);
    assert.deepEqual(calls, []);
  }

  // A real track change via applyPendingAudioTrackSelection switches once.
  {
    const { calls, controller } = createAudioController({
      currentTrack: 1,
      currentMs: 50_000,
      durationMs: 1_800_000
    });
    controller.pendingAvPlayAudioTrackIndex = 3;
    assert.equal(controller.applyPendingAvPlayAudioTrackSelection(), true);
    assert.deepEqual(calls, [["setSelectTrack", 3]]);
  }

  // Mid-seek guard in applyPendingAvPlayAudioTrackSelection must not call setSelectTrack.
  {
    const { calls, controller } = createAudioController({ currentTrack: 1, seekInFlight: true });
    controller.pendingAvPlayAudioTrackIndex = 3;
    assert.equal(controller.applyPendingAvPlayAudioTrackSelection(), false);
    assert.deepEqual(calls, []);
  }
});
