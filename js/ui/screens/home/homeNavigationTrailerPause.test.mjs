import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// homeScreenMethods-28 reaches the whole app through homeScreenContext, so the
// real key handler is evaluated against stubs. This guards the rule that a
// directional key only pauses a playing trailer when it actually moves focus.
const readMethods = async (name) =>
  (await readFile(new URL(`./homeScreenMethods-${name}.js`, import.meta.url), "utf8"))
    .replace(/^import [\s\S]*?";$/m, "")
    .replace(/^import [^;]+;$/gm, "")
    .replace(/^export /gm, "");
const source = await readMethods("28-on-key-down");
const flowSource = `${await readMethods("14-activate-focused-poster-flow")}
${await readMethods("15-schedule-focused-poster-flow")}`;

function buildScreen() {
  const context = vm.createContext({
    console,
    Date,
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: (id) => clearTimeout(id),
    registerHomeDomNodes: () => {},
    internals: {
      Router: {},
      LayoutPreferences: { get: () => ({}) },
      Platform: { isBackEvent: () => false },
      isDirectionalKeyCode: (code) => [37, 38, 39, 40].includes(Number(code)),
      getDirectionFromKeyCode: () => null,
      CW_RENDER_LOAD_AHEAD_ITEMS: 0,
      HOME_LAYOUT_SEQUENCE: ["modern", "classic", "grid"]
    }
  });
  context.globalThis = context;
  vm.runInContext(
    `${source}\n${flowSource}
    globalThis.api = createHomeScreenMethods28();
    globalThis.flowApi = { ...createHomeScreenMethods14(), ...createHomeScreenMethods15() };`,
    context
  );

  return Object.assign(Object.create({ ...context.flowApi, ...context.api }), {
    layoutMode: "modern",
    heroIndex: 0,
    sidebarExpanded: false,
    modernVerticalFastScrollState: null,
    _homeHoldDialog: false,
    suppressHoldMenuEnterUntilKeyUp: false,
    continueWatchingMenu: null,
    posterHoldMenu: null,
    layoutPrefs: {},
    focusedNode: { id: "first" },
    pauseCalls: 0,
    behavior: null,
    container: null,
    getCurrentFocusedNode() {
      return this.focusedNode;
    },
    markUserInteractionSinceHomePaint() {},
    cancelPendingContinueWatchingEnter() {},
    cancelPendingContinueWatchingHold() {},
    isHomeHoldTarget() {
      return false;
    },
    pauseActiveTrailerLayersForNavigation() {
      this.pauseCalls += 1;
    },
    handleHomeDpad() {
      this.behavior?.(this);
      return true;
    }
  });
}

function pressKey(screen, keyCode) {
  return screen.onKeyDown({ keyCode, preventDefault() {} });
}

test("a directional key that moves nothing does not pause the trailer", () => {
  const screen = buildScreen();
  screen.behavior = null;

  pressKey(screen, 39);

  assert.equal(screen.pauseCalls, 0);
});

test("a directional key that moves focus pauses the trailer", () => {
  const screen = buildScreen();
  screen.behavior = (self) => {
    self.focusedNode = { id: "second" };
  };

  pressKey(screen, 39);

  assert.equal(screen.pauseCalls, 1);
});

test("a key that only rotates the hero still pauses the trailer", () => {
  const screen = buildScreen();
  screen.behavior = (self) => {
    self.heroIndex = 1;
  };

  pressKey(screen, 39);

  assert.equal(screen.pauseCalls, 1);
});

test("a key that starts fast scrolling counts as movement", () => {
  const screen = buildScreen();
  screen.behavior = (self) => {
    self.modernVerticalFastScrollState = { direction: 1 };
  };

  pressKey(screen, 40);

  assert.equal(screen.pauseCalls, 1);
});

// Last poster of a row with a 3 second delay: the real preview timer runs on a mocked clock.
function buildFocusedPoster(t, config = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const screen = buildScreen();
  const node = {
    id: "last",
    isConnected: true,
    classList: { contains: (name) => name === "focused" }
  };
  const activations = [];
  Object.assign(screen, {
    focusedNode: node,
    layoutPrefs: { focusedPosterBackdropExpandDelaySeconds: 3 },
    getFocusedPosterFlowConfig: () => ({
      shouldExpand: true,
      shouldPreviewTrailer: true,
      trailerTarget: "hero_media",
      ...config
    }),
    getFocusedPosterFlowKey: () => "movie:tt1",
    isCollectionFolderNode: () => false,
    isExpandablePosterNode: () => true,
    isPerformanceConstrained: () => false,
    prefetchFocusedPosterTrailer: async () => null,
    promotePosterCardAssets() {},
    collapseFocusedPoster() {},
    async activateFocusedPosterFlow(_node, token) {
      activations.push(token);
    }
  });
  screen.scheduleFocusedPosterFlow(node);
  return { screen, activations };
}

test("a key at the edge of a row restarts the preview delay, as on Android", (t) => {
  const { screen, activations } = buildFocusedPoster(t);

  t.mock.timers.tick(2000);
  pressKey(screen, 39);
  t.mock.timers.tick(2999);
  assert.equal(activations.length, 0);
  t.mock.timers.tick(1);
  assert.equal(activations.length, 1);
});

test("Down on the last row keeps the preview, and holding it does not postpone it", (t) => {
  const { screen, activations } = buildFocusedPoster(t);

  pressKey(screen, 40);
  t.mock.timers.tick(2000);
  screen.onKeyDown({ keyCode: 40, repeat: true, preventDefault() {} });
  t.mock.timers.tick(1000);
  assert.equal(activations.length, 1);
});

test("a hero trailer without card expansion keeps its original delay", (t) => {
  const { screen, activations } = buildFocusedPoster(t, { shouldExpand: false });

  t.mock.timers.tick(2000);
  pressKey(screen, 39);
  t.mock.timers.tick(1000);
  assert.equal(activations.length, 1);
});

test("a key at the edge does not cancel a trailer still loading on the expanded card", (t) => {
  const { screen, activations } = buildFocusedPoster(t);

  t.mock.timers.tick(3000);
  pressKey(screen, 39);
  t.mock.timers.tick(5000);
  assert.deepEqual(activations, [screen.focusedPosterFlowToken]);
});

test("a fast scroll cancels the pending preview", (t) => {
  const { screen, activations } = buildFocusedPoster(t);
  screen.behavior = (self) => {
    self.modernVerticalFastScrollState = { direction: 1 };
  };

  pressKey(screen, 40);
  screen.onKeyDown({ keyCode: 40, repeat: true, preventDefault() {} });
  t.mock.timers.tick(5000);
  assert.equal(activations.length, 0);
});
