import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { Platform } = await import("../js/platform/index.js");
const { PlayerController } = await import("../js/core/player/playerController.js");
const { createPlayerControllerMethods03 } =
  await import("../js/core/player/playerControllerMethods-03-start-av-play-tick-timer.js");
const { createPlayerScreenMethods30 } =
  await import("../js/ui/screens/player/playerScreenMethods-30-schedule-buffering-spinner-refresh.js");
const { createPlayerVideoEventHandlers } =
  await import("../js/ui/screens/player/playerVideoEventHandlers.js");
const { createWebOsDtsAudioMethods } =
  await import("../js/platform/webos/webosDtsAudioTranscoder.js");
Platform.isWebOS = () => true;

for (const automaticFallback of [false, true]) {
  test(`failed startup selection settles the gate (automatic fallback: ${automaticFallback})`, () => {
    const pending = {
      selectionKind: "embedded",
      selectedTrackIndex: 1,
      automaticFallback,
      entryId: "english"
    };
    const screen = {
      ...createPlayerScreenMethods30(),
      startupAudioGateActive: true,
      startupAudioPreferenceApplied: false,
      pendingWebOsAudioSelection: pending,
      clearStartupAudioPreferenceRetry() {},
      invalidateTrackDialogCaches() {},
      ensureSupportedAudioTrackSelected() {},
      renderControlButtons() {},
      renderAudioDialog() {},
      scheduleLoadingCompletionCheck() {}
    };
    PlayerController.getPlaybackReadyState = () => 4;
    const handlers = createPlayerVideoEventHandlers.call(screen, {}, () => false);
    handlers.onWebOsAudioTrackSelectionChanged({ detail: { ...pending, status: "failed" } });
    assert.equal(screen.pendingWebOsAudioSelection, null);
    assert.equal(screen.startupAudioPreferenceApplied, true);
    assert.equal(screen.isStartupGateReleaseReady(), true);
    assert.equal(
      screen.failedAutomaticAudioFallbackEntryId,
      automaticFallback ? "english" : undefined
    );
  });
}

test("manual playback failure does not change settled startup preferences", () => {
  const pending = { selectionKind: "embedded", selectedTrackIndex: 1 };
  const screen = {
    startupAudioGateActive: false,
    startupAudioPreferenceApplied: false,
    pendingWebOsAudioSelection: pending,
    invalidateTrackDialogCaches() {},
    ensureSupportedAudioTrackSelected() {},
    renderControlButtons() {},
    renderAudioDialog() {}
  };
  createPlayerVideoEventHandlers
    .call(screen, {}, () => false)
    .onWebOsAudioTrackSelectionChanged({ detail: { ...pending, status: "failed" } });
  assert.equal(screen.startupAudioPreferenceApplied, false);
});

for (const { gated, muted, releaseDuringReload } of [
  { gated: true, muted: true, releaseDuringReload: false },
  { gated: true, muted: true, releaseDuringReload: true },
  { gated: false, muted: true, releaseDuringReload: false },
  { gated: false, muted: false, releaseDuringReload: false }
]) {
  test(`native reload restores mute (gate: ${gated}, muted: ${muted}, release: ${releaseDuringReload})`, async () => {
    const video = Object.assign(new EventTarget(), {
      muted,
      readyState: 4,
      currentTime: 1,
      duration: 100,
      play: () => Promise.resolve(),
      pause() {}
    });
    const controller = {
      ...createPlayerControllerMethods03(),
      ...createWebOsDtsAudioMethods(),
      video,
      startupAudioGateActive: gated,
      startupPresentationAudioMuted: gated,
      isPlaying: true,
      isUsingNativePlayback: () => true,
      isUsingAvPlay: () => false,
      currentPlaybackUrl: "http://example.test/original.mkv",
      webOsDtsAudioState: { id: "old-conversion" },
      webOsDtsAudioFailures: new Set(),
      emitVideoEvent() {},
      resetNativeMediaState() {},
      resume() {},
      applyNativeSource() {
        if (releaseDuringReload) {
          this.setStartupAudioGate(false, { resume: false });
          this.setStartupPresentationAudioMuted(false);
        }
        queueMicrotask(() => video.dispatchEvent(new Event("loadedmetadata")));
      },
      requestConfirmedWebOsAudioTrackSelection() {
        return true;
      }
    };
    controller.setWebOsAudioTrackWithDtsConversion({}, 0, 0, "embedded", false);
    await new Promise((resolve) => setImmediate(resolve));
    const expectedMuted = releaseDuringReload ? false : muted;
    assert.equal(video.muted, expectedMuted);
    assert.equal(controller.webOsDtsAudioState.originalMuted, expectedMuted);
    controller.stopWebOsDtsAudioTranscode();
  });
}

