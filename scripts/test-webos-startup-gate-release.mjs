// The webOS startup audio gate can settle after the loading overlay is gone.
// The UI tick must release it and show the parental guide without a user action.
import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { createPlayerScreenMethods30 } =
  await import("../js/ui/screens/player/playerScreenMethods-30-schedule-buffering-spinner-refresh.js");
const { PlayerController } = await import("../js/core/player/playerController.js");

function createScreen({ ready, gateActive = true, shown = false } = {}) {
  const events = [];
  const screen = {
    ...createPlayerScreenMethods30(),
    startupAudioGateActive: gateActive,
    parentalGuideShown: shown,
    isStartupGateReleaseReady: () => ready,
    releaseStartupAudioGate: () => {
      events.push("release");
      screen.startupAudioGateActive = false;
      screen.startupAudioGateDeadline = 0;
    },
    maybeShowParentalGuideOverlay: () => {
      events.push("show");
      if (!screen.startupAudioGateActive) {
        screen.parentalGuideShown = true;
      }
    }
  };
  return { screen, events };
}

test("keeps the gate while audio preference discovery is still pending", () => {
  const { screen, events } = createScreen({ ready: false });

  screen.syncStartupGateAndParentalGuide();

  assert.deepEqual(events, ["show"]);
  assert.equal(screen.startupAudioGateActive, true);
  assert.equal(screen.parentalGuideShown, false);
});

test("releases the gate and shows the parental guide once startup is settled", () => {
  const { screen, events } = createScreen({ ready: true });

  screen.syncStartupGateAndParentalGuide();

  assert.deepEqual(events, ["release", "show"]);
  assert.equal(screen.startupAudioGateActive, false);
  assert.equal(screen.parentalGuideShown, true);
});

test("does not release or show again after the startup sequence completed", () => {
  const { screen, events } = createScreen({ ready: true, gateActive: false, shown: true });

  screen.syncStartupGateAndParentalGuide();

  assert.deepEqual(events, []);
});

test("a user pause during loading is not undone by the gate release", () => {
  const calls = [];
  const previous = PlayerController.setStartupAudioGate;
  PlayerController.setStartupAudioGate = (active, options) => calls.push([active, options]);
  try {
    const screen = {
      ...createPlayerScreenMethods30(),
      startupAudioGateActive: true,
      startupAudioGateAllowsNativePlayback: false,
      startupAudioGateDeadline: 0,
      paused: true
    };

    screen.releaseStartupAudioGate();

    assert.equal(screen.startupAudioGateActive, false, "the gate still closes");
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], false);
    assert.equal(calls[0][1].resume, false, "but native playback stays paused");
  } finally {
    PlayerController.setStartupAudioGate = previous;
  }
});

test("the gate still resumes native playback for a running playback", () => {
  const calls = [];
  const previous = PlayerController.setStartupAudioGate;
  PlayerController.setStartupAudioGate = (active, options) => calls.push([active, options]);
  try {
    const screen = {
      ...createPlayerScreenMethods30(),
      startupAudioGateActive: true,
      startupAudioGateAllowsNativePlayback: false,
      startupAudioGateDeadline: 0,
      paused: false
    };

    screen.releaseStartupAudioGate();

    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], false);
    assert.equal(calls[0][1].resume, true);
  } finally {
    PlayerController.setStartupAudioGate = previous;
  }
});

test("releasing the gate with the loading screen already hidden clears presentation mute", () => {
  const calls = [];
  const previousGate = PlayerController.setStartupAudioGate;
  const previousMuted = PlayerController.setStartupPresentationAudioMuted;
  PlayerController.setStartupAudioGate = (active, options) => calls.push(["gate", active, options]);
  PlayerController.setStartupPresentationAudioMuted = (muted) => calls.push(["muted", muted]);
  try {
    const screen = {
      ...createPlayerScreenMethods30(),
      startupAudioGateActive: true,
      startupAudioGateAllowsNativePlayback: true,
      startupAudioGateDeadline: 0,
      loadingVisible: false,
      paused: false,
      isStartupErrorVisible: () => false,
      isExternalFrameMode: () => false
    };

    screen.releaseStartupAudioGate();

    assert.deepEqual(calls, [
      ["gate", false, { resume: true }],
      ["muted", false]
    ]);
  } finally {
    PlayerController.setStartupAudioGate = previousGate;
    PlayerController.setStartupPresentationAudioMuted = previousMuted;
  }
});

