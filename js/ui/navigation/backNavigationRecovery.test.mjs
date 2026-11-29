import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

const [
  router01Source,
  router02Source,
  router03Source,
  stream02Source,
  stream03Source,
  stream11Source
] = await Promise.all(
  [
    "./routerMethods-01-get-route-state-key.js",
    "./routerMethods-02-complete-route-return-back-guard.js",
    "./routerMethods-03-back.js",
    "../screens/stream/streamScreenMethods-02-measure-stream-virtual-rows.js",
    "../screens/stream/streamScreenMethods-03-mount.js",
    "../screens/stream/streamScreenMethods-11-cleanup.js"
  ].map(async (relPath) => stripModule(await readFile(new URL(relPath, import.meta.url), "utf8")))
);

function loadFactory(source, factoryName, internals, globals = {}) {
  const sandbox = {
    internals,
    console,
    Date,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Math,
    Set,
    Map,
    WeakMap,
    Promise,
    setTimeout,
    clearTimeout,
    ...globals
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(`${source}\nglobalThis.__factory = ${factoryName};`, sandbox);
  return sandbox.__factory;
}

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map();
  return {
    timers,
    setTimeout(fn, delay) {
      const id = nextId++;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    runAll() {
      const entries = Array.from(timers.entries());
      timers.clear();
      for (const [, entry] of entries) {
        entry.fn();
      }
    }
  };
}

function createMockHistory({
  mode = "async",
  popstateDelayMs = 15,
  onBack = null,
  onGo = null
} = {}) {
  const entries = [];
  const listeners = [];
  let index = -1;

  const dispatchIndex = (nextIndex) => {
    index = nextIndex;
    const nextState = entries[index];
    const dispatch = () => {
      listeners.slice().forEach((listener) => {
        void listener({ state: nextState });
      });
    };
    if (mode === "sync") {
      dispatch();
    } else {
      setTimeout(dispatch, popstateDelayMs);
    }
  };

  return {
    entries,
    listeners,
    replaceCalls: [],
    backCalls: 0,
    goCalls: [],
    get index() {
      return index;
    },
    get state() {
      return index >= 0 ? entries[index] : null;
    },
    replaceState(state) {
      this.replaceCalls.push(state);
      if (index < 0) {
        entries.push(state);
        index = 0;
      } else {
        entries[index] = state;
      }
    },
    pushState(state) {
      entries.splice(index + 1);
      entries.push(state);
      index = entries.length - 1;
    },
    back() {
      this.backCalls += 1;
      onBack?.();
      if (mode === "swallow" || index <= 0) {
        return;
      }
      if (mode === "drop-event") {
        index -= 1;
        return;
      }
      dispatchIndex(index - 1);
    },
    go(delta) {
      this.goCalls.push(delta);
      onGo?.(delta);
      if (mode === "swallow") {
        return;
      }
      const nextIndex = index + Number(delta || 0);
      if (nextIndex < 0 || nextIndex >= entries.length) {
        return;
      }
      if (mode === "drop-event") {
        index = nextIndex;
        return;
      }
      dispatchIndex(nextIndex);
    }
  };
}

function createRouterHarness({ historyOptions = {}, guardMs = 40 } = {}) {
  const history = createMockHistory(historyOptions);
  const window = {
    history,
    addEventListener: (name, listener) => {
      if (name === "popstate") history.listeners.push(listener);
    }
  };
  const internals = {
    Platform: { isWebOS: () => false, isTizen: () => true, exitApp: () => {} },
    TizenCapabilities: { canUsePlugins: () => true },
    LocalStore: { get: (_key, fallback) => fallback, set: () => {}, remove: () => {} },
    RouteStateStore: { clear: () => {}, get: () => null, set: () => {} },
    ROUTER_PERF_DEBUG: false,
    routerPerfNow: () => 0,
    logRouterPerf: () => {},
    markBootTiming: () => {},
    NON_BACKSTACK_ROUTES: new Set(),
    openPendingLaunchDeepLink: async () => {},
    WEBOS_RESUME_ROUTE_KEY: "k",
    WEBOS_RESUME_ROUTE_TTL_MS: 1000,
    TIZEN_ROUTE_RETURN_BACK_GUARD_MS: guardMs,
    WEBOS_NON_RESTORABLE_ROUTES: new Set(),
    getStackEntryRoute: (entry) => (typeof entry === "string" ? entry : String(entry?.route || "")),
    getStackEntryParams: (entry) => (typeof entry === "string" ? {} : entry?.params || {}),
    resolvePendingHistoryReturnParams: (pending, state, entry) => ({
      ...(entry?.params || {}),
      ...(state?.params || {}),
      ...(pending?.params || {})
    })
  };
  const makeScreen = () => ({
    mountCalls: [],
    cleanupCalls: 0,
    mount: async function (params, context) {
      this.mountCalls.push({ params, context });
    },
    cleanup: function () {
      this.cleanupCalls += 1;
    },
    consumeBackRequest: () => false
  });
  const router = {
    current: null,
    currentParams: {},
    stack: [],
    historyInitialized: false,
    webOsHomeBackGuardInitialized: false,
    popstateBound: false,
    suppressPopstateUntil: 0,
    skipConsumeNextPopstate: false,
    ignoreNextPopstate: false,
    routeReturnBackGuardActive: false,
    routeReturnBackGuardUntil: 0,
    routeReturnBackGuardNavigationId: 0,
    pendingHistoryReturn: null,
    pendingPostPlayNavigation: null,
    routes: {
      home: makeScreen(),
      detail: makeScreen(),
      stream: makeScreen(),
      player: makeScreen()
    },
    ...loadFactory(router01Source, "createRouterMethods01", internals, { window })(),
    ...loadFactory(router02Source, "createRouterMethods02", internals, { window })(),
    ...loadFactory(router03Source, "createRouterMethods03", internals, { window })()
  };
  router.init();
  return { router, history, window };
}

test("Router.popToExistingRoute detaches trailer iframes and recovers via 400ms fallback when popstate never fires", async () => {
  const order = [];
  const { router, history } = createRouterHarness({
    historyOptions: {
      mode: "swallow",
      onBack: () => order.push("history.back"),
      onGo: (delta) => order.push(`history.go:${delta}`)
    }
  });
  router.routes.stream.clearHomeTrailerLayers = () => order.push("clearHomeTrailerLayers");
  router.routes.player.stopTrailerPlaybackForNavigation = () =>
    order.push("stopTrailerPlaybackForNavigation");

  await router.navigate("home", {});
  await router.navigate("detail", { itemId: "tt100", itemType: "movie", originalParam: "keep" });
  await router.navigate("stream", { itemId: "tt100", itemType: "movie" });
  const detailMountsBefore = router.routes.detail.mountCalls.length;

  const popped = router.popToExistingRoute("detail", { itemId: "tt100", itemType: "movie" });
  assert.equal(popped, true);
  assert.deepEqual(
    order,
    ["clearHomeTrailerLayers", "history.back"],
    "trailer iframes must be detached before window.history.back()"
  );
  assert.ok(router.pendingHistoryReturn, "pendingHistoryReturn should be armed immediately");

  // Must not prematurely race slow Tizen popstates (~223ms).
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.equal(
    router.current,
    "stream",
    "400ms fallback must not fire before 260ms so slow Tizen popstate can settle first"
  );

  await new Promise((resolve) => setTimeout(resolve, 220));

  assert.equal(router.pendingHistoryReturn, null, "fallback must clear pendingHistoryReturn");
  assert.equal(router.current, "detail", "fallback must navigate back to detail");
  assert.deepEqual(
    router.stack.map((entry) => entry.route),
    ["home"],
    "fallback must splice stack back to targetStackIndex"
  );
  assert.equal(router.routes.detail.mountCalls.length, detailMountsBefore + 1);
  assert.equal(router.routes.detail.mountCalls.at(-1).context.isBackNavigation, true);
  assert.equal(router.routes.detail.mountCalls.at(-1).params.originalParam, "keep");
  assert.equal(history.state?.route, "detail", "fallback must replaceHistory to target route");

  // Late popstate arriving after the fallback must not double-mount detail.
  for (const listener of history.listeners) {
    await listener({ state: { route: "detail", params: { itemId: "tt100" } } });
  }
  assert.equal(router.routes.detail.mountCalls.length, detailMountsBefore + 1);

  // Multi-step player -> detail (skipping intermediate stream) via history.go(-2).
  order.length = 0;
  await router.navigate("stream", { itemId: "tt100", itemType: "movie" });
  await router.navigate("player", { itemId: "tt100", itemType: "movie" });
  const detailMountsBeforeMulti = router.routes.detail.mountCalls.length;

  const multiPopped = router.popToExistingRoute(
    "detail",
    { itemId: "tt100", itemType: "movie", resumePositionMs: 42000 },
    { allowSingleIntermediateRoute: true }
  );
  assert.equal(multiPopped, true);
  assert.deepEqual(order, ["stopTrailerPlaybackForNavigation", "history.go:-2"]);

  await new Promise((resolve) => setTimeout(resolve, 480));

  assert.equal(router.current, "detail");
  assert.equal(router.pendingHistoryReturn, null);
  assert.deepEqual(
    router.stack.map((entry) => entry.route),
    ["home"]
  );
  assert.equal(router.routes.detail.mountCalls.length, detailMountsBeforeMulti + 1);
  assert.equal(router.routes.detail.mountCalls.at(-1).params.resumePositionMs, 42000);
});

test("Router.popToExistingRoute cancels 400ms fallback when slow Tizen popstate fires or navigate supersedes it", async () => {
  const { router } = createRouterHarness({
    historyOptions: { mode: "async", popstateDelayMs: 250 }
  });
  await router.navigate("home", {});
  await router.navigate("detail", { itemId: "tt200", itemType: "movie" });
  await router.navigate("stream", { itemId: "tt200", itemType: "movie" });

  let detailMountCount = 0;
  router.routes.detail.mount = async () => {
    detailMountCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 260));
  };

  assert.equal(router.popToExistingRoute("detail", { itemId: "tt200" }), true);
  await new Promise((resolve) => setTimeout(resolve, 580));
  assert.equal(router.current, "detail");
  assert.equal(
    detailMountCount,
    1,
    "slow 250ms popstate must cancel 400ms fallback and mount detail once"
  );

  // Superseded by direct navigate() while popstate is swallowed.
  const { router: router2 } = createRouterHarness({
    historyOptions: { mode: "swallow" }
  });
  await router2.navigate("home", {});
  await router2.navigate("detail", { itemId: "tt201", itemType: "movie" });
  await router2.navigate("stream", { itemId: "tt201", itemType: "movie" });

  assert.equal(router2.popToExistingRoute("detail", { itemId: "tt201" }), true);
  await router2.navigate("player", { itemId: "tt201" });
  assert.equal(
    router2.pendingHistoryReturn,
    null,
    "navigate() must clear superseded pending return"
  );
  await new Promise((resolve) => setTimeout(resolve, 480));
  assert.equal(router2.current, "player", "cancelled fallback must not pull user away from player");
});