function reloadFixture({
  exactSeek,
  gated = true,
  resumeAfterSwitch = false,
  startPosition = null
}) {
  const calls = [];
  const video = Object.assign(new EventTarget(), {
    muted: true,
    readyState: 4,
    currentTime: 7,
    duration: 100,
    play: () => Promise.resolve(),
    pause() {
      calls.push("pause");
    }
  });
  let setTime = null;
  Object.defineProperty(video, "currentTime", {
    get: () => 7,
    set: (value) => {
      setTime = value;
    }
  });
  const controller = {
    ...createPlayerControllerMethods03(),
    ...createWebOsDtsAudioMethods(),
    video,
    startupAudioGateActive: gated,
    startupPresentationAudioMuted: gated,
    isPlaying: !gated,
    isUsingNativePlayback: () => true,
    isUsingAvPlay: () => false,
    currentPlaybackUrl: "http://example.test/original.mkv",
    webOsDtsAudioState: { id: "old-conversion" },
    webOsDtsAudioFailures: new Set(),
    emitVideoEvent() {},
    resetNativeMediaState() {},
    resume() {
      calls.push("resume");
    },
    applyNativeSource() {
      queueMicrotask(() => video.dispatchEvent(new Event("loadedmetadata")));
    },
    requestConfirmedWebOsAudioTrackSelection() {
      return true;
    }
  };
  if (exactSeek) {
    controller.seekWebOsExactly = (position, options) => {
      calls.push(["exact", position, options.paused]);
      return true;
    };
  }
  controller.setWebOsAudioTrackWithDtsConversion(
    {},
    0,
    0,
    "embedded",
    false,
    resumeAfterSwitch,
    startPosition
  );
  return { controller, video, calls, setTime: () => setTime };
}

test("startup conversion holds the first frame instead of playing the silent original", () => {
  const { controller, calls } = reloadFixture({ exactSeek: true, gated: true });
  assert.deepEqual(calls, ["pause"]);
  controller.stopWebOsDtsAudioTranscode();
});

