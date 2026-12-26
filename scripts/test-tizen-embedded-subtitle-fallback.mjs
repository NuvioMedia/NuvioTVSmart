import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

// A Tizen SubRip track is not drawn by AVPlay natively, and the local
// extractor may be unavailable (the packaged service does not start). AVPlay
// still delivers onsubtitlechange, so the player must keep the HTML callback
// overlay armed instead of switching to native rendering.

async function loadMethods(number, name, context) {
  const files = await readdir(new URL("../js/ui/screens/player/", import.meta.url));
  const file = files.find((entry) => entry.startsWith(`playerScreenMethods-${number}-`));
  const source = await readFile(
    new URL(`../js/ui/screens/player/${file}`, import.meta.url),
    "utf8"
  );
  vm.runInContext(
    source.replace(/^import .*$/gm, "").replace(/^export /gm, "") + `\nthis.loaded = ${name}();`,
    context
  );
  return context.loaded;
}

async function createHarness({
  isTizen = true,
  track,
  getWindow,
  parseCues = () => [],
  assResult = null
}) {
  let windowCalls = 0;
  let unsupportedMarks = 0;
  let playbackSeconds = 30;
  let currentRenderMode = "html";
  let clearOverlayCalls = 0;
  let destroyAssCalls = 0;
  const avPlaySelections = [];
  const avPlayRenderModes = [];
  const assBodies = [];
  const nativeVisibility = [];
  const renderedOverlayCues = [];
  const internals = {
    Environment: {
      isTizen: () => isTizen,
      isWebOS: () => !isTizen,
      extractsEmbeddedSubtitles: () => !isTizen
    },
    PlayerController: {
      isUsingAvPlay: () => true,
      selectedAvPlaySubtitleTrackIndex: 3,
      get avplaySubtitleRenderMode() {
        return currentRenderMode;
      },
      shouldRenderAvPlaySubtitleCallbacksInHtml: () => currentRenderMode === "html",
      setAvPlaySubtitleTrack(index, options) {
        if (options?.renderMode) currentRenderMode = options.renderMode;
        avPlaySelections.push({ index, options });
        return true;
      },
      setWebOsEmbeddedSubtitleNativeVisibility(visible, index) {
        nativeVisibility.push({ visible, index });
        return Promise.resolve(true);
      },
      applyAvPlaySubtitleRenderMode(mode) {
        currentRenderMode = mode;
        avPlayRenderModes.push(mode);
        return true;
      }
    },
    localMediaEmbeddedSubtitleRepository: {
      getWindow(...args) {
        windowCalls += 1;
        return getWindow(...args);
      }
    },
    WEBOS_EMBEDDED_TEXT_SUBTITLE_MAX_TRANSIENT_FAILURES: 3,
    EMBEDDED_TEXT_SUBTITLE_WINDOW_SECONDS: 120,
    EMBEDDED_TEXT_SUBTITLE_PREFETCH_SECONDS: 20,
    EMBEDDED_TEXT_SUBTITLE_WINDOW_BUCKET_SECONDS: 90,
    isTx3gSubtitleTrack: (value) => Boolean(value?.tx3g),
    isTizenTx3gEmbeddedSubtitleTrack: (value) => isTizen && Boolean(value?.tx3g),
    isTizenSubRipEmbeddedSubtitleTrack: (value) => isTizen && Boolean(value?.subrip),
    isTizenAssEmbeddedSubtitleTrack: (value) => isTizen && Boolean(value?.ass),
    isTizenEmbeddedTextSubtitleFallbackTrack: (value) =>
      isTizen && Boolean(value?.subrip || value?.tx3g),
    isTizenEmbeddedTextExtractorTrack: (value) => isTizen && Boolean(value?.subrip || value?.ass),
    isAssSubtitleCodec: (value) =>
      Boolean(value?.ass || /^S_TEXT\/(?:ASS|SSA)$/i.test(String(value || ""))),
    isAssSubtitle: () => false,
    decodeSubtitleResponseBody: async () => "",
    sanitizeSubtitleMojibake: (value) => value,
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
    getEmbeddedSubtitleSupportState: () => ({ supported: true })
  };
  const context = vm.createContext({
    internals,
    console: { ...console, warn() {} },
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
    selectedSubtitleTrackIndex: 3,
    selectedEmbeddedSubtitleTrackIndex: 1,
    subtitleSelectionToken: 1,
    subtitleDelayMs: 0,
    htmlSubtitleCues: [],
    htmlSubtitleSelectedId: null,
    avPlaySubtitleOverlayTimer: null,
    getTrackProbeUrl: () => "https://example.test/video.mkv",
    getPlaybackCurrentSeconds: () => playbackSeconds,
    parseSubtitleCues: parseCues,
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
    scheduleHtmlSubtitleOverlayRender: () => {},
    applyAssSubtitleBody(args) {
      assBodies.push(args.body);
      return Promise.resolve(
        assResult || {
          applied: false,
          fallbackVtt: ""
        }
      );
    },
    destroyAssSubtitleRenderer() {
      destroyAssCalls += 1;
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
    get windowCalls() {
      return windowCalls;
    },
    get unsupportedMarks() {
      return unsupportedMarks;
    },
    get clearOverlayCalls() {
      return clearOverlayCalls;
    },
    get destroyAssCalls() {
      return destroyAssCalls;
    },
    avPlaySelections,
    avPlayRenderModes,
    assBodies,
    nativeVisibility,
    renderedOverlayCues
  };
}

test("Tizen SubRip keeps the AVPlay callback overlay when the extractor is unavailable", async () => {
  const harness = await createHarness({
    track: { subrip: true, sourceTrackId: 4, sourceTrackOrdinal: 1 },
    getWindow: async () => {
      throw new TypeError("Failed to fetch");
    }
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(30), false);
  assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, true);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, false);
  assert.equal(screen.webOsEmbeddedTextSubtitleWindowFailureCount, 1);
  assert.equal(harness.avPlaySelections.length, 1);
  assert.equal(harness.avPlaySelections[0].index, 3);
  assert.equal(harness.avPlaySelections[0].options.renderMode, "html");
  assert.equal(harness.windowCalls, 1);

  // The failed service must not be retried for the whole playback.
  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(60), false);
  assert.equal(harness.windowCalls, 1);
});

