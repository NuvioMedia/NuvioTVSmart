import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

const [surfaceSource, skipIntroSource] = await Promise.all([
  readFile(
    new URL("./playerScreenMethods-29-sync-post-play-player-surface.js", import.meta.url),
    "utf8"
  ),
  readFile(new URL("./playerScreenMethods-09-render-skip-intro-button.js", import.meta.url), "utf8")
]);

function countedStyle(initial = {}) {
  const values = { ...initial };
  const writes = {};
  const style = {};
  Object.keys(initial).forEach((key) => {
    Object.defineProperty(style, key, {
      enumerable: true,
      get: () => values[key],
      set: (value) => {
        writes[key] = Number(writes[key] || 0) + 1;
        values[key] = value;
      }
    });
  });
  return { style, writes };
}

test("post-play surface sync stays quiet across repeated normal-mode ticks", () => {
  const avStyle = countedStyle({ visibility: "" });
  const videoStyle = countedStyle({ borderRadius: "0px" });
  const removedClasses = [];
  let backgroundQueries = 0;
  const background = {
    classList: {
      contains: (name) => name === "has-player-window" && false,
      remove: (name) => removedClasses.push(name),
      toggle: () => {}
    },
    style: {}
  };
  const windowObject = { innerHeight: 1080 };
  let viewportReads = 0;
  Object.defineProperty(windowObject, "innerWidth", {
    get: () => {
      viewportReads += 1;
      return 1920;
    }
  });
  const playerController = {
    video: { style: videoStyle.style },
    isUsingAvPlay: () => true,
    getAvPlayViewportSize: () => ({ width: 1920, height: 1080 }),
    setAvPlayDisplayRect: () => {}
  };
  const context = vm.createContext({
    internals: {
      PlayerController: playerController,
      Environment: { isTizen: () => true },
      STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS: 0.1,
      BUFFERING_SPINNER_STALL_MS: 1000,
      interpolatePostPlayRect: (from, to, progress) => ({
        x: from.x + (to.x - from.x) * progress,
        y: from.y + (to.y - from.y) * progress,
        width: from.width + (to.width - from.width) * progress,
        height: from.height + (to.height - from.height) * progress
      })
    },
    window: windowObject,
    document: {
      documentElement: { dir: "ltr" },
      getElementById: () => ({ style: avStyle.style })
    },
    syncHtmlSubtitleClearance: () => {},
    Object,
    Number,
    String,
    Boolean,
    Math,
    Date,
    globalThis: { performance: { now: () => 0 } },
    requestAnimationFrame: () => 1
  });
  vm.runInContext(
    `${stripModule(surfaceSource)}\nthis.api = createPlayerScreenMethods29();`,
    context
  );
  const screen = Object.assign(Object.create(context.api), {
    uiRefs: {
      postPlay: {
        querySelector: (selector) => {
          backgroundQueries += 1;
          return selector === ".player-post-play-background" ? background : null;
        }
      }
    },
    postPlayPlayerSurfaceRect: null,
    aspectDisplayMethod: "PLAYER_DISPLAY_MODE_LETTER_BOX",
    applyAspectMode: () => {}
  });
  const normalState = { isVisible: false, isTrailerPlaying: false, hasAutoPlayedTrailer: false };

  screen.syncPostPlayPlayerSurface(normalState);
  screen.syncPostPlayPlayerSurface(normalState);
  screen.syncPostPlayPlayerSurface(normalState);
  screen.syncPostPlayPlayerSurface(normalState);

  assert.equal(
    avStyle.writes.visibility,
    1,
    "AVPlay visibility is written once and then left unchanged"
  );
  assert.equal(avStyle.style.visibility, "visible");
  assert.equal(
    videoStyle.writes.borderRadius,
    1,
    "the stale borderRadius is cleared once, not every tick"
  );
  assert.equal(videoStyle.style.borderRadius, "");
  assert.equal(removedClasses.length, 0, "a background without the window class is not mutated");
  assert.equal(viewportReads, 0, "normal idle ticks do not read viewport geometry");
  assert.ok(backgroundQueries > 0, "the background is still checked for stale state");
});