test("Router.back uses 400ms fallback timing, recovers when history.state changes without popstate, and cancels on handled popstate", async () => {
  // 1. Slow 250ms Tizen popstate arrives before 400ms fallback and mounts Home once.
  const { router: slowRouter } = createRouterHarness({
    historyOptions: { mode: "async", popstateDelayMs: 250 }
  });
  await slowRouter.navigate("home", {});
  await slowRouter.navigate("detail", { itemId: "tt500", itemType: "movie" });
  const slowHomeMountsBefore = slowRouter.routes.home.mountCalls.length;

  await slowRouter.back();
  await new Promise((resolve) => setTimeout(resolve, 480));
  assert.equal(slowRouter.current, "home");
  assert.equal(
    slowRouter.routes.home.mountCalls.length,
    slowHomeMountsBefore + 1,
    "250ms popstate must cancel 400ms fallback without double-mounting"
  );

  // 2. history.back() updates history.state to target route but browser drops popstate:
  // fallback must NOT falsely abort on liveState.route !== sourceRoute.
  const { router: dropRouter, history: dropHistory } = createRouterHarness({
    historyOptions: { mode: "drop-event" }
  });
  await dropRouter.navigate("home", {});
  await dropRouter.navigate("detail", { itemId: "tt501", itemType: "movie" });
  const dropHomeMountsBefore = dropRouter.routes.home.mountCalls.length;

  await dropRouter.back();
  assert.equal(
    dropHistory.state?.route,
    "home",
    "drop-event mock mutates history.state without firing popstate"
  );
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.equal(dropRouter.current, "detail", "400ms fallback must not fire early at 260ms");

  await new Promise((resolve) => setTimeout(resolve, 220));
  assert.equal(
    dropRouter.current,
    "home",
    "400ms fallback must recover even when history.state already changed without popstate"
  );
  assert.equal(dropRouter.routes.home.mountCalls.length, dropHomeMountsBefore + 1);
  assert.equal(dropHistory.state?.route, "home");

  // 3. Real popstate consumed by currentScreen.consumeBackRequest() cancels the 400ms fallback.
  const { router: consumeRouter } = createRouterHarness({
    historyOptions: { mode: "async", popstateDelayMs: 30 }
  });
  await consumeRouter.navigate("home", {});
  await consumeRouter.navigate("detail", { itemId: "tt502", itemType: "movie" });
  let consumeCalls = 0;
  consumeRouter.routes.detail.consumeBackRequest = () => {
    consumeCalls += 1;
    // First call from direct Router.back() returns false; second call on popstate consumes it.
    return consumeCalls >= 2;
  };

  await consumeRouter.back();
  await new Promise((resolve) => setTimeout(resolve, 480));
  assert.equal(consumeCalls, 2);
  assert.equal(
    consumeRouter.current,
    "detail",
    "fallback must not navigate away after popstate was consumed by screen"
  );
});