test("Tizen TX3G still falls back to native AVPlay and stops after bounded failures", async () => {
  const harness = await createHarness({
    track: { tx3g: true, sourceTrackId: 4, sourceTrackOrdinal: 1 },
    getWindow: async () => {
      throw new TypeError("Failed to fetch");
    }
  });
  const { screen } = harness;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(30), false);
    assert.equal(screen.webOsEmbeddedTextSubtitleWindowFailureCount, attempt);
    assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, attempt === 3);
  }
  assert.doesNotThrow(() => screen.markEmbeddedTextSubtitleUnsupported);
  assert.equal(harness.unsupportedMarks, 3);
  assert.deepEqual(
    Array.from(harness.avPlaySelections, (entry) => entry.options.renderMode),
    ["native", "native", "native"]
  );

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(70), false);
  assert.equal(harness.windowCalls, 3);
});

test("Tizen ASS reads the text-ordinal window and hands the ASS body to the renderer", async () => {
  let requested = null;
  const harness = await createHarness({
    track: { ass: true, codec: "S_TEXT/ASS", sourceTrackId: 7, sourceTrackOrdinal: 2 },
    getWindow: async (options) => {
      requested = options;
      return {
        body: "WEBVTT\n\n00:00:30.000 --> 00:00:32.000\nHello\n",
        assBody:
          "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:30.00,0:00:32.00,Default,,0,0,0,,Hello\n",
        codecId: "S_TEXT/ASS",
        windowStartSeconds: 30,
        windowEndSeconds: 150
      };
    },
    assResult: { applied: true }
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(30), true);
  assert.equal(requested.trackNumber, undefined);
  assert.equal(requested.trackOrdinal, 2);
  assert.equal(requested.includeAssBody, true);
  assert.equal(harness.assBodies.length, 1);
  assert.match(harness.assBodies[0], /^\[Events\]/);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, true);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, false);
  assert.deepEqual(harness.avPlayRenderModes, ["html"]);
});

