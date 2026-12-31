import { startSidebarExitTransition } from "./sidebarExitTransition.js";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

const [methods01Source, methods02Source, methods03Source] = await Promise.all(
  [
    "./routerMethods-01-get-route-state-key.js",
    "./routerMethods-02-complete-route-return-back-guard.js",
    "./routerMethods-03-back.js"
  ].map(async (relPath) => stripModule(await readFile(new URL(relPath, import.meta.url), "utf8")))
);

function loadFactory(source, factoryName, internals, globals = {}) {
  const sandbox = {
    startSidebarExitTransition,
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

function createMockHistory({
  mode = "async",
  popstateDelayMs = 40,
  onBeforePopstateDispatch = null
} = {}) {
  const entries = [];
  const listeners = [];
  let index = -1;
  const history = {
    mode,
    popstateDelayMs,
    entries,
    listeners,
    pushCalls: [],
    replaceCalls: [],
    backCalls: 0,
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
      this.pushCalls.push(state);
      entries.splice(index + 1);
      entries.push(state);
      index = entries.length - 1;
    },
    back() {
      this.backCalls += 1;
      if (this.mode === "swallow") {
        return;
      }
      if (index <= 0) {
        return;
      }
      if (this.mode === "stalled") {
        // The whole traversal is late: history.state changes with the popstate.
        setTimeout(() => {
          index -= 1;
          listeners.slice().forEach((listener) => {
            void listener({ state: entries[index] });
          });
        }, this.popstateDelayMs);
        return;
      }
      index -= 1;
      const nextState = entries[index];
      const dispatch = () => {
        onBeforePopstateDispatch?.();
        listeners.slice().forEach((listener) => {
          void listener({ state: nextState });
        });
      };
      if (this.mode === "sync") {
        dispatch();
      } else {
        setTimeout(dispatch, this.popstateDelayMs);
      }
    }
  };
  return history;
}

async function createRouterHarness({
  isTizen = false,
  historyOptions = {},
  initialNow = 10_000,
  guardMs = 40,
  routeStateStore = { clear: () => {}, get: () => null, set: () => {} }
} = {}) {
  let fakeNow = initialNow;
  const FakeDate = class extends Date {
    static now() {
      return fakeNow;
    }
  };
  const clock = {
    get now() {
      return fakeNow;
    },
    advance(ms) {
      fakeNow += ms;
    }
  };

  const history = createMockHistory(historyOptions);
  const window = {
    history,
    addEventListener: (name, listener) => {
      if (name === "popstate") history.listeners.push(listener);
    }
  };
  const internals = {
    Platform: { isWebOS: () => false, isTizen: () => isTizen, exitApp: () => {} },
    TizenCapabilities: { canUsePlugins: () => true },
    LocalStore: { get: (_key, fallback) => fallback, set: () => {}, remove: () => {} },
    RouteStateStore: routeStateStore,
    ROUTER_PERF_DEBUG: false,
    routerPerfNow: () => fakeNow,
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
  const globals = { window, Date: FakeDate };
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
      settings: makeScreen(),
      supportersContributors: makeScreen(),
      authQrSignIn: makeScreen(),
      detail: makeScreen(),
      stream: makeScreen(),
      player: makeScreen()
    },
    ...loadFactory(methods01Source, "createRouterMethods01", internals, globals)(),
    ...loadFactory(methods02Source, "createRouterMethods02", internals, globals)(),
    ...loadFactory(methods03Source, "createRouterMethods03", internals, globals)()
  };
  router.init();
  return { router, history, clock };
}