test("Router.navigateFromPostPlayRecommendation recovers via 400ms fallback and cancels on popstate, navigate, and back", async () => {
  // 1. Swallowed popstate recovers after 400ms, clears pendingPostPlayNavigation, and unblocks Back.
  const { router, history } = createRouterHarness({
    historyOptions: { mode: "swallow" }
  });
  await router.navigate("home", {});
  await router.navigate("detail", { itemId: "tt600", itemType: "movie" });
  await router.navigate("stream", { itemId: "tt600", itemType: "movie" });
  await router.navigate("player", { itemId: "tt600", itemType: "movie" });
  const detailMountsBefore = router.routes.detail.mountCalls.length;

  const started = router.navigateFromPostPlayRecommendation("detail", {
    itemId: "tt601",
    itemType: "movie"
  });
  assert.equal(started, true);
  assert.ok(router.pendingPostPlayNavigation, "pendingPostPlayNavigation should be armed");
  assert.deepEqual(history.goCalls, [-2]);

  // Back while pending returns early without cancelling the recovery timer.
  await router.back();
  assert.equal(router.current, "player");
  assert.ok(router.pendingPostPlayNavigation);

  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.equal(router.current, "player", "post-play fallback must wait 400ms before firing");

  await new Promise((resolve) => setTimeout(resolve, 220));
  assert.equal(
    router.pendingPostPlayNavigation,
    null,
    "fallback must clear pendingPostPlayNavigation"
  );
  assert.equal(router.current, "detail", "fallback must navigate to post-play recommendation");
  assert.equal(router.currentParams.itemId, "tt601");
  assert.equal(router.routes.detail.mountCalls.length, detailMountsBefore + 1);
  assert.equal(router.routes.detail.mountCalls.at(-1).context.isBackNavigation, true);
  assert.equal(history.state?.route, "detail");

  // Late popstate arriving after fallback must be suppressed.
  for (const listener of history.listeners) {
    await listener({ state: { route: "detail", params: { itemId: "tt600" } } });
  }
  assert.equal(router.routes.detail.mountCalls.length, detailMountsBefore + 1);

  // Subsequent Back works (not permanently stuck behind pendingPostPlayNavigation).
  await new Promise((resolve) => setTimeout(resolve, 60));
  await router.back();
  await new Promise((resolve) => setTimeout(resolve, 480));
  assert.equal(router.current, "detail");
  assert.equal(router.currentParams.itemId, "tt600");

  // 2. Normal slow 250ms popstate cancels the 400ms fallback and mounts recommendation once.
  const { router: asyncRouter } = createRouterHarness({
    historyOptions: { mode: "async", popstateDelayMs: 250 }
  });
  await asyncRouter.navigate("home", {});
  await asyncRouter.navigate("detail", { itemId: "tt610", itemType: "movie" });
  await asyncRouter.navigate("player", { itemId: "tt610", itemType: "movie" });
  const asyncDetailMountsBefore = asyncRouter.routes.detail.mountCalls.length;

  assert.equal(
    asyncRouter.navigateFromPostPlayRecommendation("detail", {
      itemId: "tt611",
      itemType: "movie"
    }),
    true
  );
  await new Promise((resolve) => setTimeout(resolve, 520));
  assert.equal(asyncRouter.pendingPostPlayNavigation, null);
  assert.equal(asyncRouter.current, "detail");
  assert.equal(asyncRouter.currentParams.itemId, "tt611");
  assert.equal(
    asyncRouter.routes.detail.mountCalls.length,
    asyncDetailMountsBefore + 1,
    "normal popstate must cancel post-play fallback and mount once"
  );

  // 3. Direct navigate() supersedes pendingPostPlayNavigation and cancels its fallback timer.
  const { router: navRouter } = createRouterHarness({
    historyOptions: { mode: "swallow" }
  });
  await navRouter.navigate("home", {});
  await navRouter.navigate("detail", { itemId: "tt620", itemType: "movie" });
  await navRouter.navigate("player", { itemId: "tt620", itemType: "movie" });

  assert.equal(
    navRouter.navigateFromPostPlayRecommendation("detail", {
      itemId: "tt621",
      itemType: "movie"
    }),
    true
  );
  await navRouter.navigate("home", {});
  assert.equal(
    navRouter.pendingPostPlayNavigation,
    null,
    "new navigate() must clear pendingPostPlayNavigation"
  );
  await new Promise((resolve) => setTimeout(resolve, 480));
  assert.equal(
    navRouter.current,
    "home",
    "cancelled post-play fallback must not pull user away from home"
  );

  // 4. Router.back() cancels any lingering post-play fallback timer cleanly.
  let timerFired = false;
  navRouter._pendingPostPlayNavigationFallbackTimer = setTimeout(() => {
    timerFired = true;
  }, 50);
  await navRouter.navigate("detail", { itemId: "tt622", itemType: "movie" });
  navRouter._pendingPostPlayNavigationFallbackTimer = setTimeout(() => {
    timerFired = true;
  }, 50);
  await navRouter.back({ skipHistory: true });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(timerFired, false, "Router.back() must cancel any lingering post-play timer");
});

