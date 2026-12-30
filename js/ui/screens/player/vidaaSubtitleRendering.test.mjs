import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

const { isAssSubtitle, convertAssBodyToVtt } = await import("../../../core/player/assSubtitle.js");
const [m26Source, m55Source, m57Source] = await Promise.all([
  readFile(
    new URL("./playerScreenMethods-26-copy-subtitle-cue-presentation.js", import.meta.url),
    "utf8"
  ),
  readFile(
    new URL("./playerScreenMethods-55-apply-fallback-addon-subtitle.js", import.meta.url),
    "utf8"
  ),
  readFile(
    new URL("./playerScreenMethods-57-render-subtitle-delay-overlay.js", import.meta.url),
    "utf8"
  )
]);

test("VIDAA drops the empty native subtitle shells when extracted tracks exist", async () => {
  const m41Source = await readFile(
    new URL("./playerScreenMethods-41-build-subtitle-track-signature.js", import.meta.url),
    "utf8"
  );
  const context = vm.createContext({
    internals: {
      Environment: { isVidaa: () => true, isWebOS: () => false, isTizen: () => false }
    }
  });
  context.globalThis = context;
  vm.runInContext(
    `${stripModule(m41Source)}\nglobalThis.api = createPlayerScreenMethods41();`,
    context
  );
  const nativeTracks = [
    { language: "eng", label: "" },
    { language: "fre", label: "" },
    { language: "fre", label: "" }
  ];
  const embeddedTracks = [{ language: "fre", label: "Français", sourceTrackId: 10 }];
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(context.api.dedupeBuiltInSubtitleTracks(nativeTracks, embeddedTracks))
    ),
    []
  );
});

test("VIDAA subtitle menu shows the options of the focused language, not the selected one", async () => {
  const [m49Source, m59Source] = await Promise.all([
    readFile(
      new URL("./playerScreenMethods-49-collect-subtitle-option-items.js", import.meta.url),
      "utf8"
    ),
    readFile(
      new URL("./playerScreenMethods-59-handle-subtitle-dialog-key.js", import.meta.url),
      "utf8"
    )
  ]);
  const optionsByLanguage = new Map([
    ["en", [{ id: "en-srt", languageKey: "en", selected: true }]],
    [
      "fr",
      [
        { id: "fr-srt", languageKey: "fr", selected: false },
        { id: "fr-pgs", languageKey: "fr", selected: false }
      ]
    ]
  ]);
  const context = vm.createContext({
    internals: {
      I18n: {},
      SUBTITLE_LANGUAGE_OFF_KEY: "off",
      SUBTITLE_LANGUAGE_UNKNOWN_KEY: "und",
      t: (_key, _params, fallback) => fallback,
      cleanDisplayText: (value) => String(value || ""),
      stableSubtitleTextKey: (value) => String(value || ""),
      pushUniqueText: () => {},
      getSubtitleFormatBadge: () => "",
      getAddonSubtitleFormatBadge: () => "",
      getTx3gSubtitleSupportMessage: () => "",
      getBitmapSubtitleSupportMessage: () => "",
      isBitmapSubtitleSupportReason: () => false,
      isForcedSubtitleTrack: () => false,
      isForcedAddonSubtitle: () => false,
      getSubtitleEntryLanguageSource: () => "",
      getTrackLanguageValue: () => "",
      clamp: (value, min, max) => Math.min(Math.max(value, min), max),
      normalizeSubtitleLanguageKey: (value) => value,
      subtitleLanguageLabel: (value) => value,
      isSelectKeyCode: () => false,
      getAudioTrackSupportState: () => ({}),
      formatAudioTrackDisplay: () => ({})
    }
  });
  context.globalThis = context;
  vm.runInContext(
    `${stripModule(m49Source)}\n${stripModule(m59Source)}\nglobalThis.api49 = createPlayerScreenMethods49(); globalThis.api59 = createPlayerScreenMethods59();`,
    context
  );
  const screen = {
    ...context.api49,
    ...context.api59,
    subtitleFocusedRail: "language",
    subtitleFocusedLanguageKey: "fr",
    subtitleLanguageRailIndex: 1,
    subtitleOptionRailIndex: 0,
    subtitleOptionFocusMemory: new Map(),
    getSelectedSubtitleLanguageKey: () => "en",
    getSubtitleLanguageRailItems: () => [
      { key: "en", label: "English" },
      { key: "fr", label: "Français" }
    ],
    getSubtitleOptionsForLanguage(languageKey) {
      return optionsByLanguage.get(languageKey) || [];
    },
    getSubtitleStyleControls: () => [],
    syncSubtitleDialogFocusDom: () => true,
    renderSubtitleDialog() {}
  };
  assert.equal(screen.getSubtitleDisplayLanguageKey(), "fr");
  assert.equal(screen.handleSubtitleDialogKey({ keyCode: 39 }), true);
  assert.equal(screen.subtitleFocusedRail, "options");
  assert.equal(screen.subtitleOptionRailIndex, 0);
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(screen.getSubtitleOptionsForLanguage(screen.getSubtitleDisplayLanguageKey()))
    ),
    [
      { id: "fr-srt", languageKey: "fr", selected: false },
      { id: "fr-pgs", languageKey: "fr", selected: false }
    ]
  );
});