test("quick double-Back (overlay dismiss + Router.back({ skipConsume: true }) 300ms later) completes via popstate without duplicate history state or 220ms fallback", async () => {
  let clockRef = null;
  const { router, history, clock } = await createRouterHarness({
    isTizen: true,
    historyOptions: {
      mode: "async",
      popstateDelayMs: 40,
      onBeforePopstateDispatch: () => clockRef?.advance(90)
    }
  });
  clockRef = clock;

  await router.navigate("home", {});
  await router.navigate("settings", {});
  await router.navigate("supportersContributors", {});

  const settingsMountsBeforeBack = router.routes.settings.mountCalls.length;
  const pushCountBeforeBack = history.pushCalls.length;
  const replaceCountBeforeBack = history.replaceCalls.length;

  // Back #1: FocusEngine.handleBack consumes an overlay/dialog/QR Back and arms the 700ms popstate suppression.
  router.suppressNextPopstate();
  assert.equal(router.suppressPopstateUntil, clock.now + 700);

  // Back #2 arrives 300ms later, still inside the 700ms window, with popstate arriving ~90ms after history.back().
  clock.advance(300);
  await router.back({ skipConsume: true });

  assert.equal(
    router.suppressPopstateUntil,
    0,
    "Router.back() must clear stale suppressPopstateUntil before window.history.back()"
  );
  assert.equal(
    router.ignoreNextPopstate,
    false,
    "Router.back() must clear stale ignoreNextPopstate before window.history.back()"
  );

  // Wait past both the async popstate and the 220ms fallback window.
  await new Promise((resolve) => setTimeout(resolve, 290));

  assert.equal(router.current, "settings");
  assert.equal(router.routes.settings.mountCalls.length, settingsMountsBeforeBack + 1);
  assert.equal(router.routes.settings.mountCalls.at(-1).context.fromHistory, true);
  assert.equal(router.routes.settings.mountCalls.at(-1).context.isBackNavigation, true);
  assert.equal(
    history.pushCalls.length,
    pushCountBeforeBack,
    "popstate must not be swallowed and re-pushed by restoreCurrentHistoryState()"
  );
  assert.equal(
    history.replaceCalls.length,
    replaceCountBeforeBack,
    "220ms fallback must not fire when popstate completes cleanly"
  );
  assert.equal(history.index, 1);
  assert.deepEqual(
    history.entries.map((entry) => entry.route),
    ["home", "settings", "supportersContributors"]
  );
  assert.equal(router.skipConsumeNextPopstate, false);
});

test("quick double-Back via normal Router.back() after overlay consumption completes cleanly via popstate", async () => {
  let clockRef = null;
  const { router, history, clock } = await createRouterHarness({
    isTizen: true,
    historyOptions: {
      mode: "async",
      popstateDelayMs: 40,
      onBeforePopstateDispatch: () => clockRef?.advance(90)
    }
  });
  clockRef = clock;

  let overlayOpen = true;
  router.routes.supportersContributors.consumeBackRequest = () => {
    if (!overlayOpen) {
      return false;
    }
    overlayOpen = false;
    return true;
  };

  await router.navigate("home", {});
  await router.navigate("settings", {});
  await router.navigate("supportersContributors", {});

  const settingsMountsBeforeBack = router.routes.settings.mountCalls.length;
  const pushCountBeforeBack = history.pushCalls.length;
  const replaceCountBeforeBack = history.replaceCalls.length;

  // Back #1 closes the dialog and arms suppressPopstateUntil (+700ms).
  await router.back();
  assert.equal(overlayOpen, false);
  assert.equal(router.current, "supportersContributors");
  assert.equal(router.suppressPopstateUntil, clock.now + 700);

  // Back #2 300ms later leaves the screen through history.back().
  clock.advance(300);
  await router.back();
  await new Promise((resolve) => setTimeout(resolve, 290));

  assert.equal(router.current, "settings");
  assert.equal(router.routes.settings.mountCalls.length, settingsMountsBeforeBack + 1);
  assert.equal(router.routes.settings.mountCalls.at(-1).context.fromHistory, true);
  assert.equal(history.pushCalls.length, pushCountBeforeBack);
  assert.equal(history.replaceCalls.length, replaceCountBeforeBack);
  assert.equal(history.index, 1);
});

test("stale ignoreSinglePopstate() does not swallow Router.back() popstate", async () => {
  const { router, history } = await createRouterHarness({
    isTizen: false,
    historyOptions: { mode: "async", popstateDelayMs: 25 }
  });

  await router.navigate("home", {});
  await router.navigate("settings", {});
  await router.navigate("detail", { itemId: "tt1" });

  const settingsMountsBeforeBack = router.routes.settings.mountCalls.length;
  const pushCountBeforeBack = history.pushCalls.length;
  const replaceCountBeforeBack = history.replaceCalls.length;

  router.ignoreSinglePopstate();
  assert.equal(router.ignoreNextPopstate, true);

  await router.back();
  await new Promise((resolve) => setTimeout(resolve, 290));

  assert.equal(router.ignoreNextPopstate, false);
  assert.equal(router.current, "settings");
  assert.equal(router.routes.settings.mountCalls.length, settingsMountsBeforeBack + 1);
  assert.equal(router.routes.settings.mountCalls.at(-1).context.fromHistory, true);
  assert.equal(history.pushCalls.length, pushCountBeforeBack);
  assert.equal(history.replaceCalls.length, replaceCountBeforeBack);
  assert.equal(history.index, 1);
});