test("FocusEngine.handleBack invokes consumeBackRequest once when returning false and passes skipConsume to Router.back", async () => {
  const { router } = createRouterHarness({
    historyOptions: { mode: "sync" }
  });
  await router.navigate("home", {});
  await router.navigate("detail", { itemId: "tt700", itemType: "movie" });

  let consumeCalls = 0;
  router.routes.detail.consumeBackRequest = () => {
    consumeCalls += 1;
    return false;
  };

  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevPlatform = globalThis.__NUVIO_PLATFORM__;
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

  globalThis.document = {
    hidden: false,
    webkitHidden: false,
    visibilityState: "visible",
    activeElement: null,
    body: { classList: { contains: () => false } },
    documentElement: { classList: { add() {} } },
    addEventListener() {},
    contains: () => true
  };
  globalThis.window = { addEventListener() {} };
  globalThis.__NUVIO_PLATFORM__ = "browser";
  Object.defineProperty(globalThis, "navigator", {
    value: { userAgent: "Mozilla/5.0" },
    configurable: true
  });

  const { FocusEngine } = await import("./focusEngine.js");
  const { Router } = await import("./routerState.js");

  const origGetCurrentScreen = Router.getCurrentScreen;
  const origBack = Router.back;
  const origConsumeGuard = Router.consumeRouteReturnBackGuard;
  const origSuppress = Router.suppressNextPopstate;

  const receivedBackOptions = [];
  Router.getCurrentScreen = () => router.getCurrentScreen();
  Router.back = (options) => {
    receivedBackOptions.push(options);
    return router.back(options);
  };
  Router.consumeRouteReturnBackGuard = () => false;
  Router.suppressNextPopstate = () => router.suppressNextPopstate();

  FocusEngine.lastBackHandledAt = 0;
  FocusEngine.resetActiveKeys();

  try {
    FocusEngine.handleBack({
      key: "XF86Back",
      keyCode: 10009,
      repeat: false,
      timeStamp: Date.now(),
      target: {},
      preventDefault() {},
      stopPropagation() {},
      stopImmediatePropagation() {}
    });
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(
      receivedBackOptions,
      [{ skipConsume: true }],
      "FocusEngine.handleBack must pass { skipConsume: true } to Router.back()"
    );
    assert.equal(
      consumeCalls,
      1,
      "currentScreen.consumeBackRequest() must be invoked exactly once across FocusEngine -> Router.back -> popstate"
    );
    assert.equal(router.current, "home");

    // Direct Router.back() callers without skipConsume still invoke consumeBackRequest().
    await router.navigate("detail", { itemId: "tt701", itemType: "movie" });
    let directConsumeCalls = 0;
    router.routes.detail.consumeBackRequest = () => {
      directConsumeCalls += 1;
      return true;
    };
    await router.back();
    assert.equal(
      directConsumeCalls,
      1,
      "direct Router.back() must still invoke currentScreen.consumeBackRequest()"
    );
    assert.equal(router.current, "detail");
  } finally {
    Router.getCurrentScreen = origGetCurrentScreen;
    Router.back = origBack;
    Router.consumeRouteReturnBackGuard = origConsumeGuard;
    Router.suppressNextPopstate = origSuppress;
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
    globalThis.__NUVIO_PLATFORM__ = prevPlatform;
    if (prevNavigator) {
      Object.defineProperty(globalThis, "navigator", prevNavigator);
    }
  }
});

