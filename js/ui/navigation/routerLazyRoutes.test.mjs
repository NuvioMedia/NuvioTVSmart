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
    internals,
    startSidebarExitTransition: () => {},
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

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeScreen(name, recorder = []) {
  return {
    name,
    mountCalls: [],
    cleanupCalls: 0,
    async mount(params, context) {
      this.mountCalls.push({ params, context });
      recorder.push(`mount:${name}`);
    },
    cleanup() {
      this.cleanupCalls += 1;
    },
    consumeBackRequest: () => false
  };
}

function makeLazyRoute(name, load, recorder = []) {
  return {
    __nuvioLazyRoute: true,
    routeName: name,
    load
  };
}

function createRouterHarness(routes) {
  const historyEntries = [];
  const window = {
    history: {
      state: null,
      replaceState(state) {
        historyEntries[historyEntries.length ? historyEntries.length - 1 : 0] = state;
      },
      pushState(state) {
        historyEntries.push(state);
      },
      back() {}
    },
    addEventListener() {}
  };
  const internals = {
    Platform: { isWebOS: () => false, isTizen: () => false, exitApp: () => {} },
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
    TIZEN_ROUTE_RETURN_BACK_GUARD_MS: 700,
    WEBOS_NON_RESTORABLE_ROUTES: new Set(),
    getStackEntryRoute: (entry) => (typeof entry === "string" ? entry : String(entry?.route || "")),
    getStackEntryParams: (entry) => (typeof entry === "string" ? {} : entry?.params || {}),
    resolvePendingHistoryReturnParams: (pending, state, entry) => ({
      ...(entry?.params || {}),
      ...(state?.params || {}),
      ...(pending?.params || {})
    })
  };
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
    routes,
    ...loadFactory(methods01Source, "createRouterMethods01", internals, { window })(),
    ...loadFactory(methods02Source, "createRouterMethods02", internals, { window })(),
    ...loadFactory(methods03Source, "createRouterMethods03", internals, { window })()
  };
  return { router, historyEntries };
}

test("navigate loads a lazy route only when visited and mounts the resolved screen", async () => {
  const loadGate = deferred();
  let loadCalls = 0;
  const home = makeScreen("home");
  const detail = makeScreen("detail");
  const { router } = createRouterHarness({
    home,
    detail: makeLazyRoute("detail", () => {
      loadCalls += 1;
      return loadGate.promise;
    })
  });

  await router.navigate("home");
  assert.equal(router.getCurrent(), "home");
  assert.equal(loadCalls, 0);
  assert.equal(router.routes.home, home);

  const navigation = router.navigate("detail", { itemId: "tt1", itemType: "movie" });
  assert.equal(loadCalls, 1);
  assert.equal(
    router.getCurrent(),
    "home",
    "the previous screen stays mounted while the chunk loads"
  );
  assert.equal(router.routes.detail.__nuvioLazyRoute, true);

  loadGate.resolve(detail);
  await navigation;
  assert.equal(router.getCurrent(), "detail");
  assert.equal(router.routes.detail, detail, "the lazy entry is replaced by the loaded screen");
  assert.equal(detail.mountCalls.length, 1);
  assert.deepEqual(detail.mountCalls[0].params, { itemId: "tt1", itemType: "movie" });
  assert.equal(router.getCurrentScreen(), detail);
});

test("concurrent navigations do not let a slower lazy chunk replace the newer route", async () => {
  const detailGate = deferred();
  const home = makeScreen("home");
  const detail = makeScreen("detail");
  const { router } = createRouterHarness({
    home,
    detail: makeLazyRoute("detail", () => detailGate.promise)
  });

  await router.navigate("home");
  const pendingDetail = router.navigate("detail", { itemId: "tt1" });
  await router.navigate("home", {}, { skipStackPush: true });
  detailGate.resolve(detail);
  await pendingDetail;

  assert.equal(router.getCurrent(), "home");
  assert.equal(detail.mountCalls.length, 0);
  assert.equal(router.routes.detail, detail, "a loaded chunk stays cached for the next visit");
});

test("a failed lazy route load keeps the current screen and can be retried", async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const home = makeScreen("home");
    const stream = makeScreen("stream");
    let fail = true;
    let calls = 0;
    const load = () => {
      calls += 1;
      return fail ? Promise.reject(new Error("chunk blocked")) : Promise.resolve(stream);
    };
    const { router } = createRouterHarness({
      home,
      stream: makeLazyRoute("stream", load)
    });

    await router.navigate("home");
    await router.navigate("stream", { id: "1" });
    assert.equal(router.getCurrent(), "home");
    assert.equal(home.mountCalls.length, 1);
    assert.equal(router.routes.stream.__nuvioLazyRoute, true);
    assert.equal(router.routes.stream.__nuvioLoadPromise, null);
    assert.ok(
      warnings.some((entry) => String(entry[0]).includes('Failed to load route screen "stream"'))
    );

    fail = false;
    await router.navigate("stream", { id: "2" });
    assert.equal(calls, 2);
    assert.equal(router.getCurrent(), "stream");
    assert.equal(router.routes.stream, stream);
    assert.equal(stream.mountCalls.length, 1);
  } finally {
    console.warn = originalWarn;
  }
});

test("a route module without a mountable screen is rejected without changing route", async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const home = makeScreen("home");
    const { router } = createRouterHarness({
      home,
      broken: makeLazyRoute("broken", () => Promise.resolve({}))
    });
    await router.navigate("home");
    await router.navigate("broken");
    assert.equal(router.getCurrent(), "home");
    assert.equal(router.routes.broken.__nuvioLazyRoute, true);
    assert.ok(
      warnings.some((entry) => String(entry[0]).includes('Failed to load route screen "broken"'))
    );
  } finally {
    console.warn = originalWarn;
  }
});

test("back loads a lazy previous route before popping the stack and restores it on failure", async () => {
  const detail = makeScreen("detail");
  const settings = makeScreen("settings");
  const settingsGate = deferred();
  const { router } = createRouterHarness({
    home: makeScreen("home"),
    detail,
    settings: makeLazyRoute("settings", () => settingsGate.promise)
  });

  await router.navigate("detail", { itemId: "tt1" });
  router.stack = [{ route: "settings", params: { section: "playback" } }];
  router.current = "detail";
  router.currentParams = { itemId: "tt1" };

  const back = router.back({ skipHistory: true, skipConsume: true });
  assert.equal(router.getCurrent(), "detail");
  assert.equal(router.stack.length, 1, "the stack entry stays until its screen is available");
  settingsGate.resolve(settings);
  await back;

  assert.equal(router.getCurrent(), "settings");
  assert.equal(router.stack.length, 0);
  assert.equal(router.routes.settings, settings);
  assert.equal(settings.mountCalls.length, 1);
  assert.deepEqual(settings.mountCalls[0].params, { section: "playback" });

  const failedStream = makeLazyRoute("stream", () => Promise.reject(new Error("offline")));
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    router.routes.stream = failedStream;
    router.current = "detail";
    router.currentParams = { itemId: "tt1" };
    router.stack = [{ route: "stream", params: { id: "1" } }];
    await router.back({ skipHistory: true, skipConsume: true });
    assert.equal(router.getCurrent(), "detail");
    assert.equal(router.stack.length, 1);
    assert.equal(router.routes.stream, failedStream);
  } finally {
    console.warn = originalWarn;
  }
});
