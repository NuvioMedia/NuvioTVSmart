import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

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

async function createTizenHarness({ track, getWindow, parseCues, assResult = null }) {
  const avPlaySelections = [];
  const avPlayRenderModes = [];
  const renderedOverlayCues = [];
  let clearOverlayCalls = 0;
  let destroyAssCalls = 0;
  let unsupportedMarks = 0;
  let playbackSeconds = 30;
  let currentRenderMode = "html";

  const internals = {
    Environment: { isTizen: () => true, isWebOS: () => false },
    PlayerController: {
      isUsingAvPlay: () => true,
      selectedAvPlaySubtitleTrackIndex: 3,
      get avplaySubtitleRenderMode() {
        return currentRenderMode;
      },
      avplayNativeSubtitleRendering: false,
      shouldRenderAvPlaySubtitleCallbacksInHtml: () => currentRenderMode === "html",
      setAvPlaySubtitleTrack(index, options = {}) {
        if (options.renderMode) currentRenderMode = options.renderMode;
        avPlaySelections.push({ index, options });
        return true;
      },
      applyAvPlaySubtitleRenderMode(mode) {
        currentRenderMode = mode;
        avPlayRenderModes.push(mode);
        return true;
      }
    },
    localMediaEmbeddedSubtitleRepository: {
      getWindow(...args) {
        return getWindow(...args);
      }
    },
    WEBOS_EMBEDDED_TEXT_SUBTITLE_MAX_TRANSIENT_FAILURES: 3,
    EMBEDDED_TEXT_SUBTITLE_WINDOW_SECONDS: 120,
    EMBEDDED_TEXT_SUBTITLE_PREFETCH_SECONDS: 20,
    EMBEDDED_TEXT_SUBTITLE_WINDOW_BUCKET_SECONDS: 30,
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
    isTx3gSubtitleTrack: (value) => Boolean(value?.tx3g),
    isTizenTx3gEmbeddedSubtitleTrack: (value) => Boolean(value?.tx3g),
    isTizenSubRipEmbeddedSubtitleTrack: (value) => Boolean(value?.subrip),
    isTizenAssEmbeddedSubtitleTrack: (value) => Boolean(value?.ass),
    isTizenEmbeddedTextSubtitleFallbackTrack: (value) => Boolean(value?.subrip || value?.tx3g),
    isTizenEmbeddedTextExtractorTrack: (value) => Boolean(value?.subrip || value?.ass),
    isAssSubtitleCodec: (value) =>
      Boolean(value?.ass || /^S_TEXT\/(?:ASS|SSA)$/i.test(String(value || ""))),
    getEmbeddedSubtitleSupportState: () => ({ supported: true })
  };

  const context = vm.createContext({
    internals,
    console: { ...console, warn() {}, info() {} },
    setTimeout,
    clearTimeout
  });
  const methods44 = await loadMethods("44", "createPlayerScreenMethods44", context);
  const methods46 = await loadMethods("46", "createPlayerScreenMethods46", context);

  const screen = {
    ...methods44,
    ...methods46,
    webOsEmbeddedTextSubtitleTrack: track,
    webOsEmbeddedTextSubtitleUsingHtml: false,
    webOsEmbeddedTextSubtitleUsingAss: false,
    webOsEmbeddedTextSubtitleLoading: false,
    webOsEmbeddedTextSubtitleLoadToken: 0,
    webOsEmbeddedTextSubtitleWindowFailureCount: 0,
    webOsEmbeddedTextSubtitleLastErrorAt: 0,
    webOsEmbeddedTextSubtitleFallbackUnavailable: false,
    webOsEmbeddedTextSubtitleWindowStart: 0,
    webOsEmbeddedTextSubtitleWindowEnd: 0,
    bitmapSubtitleTrack: null,
    htmlSubtitleCues: [],
    htmlSubtitleSelectedId: null,
    avPlaySubtitleOverlayTimer: null,
    selectedSubtitleTrackIndex: 3,
    selectedEmbeddedSubtitleTrackIndex: 1,
    subtitleSelectionToken: 1,
    subtitleDelayMs: 0,
    getTrackProbeUrl: () => "https://example.test/video.mkv",
    getPlaybackCurrentSeconds: () => playbackSeconds,
    parseSubtitleCues: parseCues || (() => [{ start: 10, end: 15, text: "Window 1 cue" }]),
    parseSubtitleCueText: (text) => String(text || "").trim(),
    getSubtitleAssAlignment: () => null,
    getSubtitleAssAlignmentSettings: () => null,
    renderHtmlSubtitleOverlayCue(cues) {
      renderedOverlayCues.push(cues);
    },
    renderHtmlSubtitleOverlayAtCurrentTime: () => true,
    clearHtmlSubtitleOverlay() {
      clearOverlayCalls += 1;
      this.htmlSubtitleCues = [];
      this.htmlSubtitleSelectedId = null;
    },
    destroyAssSubtitleRenderer() {
      destroyAssCalls += 1;
    },
    scheduleHtmlSubtitleOverlayRender() {},
    applyAssSubtitleBody() {
      return Promise.resolve(assResult || { applied: false, fallbackVtt: "" });
    },
    markEmbeddedTextSubtitleUnsupported() {
      unsupportedMarks += 1;
    }
  };

  return {
    screen,
    setPlaybackSeconds(seconds) {
      playbackSeconds = seconds;
    },
    get currentRenderMode() {
      return currentRenderMode;
    },
    get clearOverlayCalls() {
      return clearOverlayCalls;
    },
    get destroyAssCalls() {
      return destroyAssCalls;
    },
    get unsupportedMarks() {
      return unsupportedMarks;
    },
    avPlaySelections,
    avPlayRenderModes,
    renderedOverlayCues
  };
}