test("releasing the gate while the loading screen is still visible leaves presentation mute to presentation", () => {
  const calls = [];
  const previousGate = PlayerController.setStartupAudioGate;
  const previousMuted = PlayerController.setStartupPresentationAudioMuted;
  PlayerController.setStartupAudioGate = (active, options) => calls.push(["gate", active, options]);
  PlayerController.setStartupPresentationAudioMuted = (muted) => calls.push(["muted", muted]);
  try {
    const screen = {
      ...createPlayerScreenMethods30(),
      startupAudioGateActive: true,
      startupAudioGateAllowsNativePlayback: true,
      startupAudioGateDeadline: 0,
      loadingVisible: true,
      paused: false,
      isStartupErrorVisible: () => false,
      isExternalFrameMode: () => false
    };

    screen.releaseStartupAudioGate();

    assert.deepEqual(calls, [["gate", false, { resume: true }]]);
  } finally {
    PlayerController.setStartupAudioGate = previousGate;
    PlayerController.setStartupPresentationAudioMuted = previousMuted;
  }
});

const { Platform } = await import("../js/platform/index.js");
const { createPlayerScreenMethods50 } =
  await import("../js/ui/screens/player/playerScreenMethods-50-scroll-subtitle-rail-node-into-view.js");
const { createPlayerScreenMethods51 } =
  await import("../js/ui/screens/player/playerScreenMethods-51-get-startup-preferred-subtitle-language-targets.js");
const { createPlayerScreenMethods52 } =
  await import("../js/ui/screens/player/playerScreenMethods-52-apply-startup-audio-fallback.js");

function createAudioStartupScreen(overrides = {}) {
  const option = {
    id: "embedded-audio-0",
    selected: true,
    supported: true,
    languageKey: "jpn",
    label: "Japanese",
    secondary: "",
    entry: { implicitAudioTrack: false, embeddedAudioTrackIndex: 0 }
  };
  return {
    ...createPlayerScreenMethods50(),
    ...createPlayerScreenMethods51(),
    ...createPlayerScreenMethods52(),
    startupAudioPreferenceApplied: false,
    startupAudioPreferenceApplying: false,
    startupAudioFallbackApplied: false,
    startupAudioPreferenceRetryTimer: null,
    startupAudioPreferenceRetryDeadline: 0,
    startupAudioPreferenceRetryExhausted: false,
    startupAudioTrackSetSignature: "",
    userAudioTrackSelected: false,
    pendingWebOsAudioSelection: null,
    playerRouteActive: true,
    embeddedAudioLoading: false,
    manifestLoading: false,
    trackDiscoveryInProgress: false,
    embeddedAudioTracks: [],
    manifestAudioTracks: [],
    embeddedSubtitleTracks: [],
    trackDiscoveryDeadline: 0,
    activePlaybackUrl: "http://example.test/media.mkv",
    getStartupPreferredAudioLanguageTargets: () => ["eng"],
    collectAudioOptionItems: () => [option],
    getAudioEntries: () => [option],
    findRememberedAudioOption: () => null,
    isEmbeddedTrackDiscoverySupported: () => true,
    isTrackDiscoveryWindowPending: () => false,
    canDiscoverEmbeddedAudioTracks: () => false,
    invalidateTrackDialogCaches() {},
    syncTrackState() {},
    renderControlButtons() {},
    renderAudioDialog() {},
    renderSubtitleDialog() {},
    loadEmbeddedSubtitleTracks() {},
    loadManifestTrackDataForCurrentStream() {},
    ...overrides
  };
}

function withWebOs(run) {
  const previous = Platform.isWebOS;
  Platform.isWebOS = () => true;
  try {
    return run();
  } finally {
    Platform.isWebOS = previous;
  }
}

test("webOS startup retry window stays bounded instead of reopening when it expires", () =>
  withWebOs(() => {
    const screen = createAudioStartupScreen({
      startupAudioPreferenceRetryDeadline: Date.now() - 1
    });

    assert.equal(screen.scheduleStartupAudioPreferenceRetry(), false);
    assert.equal(screen.startupAudioPreferenceRetryDeadline, 0);
    assert.equal(screen.startupAudioPreferenceRetryExhausted, true);

    assert.equal(screen.scheduleStartupAudioPreferenceRetry(), false);
    assert.equal(screen.startupAudioPreferenceRetryDeadline, 0);
  }));