test("conversion reload restores the position with the exact seek", async () => {
  const { controller, video, calls, setTime } = reloadFixture({ exactSeek: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["pause", ["exact", 7, false]]);
  assert.equal(setTime(), null);
  assert.equal(video.muted, true);
  controller.stopWebOsDtsAudioTranscode();
});

test("conversion reload without the exact seek falls back to currentTime", async () => {
  const { controller, calls, setTime } = reloadFixture({ exactSeek: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(setTime(), 7);
  assert.equal(calls[0], "pause");
  assert.equal(
    calls.some((call) => Array.isArray(call)),
    false
  );
  controller.stopWebOsDtsAudioTranscode();
});

test("track switch during the exact seek keeps the pre-seek mute state", async () => {
  const { controller, video } = reloadFixture({ exactSeek: true, gated: false });
  await new Promise((resolve) => setImmediate(resolve));
  // The exact seek mutes the video while it decodes to the target position.
  controller.webOsDtsAudioState.originalMuted = false;
  video.muted = true;
  controller.isWebOsExactSeekInFlight = () => true;
  controller.setWebOsAudioTrackWithDtsConversion({}, 0, 0, "embedded", false);
  assert.equal(controller.webOsDtsAudioState.originalMuted, false);
  controller.stopWebOsDtsAudioTranscode();
});

test("conversion reload uses the staged webOS MKV load order", async () => {
  const calls = [];
  const video = Object.assign(new EventTarget(), {
    muted: false,
    readyState: 4,
    currentTime: 1,
    duration: 100,
    play: () => Promise.resolve(),
    pause() {}
  });
  const controller = {
    ...createWebOsDtsAudioMethods(),
    video,
    startupAudioGateActive: false,
    startupPresentationAudioMuted: false,
    isPlaying: true,
    isUsingNativePlayback: () => true,
    currentPlaybackUrl: "http://example.test/original.mkv",
    webOsDtsAudioState: { id: "old-conversion" },
    webOsDtsAudioFailures: new Set(),
    emitVideoEvent() {},
    resume() {},
    resetNativeMediaState() {
      calls.push("reset");
    },
    applyNativeSource() {
      calls.push("direct");
    },
    applyWebOsStagedNativeSource(url, engine) {
      calls.push(["src", url, engine]);
    },
    async prepareWebOsStagedNativePlayback() {
      calls.push("load");
      video.dispatchEvent(new Event("loadedmetadata"));
    },
    requestConfirmedWebOsAudioTrackSelection() {
      return true;
    }
  };
  controller.setWebOsAudioTrackWithDtsConversion({}, 0, 0, "embedded", false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [
    "reset",
    ["src", "http://example.test/original.mkv", "native-file"],
    "load"
  ]);
  controller.stopWebOsDtsAudioTranscode();
});

const { createPlayerScreenMethods31 } =
  await import("../js/ui/screens/player/playerScreenMethods-31-seek-playback-seconds.js");

for (const withOverlay of [true, false]) {
  for (const blockedBy of [null, "gate", "frame", "advance", "restore", "error", "external"]) {
    test(`hidden loading overlay releases presentation mute only after startup is ready (${blockedBy}, overlay: ${withOverlay})`, () => {
      const video = { muted: true, defaultMuted: true, volume: 1 };
      Object.assign(PlayerController, {
        video,
        startupAudioGateActive: blockedBy === "gate",
        startupPresentationAudioMuted: true,
        webOsDtsAudioState: { originalMuted: true }
      });
      const screen = {
        ...createPlayerScreenMethods30(),
        ...createPlayerScreenMethods31(),
        loadingVisible: false,
        hasPresentedPlaybackFrame: blockedBy !== "frame",
        startupPlaybackHasAdvanced: blockedBy !== "advance",
        startupAudioGateActive: blockedBy === "gate",
        pendingPlaybackRestore: blockedBy === "restore" ? {} : null,
        uiRefs: withOverlay
          ? { loadingOverlay: { classList: { add() {}, remove() {}, toggle() {} } } }
          : {},
        isStartupLoadingVisible: () => false,
        isBufferingSpinnerVisible: () => false,
        isStartupErrorVisible: () => blockedBy === "error",
        isExternalFrameMode: () => blockedBy === "external",
        isBufferingForPauseOverlay: () => false,
        isStartupGateReleaseReady: () => false,
        clearBufferingSpinnerTimer() {},
        renderSkipIntroButton() {},
        renderNextEpisodeCard() {}
      };
      screen.updateLoadingVisibility();
      assert.equal(PlayerController.startupPresentationAudioMuted, blockedBy !== null);
      assert.equal(video.muted, blockedBy !== null);
      assert.equal(PlayerController.webOsDtsAudioState.originalMuted, blockedBy !== null);
    });
  }
}

const { createPlayerScreenMethods61 } =
  await import("../js/ui/screens/player/playerScreenMethods-61-apply-audio-track.js");

const originalEmbeddedSetter = PlayerController.setWebOsEmbeddedAudioTrack;

for (const platform of ["browser", "webos", "tizen-html5", "tizen-avplay"]) {
  test(`embedded startup audio retains pending confirmation only on webOS (${platform})`, () => {
    Platform.isWebOS = () => platform === "webos";
    Platform.isTizen = () => platform.startsWith("tizen");
    PlayerController.isUsingAvPlay = () => platform === "tizen-avplay";
    PlayerController.isUsingNativePlayback = () => true;
    PlayerController.setAvPlayAudioTrack = () => true;
    PlayerController.getPlaybackReadyState = () => 4;
    PlayerController.webOsDtsAudioState = null;
    const screen = {
      ...createPlayerScreenMethods30(),
      ...createPlayerScreenMethods61(),
      startupAudioGateActive: true,
      startupAudioPreferenceApplied: true,
      pendingWebOsAudioSelection: null,
      getAudioEntries: () => [{ id: "audio-embedded-0", embeddedAudioTrackIndex: 0 }],
      isAudioEntryPending: () => false,
      getEmbeddedAudioTrackByEmbeddedIndex: () => ({ nativeTrackIndex: 0 }),
      getAudioTrackPreference: () => ({}),
      invalidateTrackDialogCaches() {},
      renderControlButtons() {},
      renderAudioDialog() {}
    };
    // Use the real non-webOS setter: it rejects the webOS operation without emitting confirmation.
    if (platform === "webos") {
      PlayerController.setWebOsEmbeddedAudioTrack = () => true;
    } else {
      PlayerController.setWebOsEmbeddedAudioTrack = originalEmbeddedSetter;
    }
    screen.applyAudioTrack(0, { automaticFallback: true });
    assert.equal(Boolean(screen.pendingWebOsAudioSelection), platform === "webos");
    assert.equal(screen.isStartupGateReleaseReady(), platform !== "webos");
  });
}

test("a conversion of unheard startup audio reloads where playback began", async () => {
  Platform.isWebOS = () => true;
  Platform.isTizen = () => false;
  const fromStart = reloadFixture({ exactSeek: true, startPosition: 0 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(fromStart.calls, ["pause"], "no seek: the file plays from its start");
  assert.equal(fromStart.setTime(), null);
  fromStart.controller.stopWebOsDtsAudioTranscode();

  const fromResume = reloadFixture({ exactSeek: true, startPosition: 5 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(fromResume.calls, ["pause", ["exact", 5, false]]);
  fromResume.controller.stopWebOsDtsAudioTranscode();
});

test("only an automatic choice that replaces unheard audio returns to the start", () => {
  const original = {
    setTrack: PlayerController.setWebOsAudioTrackWithDtsConversion,
    seek: PlayerController.seekToSeconds,
    video: PlayerController.video,
    state: PlayerController.webOsDtsAudioState
  };
  Platform.isWebOS = () => true;
  Platform.isTizen = () => false;
  let startPosition;
  PlayerController.setWebOsAudioTrackWithDtsConversion = (...args) => {
    startPosition = args[6];
    return true;
  };
  PlayerController.webOsDtsAudioState = null;
  const dts = {
    id: "dts",
    embeddedAudioTrackIndex: 0,
    supported: false,
    canTryAudioConversion: true
  };
  const convert = ({ muted = false, compatibleSelected = false, ...overrides } = {}) => {
    startPosition = undefined;
    PlayerController.video = { muted };
    const screen = {
      ...createPlayerScreenMethods61(),
      startupPlaybackBaselineSeconds: 0.2,
      startupAudioPreferenceApplying: true,
      getAudioEntries: () => [
        dts,
        { id: "aac", embeddedAudioTrackIndex: 1, selected: compatibleSelected }
      ],
      isAudioEntryPending: () => false,
      getEmbeddedAudioTrackByEmbeddedIndex: () => ({ nativeTrackIndex: 0 }),
      getAudioTrackPreference: () => ({}),
      invalidateTrackDialogCaches() {},
      renderAudioDialog() {},
      ...overrides
    };
    screen.applyAudioTrack(0);
    return startPosition;
  };
  try {
    assert.equal(convert(), 0, "the TV lists no playable track");
    assert.equal(convert({ startupPlaybackBaselineSeconds: 1200 }), 1200, "resumed playback");
    assert.equal(convert({ compatibleSelected: true, muted: true }), 0, "still muted by the gate");
    assert.equal(convert({ compatibleSelected: true }), null, "a compatible track was audible");
    assert.equal(
      convert({ startupAudioPreferenceApplying: false }),
      null,
      "the viewer chose the track"
    );
    assert.equal(
      convert({ startupPlaybackBaselineSeconds: null }),
      null,
      "not presented or already moved"
    );
    assert.equal(convert({ isLivePlayback: () => true }), null, "live");
    assert.equal(convert({ isPartySynced: () => true }), null, "watch party");

    // A seek made while the conversion is being prepared keeps its own target.
    PlayerController.webOsDtsAudioState = { startPosition: 0 };
    PlayerController.seekToSeconds = () => false;
    const seeking = {
      ...createPlayerScreenMethods31(),
      startupPlaybackBaselineSeconds: 0,
      isLivePlayback: () => false,
      getPlaybackCurrentSeconds: () => 5,
      clearSkipIntroSeekSuppression() {},
      updateLoadingVisibility() {},
      prepareBitmapSubtitleForSeek() {},
      prepareWebOsEmbeddedTextSubtitleForSeek() {},
      clearSeekLoading() {}
    };
    seeking.seekPlaybackSeconds(60);
    assert.equal(seeking.startupPlaybackBaselineSeconds, null);
    assert.equal(PlayerController.webOsDtsAudioState.startPosition, null);
  } finally {
    PlayerController.setWebOsAudioTrackWithDtsConversion = original.setTrack;
    PlayerController.seekToSeconds = original.seek;
    PlayerController.video = original.video;
    PlayerController.webOsDtsAudioState = original.state;
  }
});

test("a failed conversion logs its reason and counters, not the stream address", async () => {
  const { WebOsLunaService } = await import("../js/platform/webos/webosLunaService.js");
  const original = {
    available: WebOsLunaService.isAvailable,
    version: Platform.getWebOsMajorVersion,
    request: WebOsLunaService.request,
    fetch: globalThis.fetch,
    warn: console.warn
  };
  const lines = [];
  Platform.getWebOsMajorVersion = () => 6;
  WebOsLunaService.isAvailable = () => true;
  WebOsLunaService.request = async (_service, { method }) => {
    if (method === "ping") return { url: "http://127.0.0.1:1234" };
    if (method === "audioTranscodeCreate") return { id: "c1", path: "/audio-transcode/c1" };
    return { returnValue: true };
  };
  globalThis.Worker ||= class {
    postMessage() {}
    terminate() {}
  };
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ g: 0, error: "buffer-budget", processed: 13 })
  });
  console.warn = (...args) => lines.push(args);
  const { controller } = reloadFixture({ exactSeek: false });
  try {
    controller.nativeAudioTrackListToArray = () => [];
    controller.currentPlaybackUrl = "http://example.test/secret-token.mkv";
    controller.stopWebOsDtsAudioTranscode();
    controller.setWebOsAudioTrackWithDtsConversion({ sourceTrackId: 3 }, 1, 1, "embedded", true);
    await new Promise((resolve) => setTimeout(resolve, 700));
    const [, detail] = lines.find(([text]) => text === "webOS audio track conversion failed");
    assert.equal(detail.reason, "buffer-budget");
    assert.equal(detail.format, "dts");
    assert.equal(detail.service.processed, 13);
    assert.doesNotMatch(JSON.stringify(lines), /secret-token/);
  } finally {
    controller.stopWebOsDtsAudioTranscode();
    WebOsLunaService.isAvailable = original.available;
    Platform.getWebOsMajorVersion = original.version;
    WebOsLunaService.request = original.request;
    globalThis.fetch = original.fetch;
    console.warn = original.warn;
  }
});

// Opens a converted track at a position. "refused" are the opens the TV answers with an error.
async function openConverted({ position, refused = 0, ping = "http://127.0.0.1:1234" }) {
  const { WebOsLunaService } = await import("../js/platform/webos/webosLunaService.js");
  const original = {
    available: WebOsLunaService.isAvailable,
    version: Platform.getWebOsMajorVersion,
    request: WebOsLunaService.request,
    fetch: globalThis.fetch,
    Worker: globalThis.Worker,
    warn: console.warn
  };
  const opens = [];
  const seeks = [];
  const methods = [];
  const { controller } = reloadFixture({ exactSeek: false });
  controller.stopWebOsDtsAudioTranscode();
  const video = Object.assign(new EventTarget(), {
    muted: false,
    readyState: 4,
    currentTime: position,
    currentSrc: "",
    duration: 7200,
    play: () => Promise.resolve(),
    pause() {}
  });
  // An error of a <source> reaches the video in the capture phase only.
  const captured = new Set();
  const { addEventListener, removeEventListener } = video;
  video.addEventListener = function (type, listener, capture) {
    if (type === "error" && capture) captured.add(listener);
    addEventListener.call(this, type, listener, capture);
  };
  video.removeEventListener = function (type, listener, capture) {
    if (type === "error" && capture) captured.delete(listener);
    removeEventListener.call(this, type, listener, capture);
  };
  Object.assign(controller, {
    video,
    currentPlaybackUrl: "http://example.test/film.mkv",
    nativeAudioTrackListToArray: () => [],
    applyWebOsStagedNativeSource(url, _engine, startSeconds) {
      opens.push([url.includes("/audio-transcode/") ? "converted" : "original", startSeconds || 0]);
      const accepted = opens.length > refused;
      // A type the TV refuses never becomes the current source.
      if (accepted || !startSeconds) video.currentSrc = url;
      setImmediate(() => {
        if (accepted) video.dispatchEvent(new Event("loadedmetadata"));
        else if (startSeconds) [...captured].forEach((listener) => listener(new Event("error")));
        else video.dispatchEvent(new Event("error"));
      });
    },
    prepareWebOsStagedNativePlayback: async () => {},
    seekWebOsExactly(seconds, { inPlace }) {
      seeks.push([seconds, inPlace]);
      return true;
    }
  });
  Platform.getWebOsMajorVersion = () => 6;
  WebOsLunaService.isAvailable = () => true;
  WebOsLunaService.request = async (_service, { method }) => {
    methods.push(method);
    if (method === "ping") return { url: ping };
    if (method === "audioTranscodeCreate") return { id: "c1", path: "/audio-transcode/c1" };
    return { returnValue: true };
  };
  globalThis.Worker = class {
    postMessage() {}
    terminate() {}
  };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ g: 0 }) });
  console.warn = () => {};
  try {
    controller.setWebOsAudioTrackWithDtsConversion({ sourceTrackId: 3 }, 1, 1, "embedded", true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    return { opens, seeks, methods, failures: controller.webOsDtsAudioFailures.size };
  } finally {
    controller.stopWebOsDtsAudioTranscode();
    WebOsLunaService.isAvailable = original.available;
    Platform.getWebOsMajorVersion = original.version;
    WebOsLunaService.request = original.request;
    globalThis.fetch = original.fetch;
    globalThis.Worker = original.Worker;
    console.warn = original.warn;
  }
}