test("re-entrant consumeBackRequest calling Router.back({ skipConsume: true }) does not suppress its own async popstate", async () => {
  const { router, history } = await createRouterHarness({
    isTizen: false,
    historyOptions: { mode: "async", popstateDelayMs: 30 }
  });

  router.routes.authQrSignIn.consumeBackRequest = () => {
    void router.back({ skipConsume: true });
    return true;
  };

  await router.navigate("home", {});
  await router.navigate("settings", {});
  await router.navigate("authQrSignIn", {});

  const settingsMountsBeforeBack = router.routes.settings.mountCalls.length;
  const pushCountBeforeBack = history.pushCalls.length;
  const replaceCountBeforeBack = history.replaceCalls.length;

  await router.back();
  await new Promise((resolve) => setTimeout(resolve, 290));

  assert.equal(router.current, "settings");
  assert.equal(router.routes.settings.mountCalls.length, settingsMountsBeforeBack + 1);
  assert.equal(router.routes.settings.mountCalls.at(-1).context.fromHistory, true);
  assert.equal(history.pushCalls.length, pushCountBeforeBack);
  assert.equal(history.replaceCalls.length, replaceCountBeforeBack);
  assert.equal(router.skipConsumeNextPopstate, false);
});

test("220ms fallback and skipConsumeNextPopstate stay clean across swallowed, superseded, and slow popstate edges", async () => {
  // 1. Swallowed history.back() triggers 220ms fallback, clears skipConsumeNextPopstate, and a quick follow-up Back 300ms later still succeeds via popstate.
  const { router, history, clock } = await createRouterHarness({
    isTizen: false,
    historyOptions: { mode: "swallow", popstateDelayMs: 25 }
  });

  await router.navigate("home", {});
  await router.navigate("settings", {});
  await router.navigate("detail", { itemId: "tt1" });

  await router.back({ skipConsume: true });
  await new Promise((resolve) => setTimeout(resolve, 280));

  assert.equal(router.current, "settings");
  assert.equal(router.skipConsumeNextPopstate, false);
  assert.equal(router.suppressPopstateUntil, clock.now + 700);

  // Follow-up navigation + Back 300ms later while fallback's 700ms suppression window is still active.
  history.mode = "async";
  await router.navigate("supportersContributors", {});
  clock.advance(300);
  const settingsMountsBeforeFollowUp = router.routes.settings.mountCalls.length;
  const pushCountBeforeFollowUp = history.pushCalls.length;
  const replaceCountBeforeFollowUp = history.replaceCalls.length;

  await router.back();
  await new Promise((resolve) => setTimeout(resolve, 280));

  assert.equal(router.current, "settings");
  assert.equal(router.routes.settings.mountCalls.length, settingsMountsBeforeFollowUp + 1);
  assert.equal(router.routes.settings.mountCalls.at(-1).context.fromHistory, true);
  assert.equal(history.pushCalls.length, pushCountBeforeFollowUp);
  assert.equal(history.replaceCalls.length, replaceCountBeforeFollowUp);

  // 2. Explicit navigate() superseding Router.back({ skipConsume: true }) must clear skipConsumeNextPopstate and cancel the fallback.
  history.mode = "swallow";
  await router.navigate("settings", {});
  await router.navigate("detail", { itemId: "tt2" });

  await router.back({ skipConsume: true });
  assert.equal(router.skipConsumeNextPopstate, true);

  await router.navigate("supportersContributors", {});
  assert.equal(
    router.skipConsumeNextPopstate,
    false,
    "cancelling a pending Router.back({ skipConsume: true }) fallback must not leak skipConsumeNextPopstate"
  );
  await new Promise((resolve) => setTimeout(resolve, 280));
  assert.equal(router.current, "supportersContributors");

  // 3. Slow popstate (>220ms) after browser already moved history.state preserves skipConsumeNextPopstate for that popstate.
  const slowHarness = await createRouterHarness({
    isTizen: false,
    historyOptions: { mode: "async", popstateDelayMs: 260 }
  });
  let consumeCalls = 0;
  slowHarness.router.routes.authQrSignIn.consumeBackRequest = () => {
    consumeCalls += 1;
    return true;
  };
  await slowHarness.router.navigate("home", {});
  await slowHarness.router.navigate("settings", {});
  await slowHarness.router.navigate("authQrSignIn", {});

  await slowHarness.router.back({ skipConsume: true });
  await new Promise((resolve) => setTimeout(resolve, 340));

  assert.equal(slowHarness.router.current, "settings");
  assert.equal(consumeCalls, 0, "slow popstate must still honor skipConsumeNextPopstate");
  assert.equal(slowHarness.router.skipConsumeNextPopstate, false);
});