test("FocusEngine recovers from missed Back keyup after 600ms while blocking repeats and same-press aliases", async () => {
  const docListeners = new Map();
  const windowListeners = new Map();
  const record = (map) => (type, listener) => {
    if (!map.has(type)) map.set(type, []);
    map.get(type).push(listener);
  };

  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevPlatform = globalThis.__NUVIO_PLATFORM__;
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

  globalThis.document = {
    hidden: false,
    webkitHidden: false,
    visibilityState: "visible",
    activeElement: null,
    body: { classList: { contains: () => false } },
    documentElement: { classList: { add() {} } },
    addEventListener: record(docListeners),
    contains: () => true
  };
  globalThis.window = { addEventListener: record(windowListeners) };
  globalThis.__NUVIO_PLATFORM__ = "browser";
  Object.defineProperty(globalThis, "navigator", {
    value: { userAgent: "Mozilla/5.0" },
    configurable: true
  });

  const { FocusEngine } = await import("./focusEngine.js");
  const { Router } = await import("./routerState.js");

  const origGetCurrentScreen = Router.getCurrentScreen;
  const origBack = Router.back;
  const origConsumeGuard = Router.consumeRouteReturnBackGuard;
  const origSuppress = Router.suppressNextPopstate;
  const origDateNow = Date.now;

  let backs = 0;
  let fakeNow = 10_000;
  Date.now = () => fakeNow;

  Router.getCurrentScreen = () => ({});
  Router.back = () => {
    backs += 1;
  };
  Router.consumeRouteReturnBackGuard = () => false;
  Router.suppressNextPopstate = () => {};

  FocusEngine.init();
  FocusEngine.lastBackHandledAt = 0;
  FocusEngine.resetActiveKeys();

  const dispatchDoc = (type, event) => {
    for (const listener of docListeners.get(type) || []) listener(event);
  };
  const backEvent = ({ key = "XF86Back", keyCode = 10009, repeat = false } = {}) => ({
    key,
    keyCode,
    repeat,
    timeStamp: fakeNow,
    target: {},
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {}
  });

  try {
    // 1. Initial Back keydown succeeds and latches.
    dispatchDoc("keydown", backEvent({ keyCode: 10009, repeat: false }));
    assert.equal(backs, 1);
    assert.equal(FocusEngine.activeBackKeyIdentities.has("back"), true);

    // 2. Duplicate same-press alias within 600ms is blocked even with repeat=false.
    fakeNow += 300;
    dispatchDoc("keydown", backEvent({ key: "Back", keyCode: 461, repeat: false }));
    assert.equal(backs, 1, "same-press alias within 600ms must be suppressed");

    // 3. Held Back key (repeat=true) stays blocked even past 600ms.
    fakeNow += 400;
    dispatchDoc("keydown", backEvent({ keyCode: 10009, repeat: true }));
    assert.equal(backs, 1, "held repeat Back must stay blocked past 600ms");

    fakeNow += 500;
    dispatchDoc("keydown", backEvent({ keyCode: 10009, repeat: true }));
    assert.equal(backs, 1, "continued repeat Back must keep refreshing latch and stay blocked");

    // 4. Dropped keyup: a fresh non-repeat Back press >= 600ms after latch recovers!
    fakeNow += 600;
    dispatchDoc("keydown", backEvent({ keyCode: 10009, repeat: false }));
    assert.equal(backs, 2, "stale Back latch from missed keyup must expire at >= 600ms");

    // 5. Normal keyup clears the latch immediately so next Back works right after debounce.
    fakeNow += 50;
    dispatchDoc("keyup", backEvent({ keyCode: 10009, repeat: false }));
    assert.equal(FocusEngine.activeBackKeyIdentities.has("back"), false);
    assert.equal(FocusEngine.backKeyLatchedAt, 0);

    fakeNow += 260;
    dispatchDoc("keydown", backEvent({ keyCode: 10009, repeat: false }));
    assert.equal(backs, 3, "normal keyup + debounce allows immediate next Back");
  } finally {
    Date.now = origDateNow;
    Router.getCurrentScreen = origGetCurrentScreen;
    Router.back = origBack;
    Router.consumeRouteReturnBackGuard = origConsumeGuard;
    Router.suppressNextPopstate = origSuppress;
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
    globalThis.__NUVIO_PLATFORM__ = prevPlatform;
    if (prevNavigator) {
      Object.defineProperty(globalThis, "navigator", prevNavigator);
    }
  }
});

