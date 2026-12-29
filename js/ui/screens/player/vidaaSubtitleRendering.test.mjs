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