test("a converted file opens at the position, without a seek", async () => {
  const { opens, seeks } = await openConverted({ position: 158 });
  assert.deepEqual(opens, [["converted", 158]]);
  assert.deepEqual(seeks, [[158, true]]);
});

test("near the start a converted file opens the usual way", async () => {
  const { opens, seeks } = await openConverted({ position: 12 });
  assert.deepEqual(opens, [["converted", 0]]);
  assert.deepEqual(seeks, [[12, false]]);
});

test("a TV that refuses the start position gets the converted file the usual way", async () => {
  const { opens, seeks, failures } = await openConverted({ position: 158, refused: 1 });
  assert.deepEqual(opens, [
    ["converted", 158],
    ["converted", 0]
  ]);
  assert.deepEqual(seeks, [[158, false]]);
  assert.equal(failures, 0);
});

test("the original comes back the usual way when the converted file is refused twice", async () => {
  const { opens, seeks, failures } = await openConverted({ position: 158, refused: 2 });
  assert.deepEqual(opens, [
    ["converted", 158],
    ["converted", 0],
    ["original", 0]
  ]);
  assert.deepEqual(seeks, [[158, false]]);
  assert.equal(failures, 1);
});

test("no conversion is left running when the local service has no address", async () => {
  const { opens, methods } = await openConverted({ position: 158, ping: "" });
  assert.deepEqual(opens, [["original", 0]]);
  assert.equal(methods.includes("audioTranscodeCreate"), false);
});

