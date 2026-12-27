import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";

const ASS = "[Script Info]\n[Events]\nDialogue: 0,0:00:01.00,0:00:05.00,Default,,0,0,0,,Hello";

async function loadMethods(part, internals, fetchMatroskaFonts) {
  const directory = new URL("../js/ui/screens/player/", import.meta.url);
  const file = (await readdir(directory)).find((name) =>
    name.startsWith(`playerScreenMethods-${part}-`)
  );
  const source = await readFile(new URL(file, directory), "utf8");
  return new Function(
    "internals",
    "syncHtmlSubtitleClearance",
    "fetchMatroskaFonts",
    `${source.replace(/^import .*;\r?\n/gm, "").replace(/^export /gm, "")}; return createPlayerScreenMethods${part}();`
  )(internals, () => {}, fetchMatroskaFonts);
}

/** The player screen with both renderers replaced by recorders. */
async function createScreen({ tizen = true, supported = true, start = () => ({ ok: true }) } = {}) {
  const state = {
    supported,
    start,
    startAssJs: () => ({ ok: true }),
    jassub: [],
    assJs: [],
    fontRequests: [],
    update: () => ({ ok: true })
  };
  const container = {
    hidden: true,
    classList: { add: () => (container.hidden = true), remove: () => (container.hidden = false) },
    setAttribute() {}
  };
  const createRecorder = (list, extra) => (options) => {
    if (state.withoutInit) return { ok: false, error: "ass-renderer-missing-arguments" };
    const renderer = {
      options,
      sourceBody: options.body,
      setDelay: (value) => (renderer.delay = value),
      destroy: () => (renderer.destroyed = true),
      ...extra(options)
    };
    list.push(renderer);
    return renderer;
  };
  const player = {
    video: {},
    isPlaying: true,
    avplayReady: true,
    isUsingAvPlay: () => tizen,
    getCurrentTimeSeconds: () => 12,
    getPlaybackRate: () => 1.5,
    getPlayerViewportSize: () => ({ width: 1920, height: 1080 })
  };
  const internals = {
    Environment: {
      isTizen: () => tizen,
      isWebOS: () => !tizen,
      extractsEmbeddedSubtitles: () => !tizen
    },
    PlayerController: player,
    isJassubSupported: () => state.supported,
    convertAssBodyToVtt: () => "WEBVTT",
    createAssRenderer: createRecorder(state.assJs, () => ({
      init: async () => state.startAssJs()
    })),
    createJassubRenderer: createRecorder(state.jassub, () => ({
      reusable: false,
      async init() {
        const result = await state.start(this);
        this.reusable = result.ok;
        return result;
      },
      async setBody(script) {
        this.sourceBody = script.body;
        this.script = script;
        return state.update(script);
      }
    }))
  };
  const methods = await loadMethods(43, internals, async (...request) => {
    state.fontRequests.push(request);
    return ["font"];
  });
  const screen = {
    ...methods,
    uiRefs: { assSubtitles: container },
    subtitleSelectionToken: 1,
    subtitleDelayMs: 250,
    subtitleStyleSettings: { stripSdh: true },
    assSubtitleRenderer: null,
    assJsSelectionToken: null,
    getTrackProbeUrl: () => "https://example.com/video.mkv",
    getCurrentStreamRequestHeaders: () => ({ Referer: "https://example.org/" }),
    isCurrentSourceAdaptiveManifest: () => Boolean(state.adaptive)
  };
  const apply = (body = ASS, options = {}) =>
    screen.applyAssSubtitleBody({
      body,
      selectionToken: screen.subtitleSelectionToken,
      ...options
    });
  return { state, screen, apply, container, player };
}

const { warn } = console;
test.before(() => (console.warn = () => {}));
test.after(() => (console.warn = warn));

test("Samsung TVs draw with JASSUB and keep one worker for the next scripts", async () => {
  const { state, screen, apply, container, player } = await createScreen();
  assert.deepEqual(await apply(), { applied: true });
  const [renderer] = state.jassub;
  assert.equal(renderer.options.getCurrentTime(), 12);
  assert.equal(renderer.options.getPlaybackRate(), 1.5);
  assert.equal(renderer.options.isPaused(), false);
  player.isPlaying = false;
  assert.equal(renderer.options.isPaused(), true);
  assert.equal(container.hidden, false);
  assert.equal(renderer.options.stripSdh, true);
  assert.equal(renderer.options.allowEmpty, false);
  assert.equal(renderer.delay, 250);

  screen.webOsEmbeddedTextSubtitleTrack = {};
  screen.subtitleDelayMs = 500;
  assert.deepEqual(await apply("next part"), { applied: true });
  assert.equal(renderer.delay, 500);
  assert.equal(state.jassub.length, 1);
  assert.equal(renderer.script.body, "next part");
  assert.equal(renderer.script.allowEmpty, true);
  assert.equal(renderer.destroyed, undefined);
  assert.equal(state.assJs.length, 0);
});

