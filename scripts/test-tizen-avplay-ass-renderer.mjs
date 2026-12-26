import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import { createAssRenderer } from "../js/core/player/assRenderer.js";

const VALID_ASS = [
  "[Script Info]",
  "Title: Test",
  "[Events]",
  "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  "Dialogue: 0,0:02:00.00,0:02:05.00,Default,,0,0,0,,Hello AVPlay"
].join("\n");

function createFakeVideoElement() {
  const dispatched = [];
  const listeners = new Map();
  const proto = {
    get currentTime() {
      return 0;
    },
    get paused() {
      return true;
    },
    requestVideoFrameCallback() {
      return 1;
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      listeners.get(type)?.delete(handler);
    },
    dispatchEvent(event) {
      const type = event?.type || "";
      dispatched.push(type);
      for (const handler of listeners.get(type) || []) {
        handler(event);
      }
      return true;
    }
  };
  const video = Object.create(proto);
  return { video, dispatched };
}

function createFakeContainer() {
  return {
    textContent: "",
    childNodes: [],
    classList: {
      hidden: true,
      add(name) {
        if (name === "hidden") this.hidden = true;
      },
      remove(name) {
        if (name === "hidden") this.hidden = false;
      }
    },
    attrs: {},
    setAttribute(name, value) {
      this.attrs[name] = value;
    },
    replaceChildren() {
      this.childNodes = [];
      this.textContent = "";
    }
  };
}

async function loadMethods43(internals) {
  const files = await readdir(new URL("../js/ui/screens/player/", import.meta.url));
  const file = files.find((entry) => entry.startsWith("playerScreenMethods-43-"));
  const source = await readFile(
    new URL(`../js/ui/screens/player/${file}`, import.meta.url),
    "utf8"
  );
  const context = vm.createContext({
    internals,
    syncHtmlSubtitleClearance() {},
    document: { getElementById: () => null },
    console
  });
  vm.runInContext(
    source
      .replace(/^import[\s\S]*?from\s+["'][^"']+["'];?[ \t]*$/gm, "")
      .replace(/^export /gm, "") + "\nthis.loaded = createPlayerScreenMethods43();",
    context
  );
  return context.loaded;
}