test("Tizen SubRip late transient failure keeps active HTML window and stays in html mode", async () => {
  let call = 0;
  const harness = await createTizenHarness({
    track: { subrip: true, sourceTrackId: 4, sourceTrackOrdinal: 0 },
    getWindow: async () => {
      call += 1;
      if (call === 1) {
        return {
          body: "WEBVTT\n\n00:00:10.000 --> 00:00:15.000\nWindow 1\n",
          windowStartSeconds: 0,
          windowEndSeconds: 120
        };
      }
      if (call === 2) {
        const err = new Error("Transient range abort");
        err.code = "RANGE_ABORTED";
        throw err;
      }
      return {
        body: "WEBVTT\n\n00:02:05.000 --> 00:02:10.000\nWindow 2\n",
        windowStartSeconds: 90,
        windowEndSeconds: 210
      };
    }
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(10), true);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, true);
  assert.equal(harness.currentRenderMode, "html");

  harness.setPlaybackSeconds(105);
  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(105), false);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, true);
  assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, false);
  assert.equal(screen.webOsEmbeddedTextSubtitleWindowFailureCount, 1);
  assert.equal(harness.currentRenderMode, "html");
  assert.equal(harness.avPlayRenderModes.includes("native"), false);

  // Subsequent retry recovers cleanly into window 2.
  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(105), true);
  assert.equal(screen.webOsEmbeddedTextSubtitleWindowFailureCount, 0);
  assert.equal(screen.webOsEmbeddedTextSubtitleWindowEnd, 210);
});