test("webOS complete audio list falls back without waiting for the retry probe or window", () =>
  withWebOs(() => {
    const probeUrl = "http://example.test/media.mkv";
    const screen = createAudioStartupScreen({
      canDiscoverEmbeddedAudioTracks: () => true,
      getTrackProbeUrl: () => probeUrl,
      lastEmbeddedTrackProbeUrl: probeUrl,
      embeddedAudioTracks: [{ language: "jpn", embeddedTrackIndex: 0 }],
      embeddedAudioLoading: true,
      trackDiscoveryInProgress: true,
      startupAudioPreferenceRetryDeadline: Date.now() + 60000
    });

    assert.equal(screen.applyStartupAudioPreference(), true);
    assert.equal(screen.startupAudioPreferenceApplied, true);
    assert.equal(screen.startupAudioFallbackApplied, true);
    assert.equal(screen.startupAudioPreferenceRetryDeadline, 0);
  }));

test("webOS explicit tracks without embedded metadata still settle when the bounded window expires", () =>
  withWebOs(() => {
    const screen = createAudioStartupScreen({
      canDiscoverEmbeddedAudioTracks: () => true,
      getTrackProbeUrl: () => "http://example.test/media.mkv",
      trackDiscoveryInProgress: true,
      startupAudioPreferenceRetryDeadline: Date.now() - 1
    });

    assert.equal(screen.applyStartupAudioPreference(), false);
    assert.equal(screen.startupAudioPreferenceRetryExhausted, true);
    screen.trackDiscoveryInProgress = false;
    assert.equal(screen.applyStartupAudioPreference(), true);
    assert.equal(screen.startupAudioPreferenceApplied, true);
    assert.equal(screen.startupAudioFallbackApplied, true);
  }));

function createVideoOnlyAudioStartupScreen(overrides = {}) {
  const implicitOption = {
    id: "audio-implicit-0",
    selected: true,
    supported: true,
    languageKey: "",
    label: "Audio",
    secondary: "",
    entry: { implicitAudioTrack: true, audioTrackIndex: 0 }
  };
  return createAudioStartupScreen({
    collectAudioOptionItems: () => [implicitOption],
    getAudioEntries: () => [implicitOption],
    canDiscoverEmbeddedAudioTracks: () => true,
    getTrackProbeUrl: () => "http://example.test/video-only.mp4",
    ...overrides
  });
}

test("webOS video-only file settles once the embedded probe returns no audio tracks", () =>
  withWebOs(() => {
    const screen = createVideoOnlyAudioStartupScreen({
      lastEmbeddedTrackProbeUrl: "http://example.test/video-only.mp4",
      embeddedAudioTracks: [],
      embeddedAudioLoading: false,
      trackDiscoveryInProgress: true,
      trackDiscoveryDeadline: Date.now() + 7000
    });

    assert.equal(screen.applyStartupAudioPreference(), true);
    assert.equal(screen.startupAudioPreferenceApplied, true);
    assert.equal(screen.startupAudioFallbackApplied, true);
    assert.equal(screen.startupAudioPreferenceRetryTimer, null);
  }));

test("webOS video-only file settles when the bounded startup window ends", () =>
  withWebOs(() => {
    const screen = createVideoOnlyAudioStartupScreen({
      lastEmbeddedTrackProbeUrl: "",
      embeddedAudioTracks: [],
      embeddedAudioLoading: true,
      startupAudioPreferenceRetryExhausted: true
    });

    assert.equal(screen.applyStartupAudioPreference(), true);
    assert.equal(screen.startupAudioPreferenceApplied, true);
    assert.equal(screen.startupAudioFallbackApplied, true);
  }));

test("webOS adaptive startup with only the implicit placeholder keeps waiting for manifest discovery", () =>
  withWebOs(() => {
    const screen = createVideoOnlyAudioStartupScreen({
      canDiscoverEmbeddedAudioTracks: () => false,
      manifestLoading: true,
      startupAudioPreferenceRetryDeadline: Date.now() - 1
    });

    assert.equal(screen.applyStartupAudioPreference(), false);
    assert.equal(screen.startupAudioPreferenceApplied, false);
    assert.equal(screen.startupAudioPreferenceRetryExhausted, true);
  }));