test("applyAssSubtitleBody under Tizen AVPlay bridges AVPlay clock and pause state, forces rAF, and restores video on destroy", async () => {
  const prevASS = globalThis.ASS;
  const prevResizeObserver = globalThis.ResizeObserver;
  const captured = [];

  globalThis.ResizeObserver = class FakeResizeObserver {
    observe() {}
    disconnect() {}
  };
  globalThis.ASS = class FakeASS {
    constructor(body, video, opts) {
      this.video = video;
      this.opts = opts;
      this.destroyed = false;
      captured.push({
        body,
        video,
        rvfcDuringCtor: video.requestVideoFrameCallback,
        initialTime: video.currentTime,
        initialPaused: video.paused
      });
    }
    destroy() {
      this.destroyed = true;
    }
  };

  try {
    const { video, dispatched } = createFakeVideoElement();
    const container = createFakeContainer();
    let avplaySeconds = 125.5;
    let avplayPlaying = true;
    let avplayActive = true;

    const internals = {
      Environment: {
        isTizen: () => true,
        isWebOS: () => false,
        extractsEmbeddedSubtitles: () => false
      },
      PlayerController: {
        video,
        isUsingAvPlay: () => avplayActive,
        get isPlaying() {
          return avplayPlaying;
        },
        // Same fallback as the real controller once AVPlay is closed.
        getCurrentTimeSeconds: () => (avplayActive ? avplaySeconds : video.currentTime)
      },
      createAssRenderer,
      isJassubSupported: () => false,
      convertAssBodyToVtt: () => "",
      parseVttCueLayout: () => ({}),
      isTx3gSubtitleTrack: () => false,
      isAssSubtitleCodec: () => true,
      getTx3gSubtitleSupportMessage: () => "",
      getBitmapSubtitleSupportMessage: () => "",
      getEmbeddedBitmapSubtitleFormat: () => null
    };

    const methods43 = await loadMethods43(internals);
    const screen = {
      ...methods43,
      uiRefs: { assSubtitles: container },
      subtitleSelectionToken: 1,
      subtitleDelayMs: 0,
      subtitleStyleSettings: { stripSdh: false },
      assSubtitleRenderer: null
    };

    const result = await screen.applyAssSubtitleBody({ body: VALID_ASS, selectionToken: 1 });
    assert.equal(result.applied, true);
    assert.equal(captured.length, 1);

    // rVFC must be shadowed during construction (forcing rAF) and restored afterward.
    assert.equal(captured[0].rvfcDuringCtor, undefined);
    assert.equal(typeof video.requestVideoFrameCallback, "function");

    // Synthetic play event must kick the ass.js frame loop even though native video.paused was true.
    assert.deepEqual(dispatched, ["play"]);

    // Live AVPlay clock & paused state must be visible to ass.js through video.currentTime / video.paused.
    assert.equal(captured[0].initialTime, 125.5);
    assert.equal(captured[0].initialPaused, false);
    // AVPlay completes buffering/seeks with canplay, never the idle video's
    // playing event; restart the ass.js loop only while playback is active.
    dispatched.length = 0;
    video.dispatchEvent({ type: "canplay" });
    assert.deepEqual(dispatched, ["canplay", "play"]);
    avplaySeconds = 142.25;
    avplayPlaying = false;
    assert.equal(video.currentTime, 142.25);
    assert.equal(video.paused, true);
    dispatched.length = 0;
    video.dispatchEvent({ type: "canplay" });
    assert.deepEqual(dispatched, ["canplay"]);

    // Back stops AVPlay before the renderer is destroyed; reading the position
    // in between must not recurse through the bridged clock (#2490).
    avplayActive = false;
    assert.equal(internals.PlayerController.getCurrentTimeSeconds(), 0);
    assert.equal(video.currentTime, 0);

    // Destroying the renderer must remove the own-property bridge and canplay
    // hook so the element returns to its native state.
    screen.destroyAssSubtitleRenderer();
    assert.equal(Object.prototype.hasOwnProperty.call(video, "currentTime"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(video, "paused"), false);
    assert.equal(video.currentTime, 0);
    assert.equal(video.paused, true);
    avplayPlaying = true;
    dispatched.length = 0;
    video.dispatchEvent({ type: "canplay" });
    assert.deepEqual(dispatched, ["canplay"]);
  } finally {
    if (prevASS === undefined) delete globalThis.ASS;
    else globalThis.ASS = prevASS;
    if (prevResizeObserver === undefined) delete globalThis.ResizeObserver;
    else globalThis.ResizeObserver = prevResizeObserver;
  }
});

test("createAssRenderer restores video clock bridge if ASS constructor fails", async () => {
  const prevASS = globalThis.ASS;
  const prevResizeObserver = globalThis.ResizeObserver;

  globalThis.ResizeObserver = class FakeResizeObserver {
    observe() {}
    disconnect() {}
  };
  let seenInCtor = null;
  globalThis.ASS = class ThrowingASS {
    constructor(_body, video) {
      seenInCtor = { time: video.currentTime, paused: video.paused };
      throw new Error("parse boom");
    }
  };

  try {
    const { video, dispatched } = createFakeVideoElement();
    const container = createFakeContainer();
    const renderer = createAssRenderer({
      body: VALID_ASS,
      video,
      container,
      selectionToken: 1,
      isCurrentSelection: () => true,
      forceRafFrameLoop: true,
      forcePlaybackFrameLoopKick: true,
      getCurrentTime: () => 88,
      isPaused: () => false
    });

    const result = await renderer.init();
    assert.equal(result.ok, false);
    assert.equal(result.error, "ass-renderer-parse-failed");
    assert.deepEqual(seenInCtor, { time: 88, paused: false });
    assert.equal(Object.prototype.hasOwnProperty.call(video, "currentTime"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(video, "paused"), false);
    assert.equal(video.currentTime, 0);
    assert.equal(video.paused, true);
    dispatched.length = 0;
    video.dispatchEvent({ type: "canplay" });
    assert.deepEqual(dispatched, ["canplay"]);
  } finally {
    if (prevASS === undefined) delete globalThis.ASS;
    else globalThis.ASS = prevASS;
    if (prevResizeObserver === undefined) delete globalThis.ResizeObserver;
    else globalThis.ResizeObserver = prevResizeObserver;
  }
});

test("applyAssSubtitleBody keeps native clock and existing rAF rules outside Tizen AVPlay", async () => {
  const cases = [
    {
      name: "Tizen HTML5",
      env: { isTizen: () => true, isWebOS: () => false, extractsEmbeddedSubtitles: () => false },
      isAvPlay: false,
      isPlaying: true,
      forceRaf: false,
      kick: false
    },
    {
      name: "webOS",
      env: { isTizen: () => false, isWebOS: () => true, extractsEmbeddedSubtitles: () => true },
      isAvPlay: false,
      isPlaying: true,
      forceRaf: true,
      kick: true
    },
    {
      name: "Vega",
      env: { isTizen: () => false, isWebOS: () => false, extractsEmbeddedSubtitles: () => true },
      isAvPlay: false,
      isPlaying: false,
      forceRaf: true,
      kick: false
    }
  ];

  for (const item of cases) {
    let options = null;
    const methods43 = await loadMethods43({
      Environment: item.env,
      PlayerController: {
        video: {},
        isUsingAvPlay: () => item.isAvPlay,
        isPlaying: item.isPlaying,
        getCurrentTimeSeconds: () => 12
      },
      isJassubSupported: () => false,
      createAssRenderer(captured) {
        options = captured;
        return { init: async () => ({ ok: true }), setDelay() {}, destroy() {} };
      },
      convertAssBodyToVtt: () => "",
      parseVttCueLayout: () => ({}),
      isTx3gSubtitleTrack: () => false,
      isAssSubtitleCodec: () => true,
      getTx3gSubtitleSupportMessage: () => "",
      getBitmapSubtitleSupportMessage: () => "",
      getEmbeddedBitmapSubtitleFormat: () => null
    });
    const screen = {
      ...methods43,
      uiRefs: { assSubtitles: createFakeContainer() },
      subtitleSelectionToken: 1,
      subtitleDelayMs: 0,
      subtitleStyleSettings: { stripSdh: false },
      assSubtitleRenderer: null
    };

    const result = await screen.applyAssSubtitleBody({ body: VALID_ASS, selectionToken: 1 });
    assert.equal(result.applied, true, item.name);
    assert.equal(options.forceRafFrameLoop, item.forceRaf, item.name);
    assert.equal(options.forcePlaybackFrameLoopKick, item.kick, item.name);
    assert.equal(options.getCurrentTime, null, item.name);
    assert.equal(options.isPaused, null, item.name);
  }
});