test("lost popstate fallback restores the stack entry params of the pending history return", async () => {
  const { router } = await createRouterHarness({
    isTizen: false,
    historyOptions: { mode: "swallow", popstateDelayMs: 25 }
  });

  await router.navigate("home", {});
  await router.navigate("detail", {
    itemId: "tt1",
    itemType: "movie",
    title: "Title",
    fromCatalog: "top"
  });
  await router.navigate("player", {
    itemId: "tt1",
    itemType: "movie",
    resumeSeconds: 0,
    playerTitle: "Player only"
  });

  assert.equal(
    router.popToExistingRoute("detail", { itemId: "tt1", itemType: "movie", resumeSeconds: 120 }),
    true
  );
  await new Promise((resolve) => setTimeout(resolve, 500));

  assert.equal(router.current, "detail");
  assert.deepEqual(router.routes.detail.mountCalls.at(-1).params, {
    itemId: "tt1",
    itemType: "movie",
    title: "Title",
    fromCatalog: "top",
    resumeSeconds: 120
  });
  assert.equal(
    router.routes.detail.mountCalls.at(-1).params.playerTitle,
    undefined,
    "params of the source route's browser state must not leak into the restored destination"
  );
});

test("resuming a pending history return without a traversal keeps the stack entry params", async () => {
  const { router } = await createRouterHarness({
    isTizen: false,
    historyOptions: { mode: "swallow", popstateDelayMs: 25 }
  });

  await router.navigate("home", {});
  await router.navigate("detail", {
    itemId: "tt1",
    itemType: "movie",
    title: "Title",
    fromCatalog: "top"
  });
  await router.navigate("player", {
    itemId: "tt1",
    itemType: "movie",
    resumeSeconds: 0,
    playerTitle: "Player only"
  });
  assert.equal(
    router.popToExistingRoute("detail", { itemId: "tt1", itemType: "movie", resumeSeconds: 120 }),
    true
  );

  // The logical stack drifted before the traversal was reported: Tizen's
  // resume path completes the return in place.
  router.stack.push({ route: "detail", params: { itemId: "tt1", itemType: "movie" } });
  assert.equal(await router.resumePendingHistoryReturn(), true);

  assert.equal(router.current, "detail");
  assert.deepEqual(router.routes.detail.mountCalls.at(-1).params, {
    itemId: "tt1",
    itemType: "movie",
    title: "Title",
    fromCatalog: "top",
    resumeSeconds: 120
  });
  assert.equal(router.routes.detail.mountCalls.at(-1).params.playerTitle, undefined);
});

test("auto-play drops the source entry so Back from the player restores the origin directly", async () => {
  const { router, history } = await createRouterHarness({ historyOptions: { mode: "sync" } });

  await router.navigate("home", {});
  await router.navigate("detail", { itemId: "tt1", itemType: "movie" });
  await router.navigate("stream", { itemId: "tt1", itemType: "movie", videoId: "tt1" });
  await router.navigate(
    "player",
    { itemId: "tt1", itemType: "movie", returnToStreamOnBack: false, autoPlayNav: true },
    { dropCurrentRoute: true, replaceHistory: true }
  );

  assert.deepEqual(
    router.stack.map((entry) => entry.route),
    ["home", "detail"]
  );
  assert.deepEqual(
    history.entries.map((entry) => entry.route),
    ["home", "detail", "player"]
  );
  assert.equal(history.state.previousRoute, "detail");

  assert.equal(router.popToExistingRoute("detail", { itemId: "tt1", itemType: "movie" }), true);
  assert.equal(router.current, "detail");
  assert.equal(history.index, 1);
  assert.deepEqual(
    router.stack.map((entry) => entry.route),
    ["home"]
  );
});

