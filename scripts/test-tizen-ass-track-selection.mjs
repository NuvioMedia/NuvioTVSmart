import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

// Tizen AVPlay reports no TEXT track for embedded ASS/SSA. The Matroska header
// still carries them, so the extractor list must become selectable instead of
// leaving the built-in subtitle panel empty.

async function loadMethods(number, name, context) {
  const files = await readdir(new URL("../js/ui/screens/player/", import.meta.url));
  const file = files.find((entry) => entry.startsWith(`playerScreenMethods-${number}-`));
  const source = await readFile(
    new URL(`../js/ui/screens/player/${file}`, import.meta.url),
    "utf8"
  );
  vm.runInContext(
    source
      .replace(/^import[\s\S]*?from\s+["'][^"']+["'];?[ \t]*$/gm, "")
      .replace(/^export /gm, "") + `\nthis.loaded = ${name}();`,
    context
  );
  return context.loaded;
}

function createInternals(overrides = {}) {
  return {
    PlayerController: {
      avplayTrackSyncAt: 1,
      getAvPlaySubtitleTracks: () => [],
      getSelectedAvPlaySubtitleTrackIndex: () => -1,
      getDashTextTracks: () => [],
      getSelectedDashTextTrackIndex: () => -1,
      getHlsSubtitleTracks: () => [],
      getSelectedHlsSubtitleTrackIndex: () => -1,
      isUsingAvPlay: () => true,
      setAvPlaySubtitleTrack(index, options) {
        this.avplaySelections = this.avplaySelections || [];
        this.avplaySelections.push({ index, options });
        return true;
      },
      selectedWebOsEmbeddedSubtitleTrackIndex: -1
    },
    Environment: {
      isTizen: () => true,
      isWebOS: () => false,
      extractsEmbeddedSubtitles: () => false
    },
    t: (key, values, fallback) => fallback,
    getEmbeddedSubtitleSupportState: () => ({ supported: true, unsupportedReason: null }),
    isTizenEmbeddedTextExtractorTrack: (track) => /ASS|SSA/i.test(String(track?.codec || "")),
    isTizenEmbeddedTextSubtitleFallbackTrack: () => false,
    isForcedSubtitleTrack: () => false,
    isForcedAddonSubtitle: () => false,
    formatSubtitleTrackDisplay: (track, index) => ({
      label: track?.label || `Track ${index + 1}`,
      language: track?.language || "",
      secondary: "",
      languageKey: "",
      languageLabel: ""
    }),
    ...overrides
  };
}

const assTrack = {
  embeddedTrackIndex: 0,
  sourceTrackId: 4,
  sourceTrackOrdinal: 0,
  nativeTrackIndex: 0,
  codec: "S_TEXT/ASS",
  language: "it",
  label: "Italian"
};

test("Tizen exposes extractor tracks only when AVPlay reported no text tracks", async () => {
  const internals = createInternals();
  const context = vm.createContext({ internals });
  const methods = await loadMethods("11", "createPlayerScreenMethods11", context);
  const screen = {
    ...methods,
    embeddedSubtitleTracks: [assTrack],
    getTextTracks: () => [],
    canDiscoverEmbeddedSubtitleTracks: () => true
  };

  assert.equal(screen.shouldUseEmbeddedSubtitleTracks(), true);
  internals.PlayerController.avplayTrackSyncAt = 0;
  assert.equal(screen.shouldUseEmbeddedSubtitleTracks(), false);
  internals.PlayerController.avplayTrackSyncAt = 1;
  internals.PlayerController.getAvPlaySubtitleTracks = () => [
    { avplayTrackIndex: 1, language: "eng" }
  ];
  assert.equal(screen.shouldUseEmbeddedSubtitleTracks(), false);
});

test("Tizen built-in entries list ASS tracks and keep other text codecs out", async () => {
  const context = vm.createContext({ internals: createInternals() });
  const methods = await loadMethods("48", "createPlayerScreenMethods48", context);
  const screen = {
    ...methods,
    subtitleDialogTab: "builtIn",
    embeddedSubtitleTracks: [
      assTrack,
      { ...assTrack, embeddedTrackIndex: 1, codec: "S_TEXT/WEBVTT" }
    ],
    manifestSubtitleTracks: [],
    selectedEmbeddedSubtitleTrackIndex: -1,
    getTextTracks: () => [],
    resolveBuiltInSubtitleBoundary: () => 0,
    shouldUseEmbeddedSubtitleTracks: () => true,
    dedupeBuiltInSubtitleTracks: (tracks) => tracks,
    isSubtitleOffEntrySelected: () => true,
    isCurrentSourceAdaptiveManifest: () => false
  };

  const entries = screen.getSubtitleEntries("builtIn");
  assert.equal(entries.length, 2);
  assert.equal(entries[1].id, "subtitle-embedded-0");
  assert.equal(entries[1].label, "Italian");
  assert.equal(entries[1].disabled, false);
});

test("Tizen ASS selection disables AVPlay and starts the extractor overlay", async () => {
  const internals = createInternals();
  const context = vm.createContext({ internals });
  const methods = await loadMethods("53", "createPlayerScreenMethods53", context);
  const loaded = [];
  const screen = {
    ...methods,
    externalTrackNodes: [],
    selectedSubtitleTrackIndex: -1,
    selectedEmbeddedSubtitleTrackIndex: -1,
    selectedAddonSubtitleId: null,
    selectedManifestSubtitleTrackId: null,
    subtitleDelayMs: 0,
    getActiveSubtitleSelectionKey: () => "off",
    getPlaybackCurrentSeconds: () => 42,
    clearEmbeddedSubtitleCueRefreshTimers() {},
    clearWebOsEmbeddedTextSubtitleOverlay() {},
    clearHtmlSubtitleOverlay() {},
    clearBitmapSubtitleOverlay() {},
    resetSubtitleDelayAfterSelectionChange() {},
    invalidateTrackDialogCaches() {},
    scheduleEmbeddedSubtitleCueRefresh() {},
    refreshSubtitleCueStyles() {
      return false;
    },
    renderControlButtons() {},
    renderSubtitleDialog() {},
    loadWebOsEmbeddedTextSubtitleWindow(timeSeconds) {
      loaded.push(timeSeconds);
      return Promise.resolve(true);
    }
  };

  assert.equal(screen.applyNativeEmbeddedSubtitleTrack(assTrack, 0), true);
  assert.deepEqual(internals.PlayerController.avplaySelections, [
    { index: -1, options: undefined }
  ]);
  assert.equal(screen.selectedEmbeddedSubtitleTrackIndex, 0);
  assert.equal(screen.selectedSubtitleTrackIndex, -1);
  assert.equal(internals.PlayerController.selectedWebOsEmbeddedSubtitleTrackIndex, 0);
  assert.equal(screen.webOsEmbeddedTextSubtitleTrack, assTrack);
  assert.deepEqual(loaded, [42]);
});