function createNoTargetStartupScreen(option, overrides = {}) {
  const probeUrl = "http://example.test/media.mkv";
  return createAudioStartupScreen({
    getStartupPreferredAudioLanguageTargets: () => [],
    collectAudioOptionItems: () => [option],
    getAudioEntries: () => [option],
    canDiscoverEmbeddedAudioTracks: () => true,
    getTrackProbeUrl: () => probeUrl,
    lastEmbeddedTrackProbeUrl: probeUrl,
    embeddedAudioTracks: [{ codec: option.requiresAudioConversion ? "dts" : "aac", embeddedTrackIndex: 0 }],
    embeddedAudioLoading: false,
    trackDiscoveryInProgress: false,
    ...overrides
  });
}

test("webOS DTS-only file with no preferred audio target falls back to conversion", () =>
  withWebOs(() => {
    const dtsOption = {
      id: "audio-embedded-0",
      selected: false,
      supported: true,
      requiresAudioConversion: true,
      languageKey: "eng",
      label: "English",
      secondary: "",
      entryIndex: 0,
      entry: { implicitAudioTrack: false, embeddedAudioTrackIndex: 0, supported: false, canTryAudioConversion: true }
    };
    const applied = [];
    const screen = createNoTargetStartupScreen(dtsOption, {
      applyAudioTrack: (index, options) => {
        applied.push([index, options]);
        dtsOption.selected = true;
        screen.pendingWebOsAudioSelection = { selectedTrackIndex: 0, automaticFallback: true };
      }
    });

    assert.equal(screen.applyStartupAudioPreference(), false);
    assert.deepEqual(applied, [[0, { automaticFallback: true }]]);
    assert.equal(screen.startupAudioFallbackApplied, true);
    assert.equal(screen.startupAudioPreferenceApplied, false);
  }));

test("webOS selected convertible file with no target still starts conversion", () =>
  withWebOs(() => {
    const dtsOption = {
      id: "audio-embedded-0",
      selected: true,
      supported: true,
      requiresAudioConversion: true,
      languageKey: "eng",
      label: "English",
      secondary: "",
      entryIndex: 0,
      entry: { implicitAudioTrack: false, embeddedAudioTrackIndex: 0, supported: false, canTryAudioConversion: true }
    };
    const applied = [];
    const screen = createNoTargetStartupScreen(dtsOption, {
      applyAudioTrack: (index, options) => {
        applied.push([index, options]);
        screen.pendingWebOsAudioSelection = { selectedTrackIndex: 0, automaticFallback: true };
      }
    });

    assert.equal(screen.applyStartupAudioPreference(), false);
    assert.deepEqual(applied, [[0, { automaticFallback: true }]]);
    assert.equal(screen.startupAudioPreferenceApplied, false);
  }));

test("webOS compatible default with no preferred target is kept without selecting", () =>
  withWebOs(() => {
    const compatibleOption = {
      id: "audio-embedded-0",
      selected: false,
      supported: true,
      requiresAudioConversion: false,
      languageKey: "eng",
      label: "English",
      secondary: "",
      entryIndex: 0,
      entry: { implicitAudioTrack: false, embeddedAudioTrackIndex: 0, supported: true }
    };
    let applied = 0;
    const screen = createNoTargetStartupScreen(compatibleOption, {
      applyAudioTrack: () => {
        applied += 1;
      }
    });

    assert.equal(screen.applyStartupAudioPreference(), true);
    assert.equal(applied, 0);
    assert.equal(screen.startupAudioPreferenceApplied, true);
    assert.equal(screen.startupAudioFallbackApplied, false);
  }));

test("webOS no-target startup waits for explicit tracks before deciding", () =>
  withWebOs(() => {
    const implicitOption = {
      id: "audio-implicit-0",
      selected: true,
      supported: true,
      requiresAudioConversion: false,
      languageKey: "",
      label: "Audio",
      secondary: "",
      entry: { implicitAudioTrack: true, audioTrackIndex: 0 }
    };
    const screen = createAudioStartupScreen({
      getStartupPreferredAudioLanguageTargets: () => [],
      collectAudioOptionItems: () => [implicitOption],
      getAudioEntries: () => [implicitOption],
      canDiscoverEmbeddedAudioTracks: () => true,
      getTrackProbeUrl: () => "http://example.test/media.mkv",
      lastEmbeddedTrackProbeUrl: "",
      embeddedAudioTracks: [],
      embeddedAudioLoading: true,
      trackDiscoveryInProgress: true
    });

    assert.equal(screen.applyStartupAudioPreference(), false);
    assert.equal(screen.startupAudioPreferenceApplied, false);
    assert.ok(screen.startupAudioPreferenceRetryDeadline > Date.now());
  }));