test("Tizen ASS becomes selectable again when a retry succeeds after a failed first window", async () => {
  const track = { ass: true, codec: "S_TEXT/ASS", sourceTrackId: 4, sourceTrackOrdinal: 0 };
  let failed = false;
  const harness = await createHarness({
    track,
    assResult: { applied: true },
    getWindow: async () => {
      if (!failed) {
        failed = true;
        throw new Error("Upstream HTTP 503");
      }
      return { codecId: "S_TEXT/ASS", assBody: "[Events]", body: "WEBVTT\n\n" };
    }
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(30), false);
  assert.equal(harness.unsupportedMarks, 1);
  track.supported = false;
  track.unsupportedReason = "tizen-ass";
  screen.embeddedTextSubtitleSupportNotice = "Not supported on this TV.";

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(30), true);
  assert.equal(track.supported, true);
  assert.equal(track.unsupportedReason, null);
  assert.equal(screen.embeddedTextSubtitleSupportNotice, "");
});

test("Tizen ASS falls back to the HTML VTT overlay when ass.js cannot draw it", async () => {
  const cues = [{ start: 30, end: 32, text: "Hello" }];
  const harness = await createHarness({
    track: { ass: true, codec: "S_TEXT/ASS", sourceTrackId: 7, sourceTrackOrdinal: 2 },
    getWindow: async () => ({
      body: "WEBVTT\n\n00:00:30.000 --> 00:00:32.000\nHello\n",
      assBody: "[Events]\nDialogue: 0,0:00:30.00,0:00:32.00,Default,,0,0,0,,Hello\n",
      codecId: "S_TEXT/ASS",
      windowStartSeconds: 30,
      windowEndSeconds: 150
    }),
    parseCues: () => cues,
    assResult: { applied: false, fallbackVtt: "WEBVTT\n\n00:00:30.000 --> 00:00:32.000\nHello\n" }
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(30), true);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, false);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, true);
  assert.equal(screen.htmlSubtitleCues, cues);
  assert.equal(screen.htmlSubtitleSelectedId, "tizen-embedded-text-1");
  assert.deepEqual(harness.avPlayRenderModes, ["html"]);
});

test("Tizen SubRip late transient window failure preserves the active HTML window and retries in html mode", async () => {
  let call = 0;
  const harness = await createHarness({
    track: { subrip: true, sourceTrackId: 4, sourceTrackOrdinal: 0 },
    parseCues: () => [{ start: 10, end: 15, text: "Window" }],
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
        const error = new Error("Transient range abort");
        error.code = "RANGE_ABORTED";
        throw error;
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

  harness.setPlaybackSeconds(105);
  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(105), false);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, true);
  assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, false);
  assert.equal(screen.webOsEmbeddedTextSubtitleWindowFailureCount, 1);
  assert.equal(harness.currentRenderMode, "html");
  assert.equal(harness.avPlayRenderModes.includes("native"), false);

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(105), true);
  assert.equal(screen.webOsEmbeddedTextSubtitleWindowFailureCount, 0);
  assert.equal(screen.webOsEmbeddedTextSubtitleWindowEnd, 210);
});

test("Tizen SubRip late exhausted failures hand off to AVPlay onsubtitlechange callbacks", async () => {
  let call = 0;
  const harness = await createHarness({
    track: { subrip: true, sourceTrackId: 4, sourceTrackOrdinal: 0 },
    parseCues: () => [{ start: 10, end: 15, text: "Window 1" }],
    getWindow: async () => {
      call += 1;
      if (call === 1) {
        return {
          body: "WEBVTT\n\n00:00:10.000 --> 00:00:15.000\nWindow 1\n",
          windowStartSeconds: 0,
          windowEndSeconds: 120
        };
      }
      const error = new Error("Upstream HTTP 503");
      error.code = "RANGE_HTTP_ERROR";
      throw error;
    }
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(10), true);

  // Inside the window recovery grace period, bounded retries keep the active overlay.
  harness.setPlaybackSeconds(140);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(140), false);
    assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, true);
    assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, false);
  }

  // Past the grace period, exhausted retries release extractor ownership but stay in html mode.
  harness.setPlaybackSeconds(160);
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
  const harness = await createHarness({
    track: { subrip: true, sourceTrackId: 4, sourceTrackOrdinal: 0 },
    parseCues: () => [{ start: 10, end: 15, text: "Window 1" }],
    getWindow: async () => {
      call += 1;
      if (call === 1) {
        return {
          body: "WEBVTT\n\n00:00:10.000 --> 00:00:15.000\nWindow 1\n",
          windowStartSeconds: 0,
          windowEndSeconds: 120
        };
      }
      const error = new Error("Range not supported");
      error.code = "RANGE_UNAVAILABLE";
      throw error;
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

test("Tizen ASS preserves the active renderer on transient late failures and cleans up after exhaustion", async () => {
  let call = 0;
  const harness = await createHarness({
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
      const error = new Error("Transient timeout");
      error.code = "RANGE_TIMEOUT";
      throw error;
    }
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(10), true);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, true);

  harness.setPlaybackSeconds(160);
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(160), false);
    assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, true);
    assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, false);
    assert.equal(harness.unsupportedMarks, 0);
    assert.equal(harness.destroyAssCalls, 0);
  }

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(160), false);
  assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, true);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, false);
  assert.equal(harness.unsupportedMarks, 1);
  assert.equal(harness.destroyAssCalls, 1);
});