test("the source list reopened after a playback error replaces the failed player entry", async () => {
  const { router, history } = await createRouterHarness({ historyOptions: { mode: "sync" } });

  await router.navigate("home", {});
  await router.navigate("detail", { itemId: "tt1", itemType: "movie" });
  await router.navigate("stream", { itemId: "tt1", itemType: "movie", videoId: "tt1" });
  await router.navigate(
    "player",
    { itemId: "tt1", itemType: "movie", returnToStreamOnBack: false, autoPlayNav: true },
    { dropCurrentRoute: true, replaceHistory: true }
  );
  await router.navigate(
    "stream",
    { itemId: "tt1", itemType: "movie", videoId: "tt1", manualSelection: true },
    { skipStackPush: true, replaceHistory: true, isBackNavigation: true, dropCurrentRoute: true }
  );

  assert.deepEqual(
    history.entries.map((entry) => entry.route),
    ["home", "detail", "stream"]
  );
  assert.equal(history.state.previousRoute, "detail");
  assert.equal(history.state.params.manualSelection, true);

  assert.equal(router.popToExistingRoute("detail", { itemId: "tt1", itemType: "movie" }), true);
  assert.equal(router.current, "detail");
  assert.equal(history.index, 1);
});

test("Sources and Player return to the saved Detail page that was opened by a TMDB id", async () => {
  for (const [route, options] of [
    ["stream", {}],
    ["player", { allowSingleIntermediateRoute: true }]
  ]) {
    const { router } = await createRouterHarness({
      historyOptions: { mode: "sync" },
      routeStateStore: new Map()
    });
    // Detail resolves the IMDb id after mount; the router only knows the id it was opened with.
    Object.assign(router.routes.detail, {
      getRouteStateKey: ({ itemId }) => `detail:${itemId}`,
      captureRouteState: () => ({ params: { itemId: "tt1", originalItemId: "tmdb:603" } })
    });
    await router.navigate("home", {});
    await router.navigate("detail", { itemId: "tmdb:603", itemType: "movie" });
    await router.navigate(route, { itemId: "tt1", itemType: "movie" });

    assert.equal(
      router.popToExistingRoute("detail", { itemId: "tt1", itemType: "movie" }, options),
      true
    );
    await wait(5);

    const { params, context } = router.routes.detail.mountCalls.at(-1);
    assert.equal(router.current, "detail");
    assert.equal(params.itemId, "tmdb:603");
    assert.equal(context.restoredState?.params.itemId, "tt1");
  }
});