test("VIDAA subtitle style refresh renders the HTML overlay without cycling TV tracks", () => {
  let overlayRenders = 0;
  let trackWrites = 0;
  const track = {
    get mode() {
      return "disabled";
    },
    set mode(_value) {
      trackWrites++;
    }
  };
  const context = vm.createContext({
    internals: {
      Environment: { isVidaa: () => true, isWebOS: () => false, isTizen: () => false },
      PlayerController: {},
      normalizeSubtitleVerticalOffset: (value) => value,
      isTizenEmbeddedTextSubtitleFallbackTrack: () => false,
      isTizenEmbeddedTextExtractorTrack: () => false
    },
    setTimeout,
    clearTimeout
  });
  context.globalThis = context;
  vm.runInContext(
    `${stripModule(m26Source)}\nglobalThis.api = createPlayerScreenMethods26();`,
    context
  );
  const screen = {
    ...context.api,
    renderHtmlSubtitleOverlayAtCurrentTime() {
      overlayRenders++;
    },
    getSubtitleCueTrackList: () => [track],
    isTizenEmbeddedTextSubtitleActive: () => false
  };
  screen.refreshSubtitleTrackRendering();
  assert.equal(overlayRenders, 1);
  assert.equal(trackWrites, 0);
});

test("VIDAA add-on subtitles switch the TV native subtitle renderer off first", async () => {
  const order = [];
  const context = vm.createContext({
    internals: {
      PlayerController: {
        video: {},
        isUsingAvPlay: () => false,
        setNativeTextTrack(index) {
          order.push(`native:${index}`);
          return true;
        }
      },
      Environment: { isVidaa: () => true, isTizen: () => false, isWebOS: () => false },
      isAssSubtitle: () => false,
      SUBTITLE_LANGUAGE_OFF_KEY: "off",
      SUBTITLE_VIRTUAL_ROW_GAP: 0,
      subtitleLabel: (index) => `Subtitle ${index}`,
      normalizeTrackLanguageCode: (value) => value,
      escapeHtml: (value) => String(value),
      escapeAttribute: (value) => String(value),
      createSubtitleOptionVirtualState: () => ({}),
      t: (_key, _params, fallback) => fallback
    }
  });
  context.globalThis = context;
  vm.runInContext(
    `${stripModule(m55Source)}\nglobalThis.api = createPlayerScreenMethods55();`,
    context
  );
  const screen = {
    ...context.api,
    subtitleSelectionToken: 1,
    subtitles: [{ id: "sub-1", url: "https://subs.example.test/a.srt", lang: "eng" }],
    async applyTvHtmlAddonSubtitle() {
      order.push("overlay");
      return true;
    },
    maybeRunAutomaticSubtitleSync() {}
  };
  await screen.applyFallbackAddonSubtitle(0, 1);
  assert.deepEqual(order, ["native:-1", "overlay"]);
});

test("manual ASS subtitle sync converts ASS lines to VTT before parsing cues", async () => {
  const context = vm.createContext({
    internals: {
      Environment: { isTizen: () => false },
      SUBTITLE_DELAY_MAX_MS: 60000,
      SUBTITLE_DELAY_MIN_MS: -60000,
      SUBTITLE_DELAY_STEP_MS: 500,
      isSelectKeyCode: () => false,
      t: (_key, _params, fallback) => fallback,
      clamp: (value) => value,
      escapeHtml: (value) => String(value),
      formatSubtitleDelay: (value) => String(value)
    },
    isAssSubtitle,
    convertAssBodyToVtt,
    setTimeout,
    clearTimeout
  });
  context.globalThis = context;
  vm.runInContext(
    `${stripModule(m57Source)}\nglobalThis.api = createPlayerScreenMethods57();`,
    context
  );
  const assBody = `[Script Info]
ScriptType: v4.00+

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Hello ASS`;
  let parsedBody = "";
  const screen = {
    ...context.api,
    subtitleAutoSyncLoadToken: 0,
    subtitleAutoSyncCues: [],
    subtitleAutoSyncLoading: false,
    subtitleAutoSyncError: "",
    subtitleAutoSyncLoadedTrackKey: "",
    subtitleTimingDialogVisible: false,
    getSelectedAddonSubtitle: () => ({ url: "https://subs.example.test/a.ass", lang: "eng" }),
    getSubtitleAutoSyncTrackKey: () => "a.ass",
    renderSubtitleTimingDialog() {},
    fetchSubtitleRawBody: async () => ({ body: assBody, contentType: "text/plain" }),
    parseSubtitleCues(body) {
      parsedBody = body;
      return [{ start: 1, end: 3, text: "Hello ASS" }];
    }
  };
  await screen.loadSubtitleAutoSyncCues({ force: true });
  assert.match(parsedBody, /^WEBVTT/);
  assert.match(parsedBody, /Hello ASS/);
  assert.deepEqual(JSON.parse(JSON.stringify(screen.subtitleAutoSyncCues)), [
    { startTimeMs: 1000, endTimeMs: 3000, text: "Hello ASS" }
  ]);
});