test("StreamScreen clears back latch on mount, cleanup, safety timeout, and pop/navigate failure", async () => {
  const fakeTimers = createFakeTimers();
  let popResult = true;
  let popShouldThrow = false;
  let navigateCalls = 0;

  const internals = {
    Router: {
      getCurrent: () => "stream",
      popToExistingRoute: () => {
        if (popShouldThrow) throw new Error("pop failed");
        return popResult;
      },
      navigate: async () => {
        navigateCalls += 1;
      }
    },
    ScreenUtils: { show() {}, hide() {} },
    streamRepository: { setLocalPluginSearchPaused() {} },
    addonRepository: {},
    PlayerSettingsStore: { get: () => ({}) },
    StreamPreferencesStore: { getValid: () => null },
    DirectDebridStreamPreparer: {},
    directDebridPreparationKey: () => "",
    StreamBadgeSettingsStore: { snapshot: () => ({ showAddonLogo: false }) },
    ensureWebOsImageProxyReady: async () => {},
    onWebOsImageProxyReady: () => () => {},
    clearFailedAddonLogos() {},
    normalizeAddonLogoLookup: (v) => v,
    getCachedAddonLogoDisplayUrl: () => "",
    hasFailedAddonLogo: () => false,
    normalizeAddonLogoUrl: () => "",
    preloadAddonLogoImages: async () => {},
    resolveAddonLogo: () => "",
    Environment: { isWebOS: () => false, isTizen: () => true },
    ensureAddonLogoImageProxyReady: async () => {},
    findStreamVirtualIndex: () => -1,
    getStreamScrollTopForIndex: () => 0,
    clamp: (v, min, max) => Math.max(min, Math.min(max, v)),
    normalizeType: (t) => String(t || "movie")
  };

  const timerGlobals = {
    activeStreamLinkProfile: () => "default",
    document: { getElementById: () => ({ id: "stream" }) },
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout
  };
  const methods02 = loadFactory(
    stream02Source,
    "createStreamScreenMethods02",
    internals,
    timerGlobals
  )();
  const methods03 = loadFactory(
    stream03Source,
    "createStreamScreenMethods03",
    internals,
    timerGlobals
  )();
  const methods11 = loadFactory(
    stream11Source,
    "createStreamScreenMethods11",
    internals,
    timerGlobals
  )();

  const screen = {
    ...methods02,
    ...methods03,
    ...methods11,
    params: { itemId: "tt300", itemType: "movie" },
    streamBackNavigationInProgress: false,
    bindStreamParty() {},
    unbindStreamParty() {},
    cancelAutoPlayCountdown() {},
    cancelAutoPlaySelectionWait() {},
    cancelScheduledRender() {},
    stopStreamVirtualization() {},
    tryResumeCachedStreamLink: () => false,
    render() {},
    loadStreams() {}
  };

  // 1. Latch sets guard timer, blocks immediate duplicate, and auto-clears on 1000ms timer.
  assert.equal(screen.navigateBackFromStream(), "history");
  assert.equal(screen.streamBackNavigationInProgress, true);
  assert.equal(fakeTimers.timers.size, 1);
  assert.equal(Array.from(fakeTimers.timers.values())[0].delay, 1000);
  assert.equal(
    screen.navigateBackFromStream(),
    "history",
    "duplicate Back while in progress is absorbed"
  );

  fakeTimers.runAll();
  assert.equal(
    screen.streamBackNavigationInProgress,
    false,
    "1000ms safety timer must clear streamBackNavigationInProgress"
  );

  // 2. cleanup() resets latch and cancels pending guard timer.
  assert.equal(screen.navigateBackFromStream(), "history");
  assert.equal(screen.streamBackNavigationInProgress, true);
  assert.equal(fakeTimers.timers.size, 1);
  screen.cleanup();
  assert.equal(screen.streamBackNavigationInProgress, false);
  assert.equal(fakeTimers.timers.size, 0, "cleanup() must cancel pending back guard timer");

  // 3. mount() clears any lingering guard timer and latch cleanly.
  assert.equal(screen.navigateBackFromStream(), "history");
  assert.equal(screen.streamBackNavigationInProgress, true);
  assert.equal(fakeTimers.timers.size, 1);
  await screen.mount({ itemId: "tt301", itemType: "movie" });
  assert.equal(screen.streamBackNavigationInProgress, false);
  assert.equal(screen.streamBackNavigationGuardTimer, null);
  assert.equal(fakeTimers.timers.size, 0, "mount() must cancel lingering back guard timer");

  // 4. Synchronous throw inside popToExistingRoute clears latch and returns false.
  popShouldThrow = true;
  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(screen.navigateBackFromStream(), false);
  } finally {
    console.warn = prevWarn;
  }
  assert.equal(screen.streamBackNavigationInProgress, false);
  assert.equal(fakeTimers.timers.size, 0);

  // 5. Fallback to Router.navigate works when popToExistingRoute returns false.
  popShouldThrow = false;
  popResult = false;
  assert.equal(screen.navigateBackFromStream(), true);
  assert.equal(navigateCalls, 1);
  screen.cleanup();
});