// The conversion of a film at 158 s stops with an HTTP error from the encoder.
async function failConversionAt({ seekTarget = null, currentTime = 158, pickOnReload = false }) {
  const { WebOsLunaService } = await import("../js/platform/webos/webosLunaService.js");
  const original = {
    available: WebOsLunaService.isAvailable,
    version: Platform.getWebOsMajorVersion,
    request: WebOsLunaService.request,
    fetch: globalThis.fetch,
    Worker: globalThis.Worker,
    warn: console.warn
  };
  const lines = [];
  const { controller } = reloadFixture({ exactSeek: false });
  // The fixture dispatches loadedmetadata on this element after every load.
  const video = Object.assign(new EventTarget(), {
    muted: false,
    readyState: 4,
    currentTime: 0,
    currentSrc: "",
    duration: 7200,
    play: () => Promise.resolve(),
    pause() {}
  });
  controller.applyNativeSource = () =>
    queueMicrotask(() => video.dispatchEvent(new Event("loadedmetadata")));
  Platform.getWebOsMajorVersion = () => 6;
  WebOsLunaService.isAvailable = () => true;
  WebOsLunaService.request = async (_service, { method }) => {
    if (method === "ping") return { url: "http://127.0.0.1:1234" };
    if (method === "audioTranscodeCreate") return { id: "c1", path: "/audio-transcode/c1" };
    // Closing the converted stream makes the TV lose its position.
    if (method === "audioTranscodeStop") video.currentTime = 0;
    return { returnValue: true };
  };
  let worker = null;
  globalThis.Worker = class {
    constructor() {
      worker = this;
    }
    postMessage() {}
    terminate() {}
  };
  let error = null;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ g: 1, error }) });
  console.warn = (...args) => lines.push(args);
  try {
    controller.nativeAudioTrackListToArray = () => [];
    controller.currentPlaybackUrl = "http://example.test/film.mkv";
    controller.stopWebOsDtsAudioTranscode();
    controller.video = video;
    controller.setWebOsAudioTrackWithDtsConversion({ sourceTrackId: 3 }, 1, 1, "embedded", true);
    await new Promise((resolve) => setTimeout(resolve, 700));
    const state = controller.webOsDtsAudioState;
    video.currentTime = currentTime;
    controller.getWebOsExactSeekTargetSeconds = () => seekTarget;
    error = "Bitmap subtitle source returned HTTP 403";
    if (pickOnReload) {
      // The original file lists its tracks before its metadata is ready, and the
      // player then picks the one that can be heard.
      const load = controller.applyNativeSource;
      controller.applyNativeSource = () => {
        controller.applyNativeSource = load;
        video.currentTime = 0;
        queueMicrotask(() =>
          controller.setWebOsAudioTrackWithDtsConversion({ sourceTrackId: 4 }, 0, 0, "native")
        );
      };
    }
    worker.onmessage({ data: { error: "Error: io-500" } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const [, detail] = lines.find(([text]) => text === "webOS audio track conversion failed");
    return {
      reason: detail.reason,
      position: state.reloadPresentation.position,
      finalPosition: video.currentTime
    };
  } finally {
    controller.stopWebOsDtsAudioTranscode();
    WebOsLunaService.isAvailable = original.available;
    Platform.getWebOsMajorVersion = original.version;
    WebOsLunaService.request = original.request;
    globalThis.fetch = original.fetch;
    globalThis.Worker = original.Worker;
    console.warn = original.warn;
  }
}

test("a failed conversion returns to the film position and logs the service error", async () => {
  assert.deepEqual(await failConversionAt({}), {
    reason: "Error: io-500: Bitmap subtitle source returned HTTP 403",
    position: 158,
    finalPosition: 158
  });
});

test("a conversion that fails during an exact seek returns to the seek target", async () => {
  const { position } = await failConversionAt({ seekTarget: 158, currentTime: 2 });
  assert.equal(position, 158);
});

test("a track picked while the original file reloads keeps the film position", async () => {
  const { finalPosition } = await failConversionAt({ pickOnReload: true });
  assert.equal(finalPosition, 158);
});