test("post-play surface sync hides and restores AVPlay visibility once per transition", () => {
  const avStyle = countedStyle({ visibility: "visible" });
  const videoStyle = countedStyle({ borderRadius: "" });
  const windowObject = { innerWidth: 1920, innerHeight: 1080 };
  const playerController = {
    video: { style: videoStyle.style },
    isUsingAvPlay: () => true,
    getAvPlayViewportSize: () => ({ width: 1920, height: 1080 }),
    setAvPlayDisplayRect: () => {}
  };
  const context = vm.createContext({
    internals: {
      PlayerController: playerController,
      Environment: { isTizen: () => true },
      STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS: 0.1,
      BUFFERING_SPINNER_STALL_MS: 1000,
      interpolatePostPlayRect: (from) => from
    },
    window: windowObject,
    document: {
      documentElement: { dir: "ltr" },
      getElementById: () => ({ style: avStyle.style })
    },
    syncHtmlSubtitleClearance: () => {},
    Object,
    Number,
    String,
    Boolean,
    Math,
    Date,
    globalThis: { performance: { now: () => 0 } },
    requestAnimationFrame: () => 1
  });
  vm.runInContext(
    `${stripModule(surfaceSource)}\nthis.api = createPlayerScreenMethods29();`,
    context
  );
  const screen = Object.assign(Object.create(context.api), {
    uiRefs: {
      postPlay: {
        querySelector: (selector) =>
          selector === ".player-post-play-background"
            ? { classList: { contains: () => false, remove() {}, toggle() {} }, style: {} }
            : null
      }
    },
    postPlayPlayerSurfaceRect: null,
    aspectDisplayMethod: "PLAYER_DISPLAY_MODE_LETTER_BOX",
    applyAspectMode: () => {},
    cancelPostPlayPlayerSurfaceAnimation: () => {}
  });
  const trailerState = { isVisible: true, isTrailerPlaying: true, hasAutoPlayedTrailer: false };

  screen.syncPostPlayPlayerSurface(trailerState);
  screen.syncPostPlayPlayerSurface(trailerState);
  screen.syncPostPlayPlayerSurface(trailerState);
  assert.equal(avStyle.writes.visibility, 1, "hide writes visibility only when the state changes");
  assert.equal(avStyle.style.visibility, "hidden");

  const normalState = { isVisible: false, isTrailerPlaying: false, hasAutoPlayedTrailer: false };
  screen.syncPostPlayPlayerSurface(normalState);
  screen.syncPostPlayPlayerSurface(normalState);
  assert.equal(
    avStyle.writes.visibility,
    2,
    "restore writes visibility once per hidden->visible transition"
  );
  assert.equal(avStyle.style.visibility, "visible");
});

test("hidden skip-intro state does not rewrite an empty button every tick", () => {
  const button = {
    innerHTML: "",
    innerHTMLWrites: 0,
    classList: { toggle() {} },
    querySelector: () => null
  };
  Object.defineProperty(button, "innerHTML", {
    get: () => button._html || "",
    set: (value) => {
      button.innerHTMLWrites += 1;
      button._html = value;
    }
  });
  let clearanceSyncs = 0;
  const context = vm.createContext({
    internals: {
      PlayerSettingsStore: {},
      DirectDebridResolver: {},
      UsenetResolver: {},
      WebOsEngineFsResolver: {},
      TizenStreamingServerResolver: {},
      findFollowingPostCreditsScene: () => false,
      getSkipIntervalTargetSeconds: () => 0,
      SKIP_INTERVAL_CHECK_MS: 1000,
      SKIP_INTERVAL_SEEK_SUPPRESSION_MS: 1000,
      clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
      escapeHtml: (value) => String(value ?? ""),
      isPlayerDomNodeAttached: () => true,
      buildSkipIntervalLabel: () => "",
      getSkipIntervalKey: () => "",
      uniqueNonEmptyValues: (values) => values
    },
    canResolveMediaServerStream: () => false,
    syncHtmlSubtitleClearance: () => {
      clearanceSyncs += 1;
    },
    Object,
    Number,
    String,
    Boolean,
    Math,
    Date
  });
  vm.runInContext(
    `${stripModule(skipIntroSource)}\nthis.api = createPlayerScreenMethods09();`,
    context
  );
  const screen = Object.assign(Object.create(context.api), {
    uiRefs: { skipIntro: button },
    activeSkipInterval: null,
    controlsVisible: false,
    skipIntroAutoHidden: false,
    skipIntervalDismissed: false,
    controlFocusZone: "",
    skipIntroRenderedKey: undefined,
    skipIntroRenderedHasContent: undefined,
    isSkipIntroPlaybackReady: () => false,
    isPostPlayVisible: () => false,
    isSeekBarAvailable: () => false
  });

  screen.renderSkipIntroButton();
  screen.renderSkipIntroButton();
  screen.renderSkipIntroButton();
  assert.equal(button.innerHTMLWrites, 1, "the empty reset runs once, not on every UI tick");
  assert.equal(
    clearanceSyncs,
    1,
    "subtitle clearance recomputes only when the button state changes"
  );

  screen.skipIntroRenderedHasContent = true;
  screen.renderSkipIntroButton();
  assert.equal(button.innerHTMLWrites, 2, "content left from a visible button is cleared");
  assert.equal(clearanceSyncs, 2);
});
