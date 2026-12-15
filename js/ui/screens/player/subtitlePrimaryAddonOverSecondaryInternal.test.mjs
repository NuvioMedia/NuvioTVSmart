import assert from "node:assert/strict";
import test from "node:test";

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear()
  };
}

const { PlayerController } = await import("../../../core/player/playerController.js");
const { PlayerSettingsStore } = await import("../../../data/local/playerSettingsStore.js");
const { PlayerScreen } = await import("./playerScreen.js");

function createTestSubtitlePlayer(overrides = {}) {
  const textTracks = overrides.textTracks || [
    { language: "en", label: "English", mode: "disabled" }
  ];

  return {
    ...PlayerScreen,
    trackDialogCache: {},
    invalidateTrackDialogCaches() {
      this.trackDialogCache = {};
    },
    params: { itemId: "tt0773262", itemType: "series", videoId: "tt0773262:1:2" },
    streamCandidates: [],
    currentStreamIndex: 0,
    subtitles: [],
    embeddedSubtitleTracks: [],
    manifestSubtitleTracks: [],
    selectedSubtitleTrackIndex: -1,
    selectedEmbeddedSubtitleTrackIndex: -1,
    selectedAddonSubtitleId: null,
    selectedManifestSubtitleTrackId: null,
    subtitleLoading: false,
    embeddedSubtitleLoading: false,
    manifestLoading: false,
    trackDiscoveryInProgress: false,
    startupAudioPreferenceApplied: true,
    startupSubtitlePreferenceApplied: false,
    startupSubtitlePreferenceApplying: false,
    startupSubtitleRestoring: false,
    userSubtitleTrackSelected: false,
    rememberedSubtitleTrackPreference: null,
    subtitleSelectionToken: 0,
    builtInSubtitleCount: textTracks.length,
    externalTrackNodes: [],
    isAudioPreferenceDiscoveryPending: () => false,
    isTrackDiscoveryWindowPending: () => false,
    isWebOsEngineFsEmbeddedTrackDiscoveryPending: () => false,
    canDiscoverEmbeddedSubtitleTracks: () => false,
    shouldUseEmbeddedSubtitleTracks: () => false,
    isCurrentSourceAdaptiveManifest: () => false,
    collectAudioOptionItems: () => [],
    getTextTracks: () => textTracks,
    getSubtitleDialogSubtitles() {
      return this.subtitles;
    },
    rememberSubtitleOptionFocus: () => {},
    rememberSubtitleTrackSelection: () => {},
    resetAutomaticSubtitleSyncState: () => {},
    getActiveSubtitleSelectionKey: () => "",
    disableEmbeddedSubtitleSelection: () => {},
    clearMountedExternalSubtitleTracks: () => {},
    clearHtmlSubtitleOverlay: () => {},
    destroyAssSubtitleRenderer: () => {},
    resetSubtitleDelayAfterSelectionChange: () => {},
    refreshSubtitleCueStyles: () => {},
    renderControlButtons: () => {},
    renderSubtitleDialog: () => {},
    applyFallbackAddonSubtitle: async () => {},
    ...overrides
  };
}

test("defers latching secondary internal subtitle while primary addon subtitles are still loading", () => {
  const originalGet = PlayerSettingsStore.get;
  const originalIsUsingAvPlay = PlayerController.isUsingAvPlay;
  const originalSetSubtitleTrack = PlayerController.setSubtitleTrack;
  PlayerSettingsStore.get = () => ({
    subtitlesEnabled: true,
    subtitleStyle: { preferredLanguage: "pl", secondaryPreferredLanguage: "en" }
  });
  PlayerController.isUsingAvPlay = () => false;
  PlayerController.setSubtitleTrack = () => true;

  try {
    const player = createTestSubtitlePlayer({ subtitleLoading: true, subtitles: [] });

    assert.equal(player.applyStartupSubtitlePreference(), false);
    assert.equal(player.startupSubtitlePreferenceApplied, false);
    assert.equal(player.selectedSubtitleTrackIndex, -1);

    player.subtitles = [
      {
        id: "addon-pl-1",
        lang: "pol",
        url: "https://subs.example.test/pl.srt",
        addonName: "OpenSubtitles"
      }
    ];
    player.subtitleLoading = false;
    player.invalidateTrackDialogCaches();

    assert.equal(player.applyStartupSubtitlePreference(), true);
    assert.equal(player.startupSubtitlePreferenceApplied, true);
    assert.equal(player.selectedAddonSubtitleId, "addon-pl-1");
  } finally {
    PlayerSettingsStore.get = originalGet;
    PlayerController.isUsingAvPlay = originalIsUsingAvPlay;
    PlayerController.setSubtitleTrack = originalSetSubtitleTrack;
  }
});