test("JASSUB gets the fonts of the file that plays, but not of a manifest", async () => {
  const { state, apply } = await createScreen();
  await apply();
  const { readAttachedFonts } = state.jassub[0].options;
  const { signal } = new AbortController();
  assert.deepEqual(await readAttachedFonts(signal), ["font"]);
  assert.deepEqual(state.fontRequests, [
    ["https://example.com/video.mkv", { Referer: "https://example.org/" }, signal]
  ]);
  state.adaptive = true;
  assert.deepEqual(await readAttachedFonts(signal), []);
  assert.equal(state.fontRequests.length, 1);
});

test("LG TVs and Samsung TVs without the needed features stay on ass.js", async () => {
  for (const options of [{ tizen: false }, { supported: false }]) {
    const { state, apply } = await createScreen(options);
    assert.deepEqual(await apply(), { applied: true });
    assert.equal(state.jassub.length, 0);
    assert.equal(state.assJs.length, 1);
  }
});

test("a script that JASSUB refuses uses ass.js until another one is selected", async () => {
  const { state, screen, apply } = await createScreen({ start: () => ({ ok: false }) });
  assert.deepEqual(await apply(), { applied: true });
  assert.equal(state.jassub[0].destroyed, true);
  assert.equal(screen.assSubtitleRenderer, state.assJs[0]);
  await apply("next part");
  assert.equal(state.jassub.length, 1);
  assert.equal(state.assJs.length, 2);

  state.start = () => ({ ok: true });
  screen.subtitleSelectionToken = 2;
  await apply();
  assert.equal(screen.assSubtitleRenderer, state.jassub[1]);
});

test("a later part that JASSUB cannot draw goes to ass.js", async () => {
  const { state, screen, apply } = await createScreen();
  await apply();
  state.update = () => ({ ok: false });
  assert.deepEqual(await apply("letters without a font"), { applied: true });
  assert.equal(state.jassub[0].destroyed, true);
  assert.equal(screen.assSubtitleRenderer.options.body, "letters without a font");
});

test("a script gets its own worker when the one before it was refused", async () => {
  const { state, screen, apply } = await createScreen();
  await apply();
  screen.subtitleSelectionToken = 2;
  state.update = () => {
    state.jassub[0].reusable = false;
    return { ok: false, error: "ass-renderer-stale", superseded: false };
  };
  assert.deepEqual(await apply("latin letters"), { applied: true });
  assert.equal(state.jassub.length, 2);
  assert.equal(screen.assSubtitleRenderer.options.body, "latin letters");
  assert.equal(state.assJs.length, 0);
});

test("a request that is out of date changes nothing", async () => {
  const { state, screen, apply } = await createScreen();
  await apply();
  let current = true;
  state.update = () => {
    current = false;
    return { ok: true };
  };
  assert.deepEqual(await apply("old", { isCurrent: () => current }), {
    applied: false,
    stale: true
  });
  assert.equal(screen.assSubtitleRenderer, state.jassub[0]);
  assert.equal(state.assJs.length, 0);
});

test("a request that a later one for the same selection replaced counts as done", async () => {
  const { state, screen, apply } = await createScreen();
  await apply();
  state.update = () => ({ ok: false, superseded: true });
  assert.deepEqual(await apply("old setting"), { applied: true });
  assert.equal(screen.assSubtitleRenderer, state.jassub[0]);
  assert.equal(screen.assJsSelectionToken, null);
  assert.equal(state.assJs.length, 0);
});

test("an embedded track owns JASSUB from the start on", async () => {
  let finish;
  const { screen, apply } = await createScreen({
    start: () => new Promise((resolve) => (finish = resolve))
  });
  screen.webOsEmbeddedTextSubtitleTrack = {};
  const starting = apply();
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, true);
  finish({ ok: true });
  await starting;

  const external = await createScreen();
  await external.apply();
  assert.equal(external.screen.webOsEmbeddedTextSubtitleUsingAss, undefined);
});

test("without its container the script goes to the plain text renderer", async () => {
  const { state, screen, apply } = await createScreen();
  screen.getAssSubtitleContainer = () => null;
  state.withoutInit = true;
  assert.deepEqual(await apply(), { applied: false, fallbackVtt: "WEBVTT" });
  assert.equal(screen.assSubtitleRenderer, null);
});