test("Tizen SubRip late exhausted failures hand off cleanly to AVPlay onsubtitlechange callbacks", async () => {
  let call = 0;
  const harness = await createTizenHarness({
    track: { subrip: true, sourceTrackId: 4, sourceTrackOrdinal: 0 },
    getWindow: async () => {
      call += 1;
      if (call === 1) {
        return {
          body: "WEBVTT\n\n00:00:10.000 --> 00:00:15.000\nWindow 1\n",
          windowStartSeconds: 0,
          windowEndSeconds: 120
        };
      }
      const err = new Error("Upstream HTTP 503");
      err.code = "RANGE_HTTP_ERROR";
      throw err;
    }
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(10), true);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, true);

  // Past the active window + recovery grace period (120 + 30s).
  harness.setPlaybackSeconds(160);
  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(160), false);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, true);
  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(160), false);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, true);

  // 3rd failure exhausts bounded retries: release HTML extractor ownership
  // while keeping AVPlay in "html" callback mode so onsubtitlechange renders.
  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(160), false);
  assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, true);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, false);
  assert.equal(harness.currentRenderMode, "html");
  assert.equal(harness.avPlayRenderModes.includes("native"), false);
  assert.ok(harness.clearOverlayCalls >= 1);

  harness.renderedOverlayCues.length = 0;
  screen.renderAvPlaySubtitleChange({ subtitles: "Recovered via AVPlay", duration: 3000 });
  if (screen.avPlaySubtitleOverlayTimer) {
    clearTimeout(screen.avPlaySubtitleOverlayTimer);
    screen.avPlaySubtitleOverlayTimer = null;
  }
  assert.equal(harness.renderedOverlayCues.length, 1);
  assert.equal(harness.renderedOverlayCues[0][0].text, "Recovered via AVPlay");
});

test("Tizen SubRip late RANGE_UNAVAILABLE immediately hands off to AVPlay onsubtitlechange callbacks", async () => {
  let call = 0;
  const harness = await createTizenHarness({
    track: { subrip: true, sourceTrackId: 4, sourceTrackOrdinal: 0 },
    getWindow: async () => {
      call += 1;
      if (call === 1) {
        return {
          body: "WEBVTT\n\n00:00:10.000 --> 00:00:15.000\nWindow 1\n",
          windowStartSeconds: 0,
          windowEndSeconds: 120
        };
      }
      const err = new Error("Range not supported");
      err.code = "RANGE_UNAVAILABLE";
      throw err;
    }
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(10), true);
  harness.setPlaybackSeconds(105);
  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(105), false);

  assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, true);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, false);
  assert.equal(harness.currentRenderMode, "html");
  assert.equal(harness.avPlayRenderModes.includes("native"), false);

  harness.renderedOverlayCues.length = 0;
  screen.renderAvPlaySubtitleChange({ subtitles: "Fallback cue", duration: 2500 });
  if (screen.avPlaySubtitleOverlayTimer) {
    clearTimeout(screen.avPlaySubtitleOverlayTimer);
    screen.avPlaySubtitleOverlayTimer = null;
  }
  assert.equal(harness.renderedOverlayCues.length, 1);
  assert.equal(harness.renderedOverlayCues[0][0].text, "Fallback cue");
});

test("Tizen ASS preserves active renderer on transient late failure and cleans up only after exhaustion", async () => {
  let call = 0;
  const harness = await createTizenHarness({
    track: { ass: true, codec: "S_TEXT/ASS", sourceTrackId: 7, sourceTrackOrdinal: 0 },
    assResult: { applied: true },
    getWindow: async () => {
      call += 1;
      if (call === 1) {
        return {
          body: "WEBVTT\n\n00:00:10.000 --> 00:00:15.000\nLine 1\n",
          assBody: "[Events]\nDialogue: 0,0:00:10.00,0:00:15.00,Default,,0,0,0,,Line 1\n",
          codecId: "S_TEXT/ASS",
          windowStartSeconds: 0,
          windowEndSeconds: 120
        };
      }
      const err = new Error("Transient timeout");
      err.code = "RANGE_TIMEOUT";
      throw err;
    }
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(10), true);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, true);

  harness.setPlaybackSeconds(160);
  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(160), false);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, true);
  assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, false);
  assert.equal(harness.unsupportedMarks, 0);

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(160), false);
  assert.equal(harness.unsupportedMarks, 0);

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(160), false);
  assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, true);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, false);
  assert.equal(harness.unsupportedMarks, 1);
  assert.equal(harness.destroyAssCalls, 1);
});