const refuseWindow = (code) => {
  const error = new Error("Embedded ASS subtitle window exceeded its safety limit");
  error.code = code;
  throw error;
};
const assWindow = (startSeconds) => ({
  body: "WEBVTT\n\n",
  assBody: "[Events]",
  codecId: "S_TEXT/ASS",
  windowStartSeconds: startSeconds,
  windowEndSeconds: startSeconds + 120
});

for (const isTizen of [true, false]) {
  for (const code of ["TEXT_ASS_WINDOW_TOO_LARGE", "TEXT_WINDOW_TOO_LARGE"]) {
    test(`a refused ${code} part is skipped once and the next part still loads (${isTizen ? "Tizen" : "webOS"})`, async () => {
      const requests = [];
      const harness = await createHarness({
        isTizen,
        track: { ass: true, codec: "S_TEXT/ASS", sourceTrackId: 7, sourceTrackOrdinal: 0 },
        assResult: { applied: true },
        getWindow: async ({ startSeconds }) => {
          requests.push(startSeconds);
          return startSeconds === 90 ? refuseWindow(code) : assWindow(startSeconds);
        }
      });
      const { screen } = harness;
      const play = async (from, to) => {
        for (let seconds = from; seconds <= to; seconds += 1) {
          harness.setPlaybackSeconds(seconds);
          screen.webOsEmbeddedTextSubtitleLastErrorAt = 0;
          screen.renderWebOsEmbeddedTextSubtitleAtCurrentTime();
          await new Promise((resolve) => setImmediate(resolve));
        }
      };

      await screen.loadWebOsEmbeddedTextSubtitleWindow(10);
      await play(11, 179);
      assert.deepEqual(requests, [0, 90]);
      assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, true);
      assert.equal(harness.destroyAssCalls, 0);

      await play(180, 260);
      assert.deepEqual(requests, [0, 90, 180]);
      assert.equal(harness.assBodies.length, 2);
      assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, false);
      assert.equal(harness.unsupportedMarks, 0);
    });
  }
}

test("Tizen ASS stays selectable when the first part is refused", async () => {
  const harness = await createHarness({
    track: { ass: true, codec: "S_TEXT/ASS", sourceTrackId: 7, sourceTrackOrdinal: 0 },
    assResult: { applied: true },
    getWindow: async ({ startSeconds }) =>
      startSeconds === 90 ? refuseWindow("TEXT_ASS_WINDOW_TOO_LARGE") : assWindow(startSeconds)
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(100), false);
  assert.equal(harness.unsupportedMarks, 0);
  assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, false);
  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(180), true);
});

test("webOS first-window failures keep the existing native visibility fallback", async () => {
  const harness = await createHarness({
    isTizen: false,
    track: { subrip: true, sourceTrackId: 4, sourceTrackOrdinal: 1 },
    getWindow: async () => {
      throw new TypeError("Failed to fetch");
    }
  });
  const { screen } = harness;

  assert.equal(await screen.loadWebOsEmbeddedTextSubtitleWindow(30), false);
  assert.equal(screen.webOsEmbeddedTextSubtitleFallbackUnavailable, false);
  assert.equal(harness.nativeVisibility.length, 1);
  assert.equal(harness.nativeVisibility[0].visible, true);
  assert.equal(harness.nativeVisibility[0].index, 1);
  assert.deepEqual(harness.avPlaySelections, []);
});