test("Player does not return to the Detail page of another title", async () => {
  const { router } = await createRouterHarness({
    historyOptions: { mode: "sync" },
    routeStateStore: new Map()
  });
  Object.assign(router.routes.detail, {
    getRouteStateKey: ({ itemId }) => `detail:${itemId}`,
    captureRouteState: () => ({ params: { itemId: "tt1", originalItemId: "tmdb:603" } })
  });
  await router.navigate("home", {});
  await router.navigate("detail", { itemId: "tmdb:603", itemType: "movie" });
  await router.navigate("player", { itemId: "tt2", itemType: "movie" });

  assert.equal(
    router.popToExistingRoute(
      "detail",
      { itemId: "tt2", itemType: "movie" },
      { allowSingleIntermediateRoute: true }
    ),
    false
  );
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stackRoutes = (router) => router.stack.map((entry) => entry.params?.itemId || entry.route);

test("a completed browser Back removes the visit from the stack", async () => {
  const { router } = await createRouterHarness({
    historyOptions: { mode: "async", popstateDelayMs: 0 }
  });

  await router.navigate("home", {});
  await router.navigate("settings", {});
  await router.navigate("detail", { itemId: "tt1" });
  for (let visit = 0; visit < 3; visit += 1) {
    await router.navigate("supportersContributors", {});
    await router.back();
    await wait(5);
    assert.equal(router.current, "detail");
    assert.deepEqual(stackRoutes(router), ["home", "settings"]);
  }
});

test("a Back stalled past the fallback returns to the previous screen instead of the same movie", async () => {
  const { router, history } = await createRouterHarness({
    historyOptions: { mode: "async", popstateDelayMs: 0 }
  });

  await router.navigate("home", {});
  await router.navigate("settings", {});
  await router.navigate("detail", { itemId: "tt1" });
  await router.navigate("supportersContributors", {});
  await router.back();
  await wait(5);

  history.mode = "stalled";
  history.popstateDelayMs = 350;
  await router.back();
  await wait(260);
  assert.equal(router.current, "settings");
  assert.deepEqual(stackRoutes(router), ["home"]);

  await wait(130);
  assert.equal(router.current, "settings");
  assert.equal(history.state.route, "settings");
  assert.equal(
    router.routes.settings.mountCalls.length,
    2,
    "the late popstate must not mount the screen again"
  );

  history.mode = "async";
  history.popstateDelayMs = 0;
  await router.back();
  await wait(5);
  assert.equal(router.current, "home");
  assert.deepEqual(stackRoutes(router), []);
});

test("movies opened from one another are separate visits, with or without the browser", async () => {
  for (const mode of ["async", "stalled", "swallow"]) {
    const { router, history } = await createRouterHarness({
      historyOptions: { mode, popstateDelayMs: mode === "stalled" ? 350 : 0 }
    });

    await router.navigate("home", {});
    await router.navigate("detail", { itemId: "tt1" });
    await router.navigate("detail", { itemId: "tt2" });
    await router.navigate("detail", { itemId: "tt3" });
    assert.deepEqual(stackRoutes(router), ["home", "tt1", "tt2"], mode);

    for (const [itemId, stack] of [
      ["tt2", ["home", "tt1"]],
      ["tt1", ["home"]]
    ]) {
      await router.back();
      await wait(400);
      assert.equal(router.currentParams.itemId, itemId, mode);
      assert.deepEqual(stackRoutes(router), stack, mode);
      assert.equal(history.state.stackDepth, stack.length, mode);
    }
    await router.back();
    await wait(400);
    assert.equal(router.current, "home", mode);
  }
});

test("Back after a lost traversal does not reopen the screen the fallback already restored", async () => {
  const { router, history } = await createRouterHarness({
    historyOptions: { mode: "swallow", popstateDelayMs: 0 }
  });

  await router.navigate("home", {});
  await router.navigate("settings", {});
  await router.navigate("detail", { itemId: "tt1" });
  await router.back();
  await wait(260);
  assert.equal(router.current, "settings");

  // The browser still holds the entry underneath, which is Settings too.
  history.mode = "async";
  await router.back();
  await wait(260);
  assert.equal(router.current, "home");
  assert.equal(router.routes.settings.mountCalls.length, 2);
});

test("an overlay consuming Back on a second movie keeps the first one reachable", async () => {
  const { router, history } = await createRouterHarness({
    historyOptions: { mode: "async", popstateDelayMs: 0 }
  });

  await router.navigate("home", {});
  await router.navigate("detail", { itemId: "tt1" });
  await router.navigate("detail", { itemId: "tt2" });

  // webOS moves browser history by itself before the overlay consumes Back.
  router.routes.detail.consumeBackRequest = () => true;
  history.back();
  await wait(5);
  assert.equal(router.currentParams.itemId, "tt2");

  router.routes.detail.consumeBackRequest = () => false;
  await router.back();
  await wait(5);
  assert.equal(router.currentParams.itemId, "tt1");
  assert.deepEqual(stackRoutes(router), ["home"]);
});

test("replacing a movie in place adds no visit", async () => {
  const { router, history } = await createRouterHarness({
    historyOptions: { mode: "async", popstateDelayMs: 0 }
  });

  await router.navigate("home", {});
  await router.navigate("detail", { itemId: "tt1" });
  await router.navigate("detail", { itemId: "tt2" }, { replaceHistory: true });
  assert.deepEqual(stackRoutes(router), ["home"]);
  assert.equal(history.entries.length, 2);
});