test("a worker that stops during playback hands the script over to ass.js", async () => {
  const { state, screen, apply } = await createScreen();
  screen.showAssFallbackCues = (result) => assert.equal(result.applied, true);
  await apply();
  state.supported = false;
  state.jassub[0].options.onFailure(new Error("stopped"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(screen.assSubtitleRenderer, state.assJs[0]);
  assert.equal(state.assJs[0].options.body, ASS);

  // The old worker has nothing to say any more.
  state.jassub[0].options.onFailure(new Error("stopped"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.assJs.length, 1);
});

test("plain text is shown when ass.js fails after JASSUB too", async () => {
  const { state, screen, apply } = await createScreen();
  const shown = [];
  screen.showAssFallbackCues = (...options) => shown.push(options);
  await apply();
  state.supported = false;
  state.startAssJs = () => ({ ok: false });
  state.jassub[0].options.onFailure(new Error("stopped"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(shown, [[{ applied: false, fallbackVtt: "WEBVTT" }, 1]]);
});

test("plain text never replaces another selection or subtitles that work", async () => {
  const { showAssFallbackCues } = await loadMethods(24, {});
  const show = (state, result = { applied: false, fallbackVtt: "WEBVTT" }) => {
    const screen = {
      subtitleSelectionToken: 1,
      assSubtitleRenderer: null,
      webOsEmbeddedTextSubtitleTrack: {},
      webOsEmbeddedTextSubtitleUsingAss: true,
      clearHtmlSubtitleOverlay() {},
      parseSubtitleCues: (text) => [text],
      renderHtmlSubtitleOverlayAtCurrentTime() {},
      scheduleHtmlSubtitleOverlayRender: () => (screen.scheduled = true),
      ...state
    };
    showAssFallbackCues.call(screen, result, 1);
    return screen;
  };
  const shown = show({});
  assert.deepEqual(shown.htmlSubtitleCues, ["WEBVTT"]);
  assert.equal(shown.webOsEmbeddedTextSubtitleUsingAss, false);
  assert.equal(shown.webOsEmbeddedTextSubtitleUsingHtml, true);
  assert.equal(shown.scheduled, true);
  assert.equal(show({ subtitleSelectionToken: 2 }).htmlSubtitleCues, undefined);
  assert.equal(show({ assSubtitleRenderer: {} }).htmlSubtitleCues, undefined);
  assert.equal(show({}, { applied: false, stale: true, fallbackVtt: "x" }).scheduled, undefined);
});

test("a seek keeps JASSUB but still removes the old ass.js part", async () => {
  const { state, screen, apply } = await createScreen();
  screen.webOsEmbeddedTextSubtitleTrack = {};
  await apply();
  screen.webOsEmbeddedTextSubtitleUsingAss = true;
  screen.prepareWebOsEmbeddedTextSubtitleForSeek(500);
  assert.equal(screen.assSubtitleRenderer, state.jassub[0]);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, true);

  screen.assSubtitleRenderer = { destroy() {} };
  screen.prepareWebOsEmbeddedTextSubtitleForSeek(500);
  assert.equal(screen.assSubtitleRenderer, null);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingAss, false);
});

test("AVPlay is not asked for the picture before it is ready and during a seek", async () => {
  const { screen, player } = await createScreen();
  screen.getAspectModeDefinition = () => ({ id: "ORIGINAL" });
  screen.calculateAspectRect = () => assert.fail("asks AVPlay");
  player.avplaySeekInFlight = true;
  assert.equal(screen.getAssPicture(), null);
  Object.assign(player, { avplaySeekInFlight: false, avplayReady: false });
  assert.equal(screen.getAssPicture(), null);
  screen.calculateAspectRect = () => ({});
  player.avplayPreparedHandled = true;
  assert.equal(screen.getAssPicture().width, 1920);

  // Another engine plays, and the size of its video is not known yet.
  player.isUsingAvPlay = () => false;
  screen.calculateAspectRect = () => assert.fail("asks AVPlay");
  assert.deepEqual(screen.getAssPicture(), { left: 0, top: 0, width: 1920, height: 1080 });
});

test("the canvas covers the picture without its black bars", async () => {
  const { screen, player } = await createScreen();
  const wide = { x: 0, y: 138.6, width: 1920, height: 802.8, scaleX: 1, scaleY: 1 };
  screen.getAspectModeDefinition = () => ({ id: "ORIGINAL" });
  screen.calculateAspectRect = () => ({ ...wide, displayMethod: "PLAYER_DISPLAY_MODE_LETTER_BOX" });
  assert.deepEqual(screen.getAssPicture(), { left: 0, top: 139, width: 1920, height: 803 });
  screen.calculateAspectRect = () => ({
    ...wide,
    displayMethod: "PLAYER_DISPLAY_MODE_FULL_SCREEN"
  });
  assert.deepEqual(screen.getAssPicture(), { left: 0, top: 0, width: 1920, height: 1080 });

  // The <video> element is scaled instead.
  Object.assign(player, { isUsingAvPlay: () => false, video: { videoWidth: 1920 } });
  screen.calculateAspectRect = () => wide;
  assert.deepEqual(screen.getAssPicture(), { left: 0, top: 139, width: 1920, height: 803 });
  screen.calculateAspectRect = () => ({ ...wide, scaleX: 1.2, scaleY: 1.2 });
  assert.deepEqual(screen.getAssPicture(), { left: 0, top: 0, width: 1920, height: 1080 });
});