test("remembered ADDON primary preference does not provisionally enable secondary internal subtitle while loading", () => {
  const originalGet = PlayerSettingsStore.get;
  const originalIsUsingAvPlay = PlayerController.isUsingAvPlay;
  const originalSetSubtitleTrack = PlayerController.setSubtitleTrack;
  PlayerSettingsStore.get = () => ({
    subtitlesEnabled: true,
    subtitleStyle: { preferredLanguage: "pl", secondaryPreferredLanguage: "en" }
  });
  PlayerController.isUsingAvPlay = () => false;
  PlayerController.setSubtitleTrack = () => true;

  try {
    const player = createTestSubtitlePlayer({
      subtitleLoading: true,
      subtitles: [],
      rememberedSubtitleTrackPreference: {
        type: "ADDON",
        language: "pl",
        addonId: "prev-ep-pl",
        addonUrl: "https://subs.example.test/ep1.pl.srt",
        addonName: "OpenSubtitles"
      }
    });

    assert.equal(player.applyStartupSubtitlePreference(), false);
    assert.equal(player.selectedSubtitleTrackIndex, -1);

    player.subtitles = [
      {
        id: "next-ep-pl",
        lang: "pol",
        url: "https://subs.example.test/ep2.pl.srt",
        addonName: "OpenSubtitles"
      }
    ];
    player.subtitleLoading = false;
    player.invalidateTrackDialogCaches();

    assert.equal(player.applyStartupSubtitlePreference(), true);
    assert.equal(player.selectedAddonSubtitleId, "next-ep-pl");
  } finally {
    PlayerSettingsStore.get = originalGet;
    PlayerController.isUsingAvPlay = originalIsUsingAvPlay;
    PlayerController.setSubtitleTrack = originalSetSubtitleTrack;
  }
});

test("upgrades an auto-selected secondary internal track to a primary addon track, while preserving manual user selections", () => {
  const originalGet = PlayerSettingsStore.get;
  const originalIsUsingAvPlay = PlayerController.isUsingAvPlay;
  const originalSetSubtitleTrack = PlayerController.setSubtitleTrack;
  PlayerSettingsStore.get = () => ({
    subtitlesEnabled: true,
    subtitleStyle: { preferredLanguage: "pl", secondaryPreferredLanguage: "en" }
  });
  PlayerController.isUsingAvPlay = () => false;
  PlayerController.setSubtitleTrack = () => true;

  try {
    // Auto-selected secondary English track first (when addons were not available yet)
    const autoPlayer = createTestSubtitlePlayer({
      subtitleLoading: false,
      subtitles: []
    });
    assert.equal(autoPlayer.applyStartupSubtitlePreference(), true);
    assert.equal(autoPlayer.startupSubtitlePreferenceApplied, true);
    assert.equal(autoPlayer.selectedSubtitleTrackIndex, 0);

    // Primary Polish addon arrives later -> must upgrade like Android SubtitleRaceConditionUpgradeTest
    autoPlayer.subtitles = [
      {
        id: "late-pl-1",
        lang: "pol",
        url: "https://subs.example.test/late-pl.srt",
        addonName: "OpenSubtitles"
      }
    ];
    autoPlayer.invalidateTrackDialogCaches();
    assert.equal(autoPlayer.applyStartupSubtitlePreference(), true);
    assert.equal(autoPlayer.selectedAddonSubtitleId, "late-pl-1");

    // Manual user selection of English via real applySubtitleEntry() must NOT be overridden by late Polish addon
    const manualPlayer = createTestSubtitlePlayer({
      subtitleLoading: false,
      subtitles: []
    });
    manualPlayer.applySubtitleEntry({ trackIndex: 0 });
    assert.equal(manualPlayer.userSubtitleTrackSelected, true);

    manualPlayer.subtitles = [
      {
        id: "late-pl-2",
        lang: "pol",
        url: "https://subs.example.test/late-pl-2.srt",
        addonName: "OpenSubtitles"
      }
    ];
    manualPlayer.invalidateTrackDialogCaches();
    assert.equal(manualPlayer.applyStartupSubtitlePreference(), false);
    assert.equal(manualPlayer.selectedAddonSubtitleId, null);
  } finally {
    PlayerSettingsStore.get = originalGet;
    PlayerController.isUsingAvPlay = originalIsUsingAvPlay;
    PlayerController.setSubtitleTrack = originalSetSubtitleTrack;
  }
});
