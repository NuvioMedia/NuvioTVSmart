import assert from "node:assert/strict";
import test from "node:test";

import { createPlayerScreenMethods28 } from "./playerScreenMethods-28-unbind-video-events.js";
import { createPlayerScreenMethods53 } from "./playerScreenMethods-53-render-subtitle-style-control-in-place.js";

test("VOD series/movie playback keeps the subtitle dock button visible when tracks are initially empty", () => {
  const methods = createPlayerScreenMethods28();
  const vodCtx = {
    ...methods,
    paused: false,
    nextEpisodeLaunching: false,
    params: { itemId: "tt0773262", itemType: "series" },
    subtitleLoading: false,
    playerChapters: [],
    isLivePlayback: () => false,
    getPlaybackControlPaused: () => false,
    getPlayerUiState: () => ({}),
    resolveNextEpisodeInfo: () => null,
    hasSubtitleTracksAvailable: () => false,
    hasAudioTracksAvailable: () => true,
    hasActiveStreamSources: () => true,
    isSubtitleAutoSyncSupported: () => false,
    canToggleSkipIntro: () => false,
    isWatchPartyControlVisible: () => false,
    hasMoreActionsMenuItems: () => false
  };

  const vodActions = vodCtx.getControlDefinitions().map((entry) => entry.action);
  assert.equal(vodActions.includes("subtitleDialog"), true);

  const liveCtx = {
    ...vodCtx,
    params: { itemId: "live:channel-1", itemType: "tv" },
    isLivePlayback: () => true
  };
  const liveActions = liveCtx.getControlDefinitions().map((entry) => entry.action);
  assert.equal(liveActions.includes("subtitleDialog"), false);
});

test("opening the subtitle dialog on VOD with empty addon subtitles triggers loadSubtitles()", () => {
  const methods = createPlayerScreenMethods53();
  let loadCalls = 0;

  const ctx = {
    ...methods,
    params: { itemId: "tt0773262", itemType: "series" },
    subtitles: [],
    subtitleLoading: false,
    isLivePlayback: () => false,
    loadSubtitles: async () => {
      loadCalls += 1;
    },
    cancelSeekPreview: () => {},
    dismissSubtitleTimingDialog: () => {},
    hideSubtitleDelayOverlay: () => {},
    syncTrackState: () => {},
    beginSubtitleDialogSession: () => {},
    getSubtitleLanguageRailItems: () => [{ key: "off", label: "Off" }],
    getSelectedSubtitleLanguageKey: () => "off",
    syncSubtitleOptionIndexForFocusedLanguage: () => {},
    setControlsVisible: () => {},
    renderSubtitleDialog: () => {},
    renderAudioDialog: () => {},
    renderSpeedDialog: () => {},
    renderSourcesPanel: () => {},
    updateModalBackdrop: () => {}
  };

  ctx.openSubtitleDialog();
  assert.equal(loadCalls, 1);
});
