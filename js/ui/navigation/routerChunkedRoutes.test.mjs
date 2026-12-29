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

function makeScreen(name) {
  return {
    name,
    mountCalls: [],
    cleanupCalls: 0,
    async mount(params, context) {
      this.mountCalls.push({ params, context });
    },
    cleanup() {
      this.cleanupCalls += 1;
    },
    consumeBackRequest: () => false
  };
}

function makeChunkedRoute(name, load) {
  return {
    __nuvioChunkedRoute: true,
    routeName: name,
    load
  };
}

function createRouterHarness(routes, { isWebOS = false, bootGuard = null } = {}) {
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
    Platform: { isWebOS: () => isWebOS, isTizen: () => false, exitApp: () => {} },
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
  const globals = { window, ...(bootGuard ? { NuvioBootGuard: bootGuard } : {}) };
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
    ...loadFactory(methods01Source, "createRouterMethods01", internals, globals)(),
    ...loadFactory(methods02Source, "createRouterMethods02", internals, globals)(),
    ...loadFactory(methods03Source, "createRouterMethods03", internals, globals)()
  };
  return { router, historyEntries };
}

test("navigate loads a chunked route only when visited and keeps the current screen while loading", async () => {
  const loadGate = deferred();
  let loadCalls = 0;
  const home = makeScreen("home");
  const player = makeScreen("player");
  const { router } = createRouterHarness({
    home,
    player: makeChunkedRoute("player", () => {
      loadCalls += 1;
      return loadGate.promise;
    })
  });

  await router.navigate("home");
  assert.equal(router.getCurrent(), "home");
  assert.equal(loadCalls, 0);
  assert.equal(router.routes.home, home);

  const navigation = router.navigate("player", { streamUrl: "https://example.test/a.m3u8" });
  assert.equal(loadCalls, 1);
  assert.equal(
    router.getCurrent(),
    "home",
    "the previous screen stays mounted while the chunk loads"
  );
  assert.equal(router.routes.player.__nuvioChunkedRoute, true);

  loadGate.resolve(player);
  await navigation;
  assert.equal(router.getCurrent(), "player");
  assert.equal(router.routes.player, player, "the chunk descriptor is replaced by the screen");
  assert.equal(player.mountCalls.length, 1);
  assert.deepEqual(player.mountCalls[0].params, { streamUrl: "https://example.test/a.m3u8" });
  assert.equal(router.getCurrentScreen(), player);
});

test("concurrent navigations do not let a slower route chunk replace the newer route", async () => {
  const playerGate = deferred();
  const home = makeScreen("home");
  const player = makeScreen("player");
  const { router } = createRouterHarness({
    home,
    player: makeChunkedRoute("player", () => playerGate.promise)
  });

  await router.navigate("home");
  const pendingPlayer = router.navigate("player", { id: "1" });
  await router.navigate("home", {}, { skipStackPush: true });
  playerGate.resolve(player);
  await pendingPlayer;

  assert.equal(router.getCurrent(), "home");
  assert.equal(player.mountCalls.length, 0);
  assert.equal(router.routes.player, player, "the loaded chunk stays cached for the next visit");
});

test("a failed route chunk load keeps the current screen and can be retried", async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const home = makeScreen("home");
    const player = makeScreen("player");
    let fail = true;
    let calls = 0;
    const load = () => {
      calls += 1;
      return fail ? Promise.reject(new Error("chunk blocked")) : Promise.resolve(player);
    };
    const { router } = createRouterHarness({
      home,
      player: makeChunkedRoute("player", load)
    });

    await router.navigate("home");
    await router.navigate("player", { id: "1" });
    assert.equal(router.getCurrent(), "home");
    assert.equal(home.mountCalls.length, 1);
    assert.equal(router.routes.player.__nuvioChunkedRoute, true);
    assert.equal(router.routes.player.__nuvioLoadPromise, null);
    assert.ok(
      warnings.some((entry) => String(entry[0]).includes('Failed to load route screen "player"'))
    );

    fail = false;
    await router.navigate("player", { id: "2" });
    assert.equal(calls, 2);
    assert.equal(router.getCurrent(), "player");
    assert.equal(router.routes.player, player);
    assert.equal(player.mountCalls.length, 1);
  } finally {
    console.warn = originalWarn;
  }
});

test("a chunk that does not provide a mountable screen is rejected without changing route", async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const home = makeScreen("home");
    const { router } = createRouterHarness({
      home,
      player: makeChunkedRoute("player", () => Promise.resolve({}))
    });
    await router.navigate("home");
    await router.navigate("player");
    assert.equal(router.getCurrent(), "home");
    assert.equal(router.routes.player.__nuvioChunkedRoute, true);
    assert.ok(
      warnings.some((entry) => String(entry[0]).includes('Failed to load route screen "player"'))
    );
  } finally {
    console.warn = originalWarn;
  }
});

test("a failed first chunk load falls back to Home, releases the boot guard and can be retried", async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const boot = { active: true, stages: [], readyCalls: [] };
    const bootGuard = {
      isActive: () => boot.active,
      stage: (stage) => boot.stages.push(stage),
      ready: (loading) => {
        boot.readyCalls.push(loading);
        boot.active = false;
      }
    };
    const home = makeScreen("home");
    const library = makeScreen("library");
    let fail = true;
    let calls = 0;
    const libraryRoute = makeChunkedRoute("library", () => {
      calls += 1;
      return fail ? Promise.reject(new Error("chunk blocked")) : Promise.resolve(library);
    });
    const { router, historyEntries } = createRouterHarness(
      { home, library: libraryRoute },
      { bootGuard }
    );

    await router.navigate("library", { tab: "watchlist" }, { replaceHistory: true });

    assert.equal(router.getCurrent(), "home");
    assert.equal(router.routes.home, home);
    assert.equal(home.mountCalls.length, 1);
    assert.deepEqual({ ...home.mountCalls[0].params }, {});
    assert.equal(boot.active, false, "the boot guard must be released after the fallback mounts");
    assert.equal(boot.readyCalls.length, 1);
    assert.ok(
      warnings.some((entry) => String(entry[0]).includes('Failed to load route screen "library"'))
    );
    assert.equal(router.routes.library, libraryRoute);
    assert.equal(router.routes.library.__nuvioLoadPromise, null);
    assert.deepEqual(JSON.parse(JSON.stringify(historyEntries)), [
      { route: "home", params: {}, previousRoute: null, stackDepth: 0 }
    ]);

    fail = false;
    await router.navigate("library", { tab: "favorites" });
    assert.equal(calls, 2);
    assert.equal(router.getCurrent(), "library");
    assert.equal(library.mountCalls.length, 1);
    assert.deepEqual(library.mountCalls[0].params, { tab: "favorites" });
  } finally {
    console.warn = originalWarn;
  }
});

test("a failed restored webOS route opens Home with its seeded Back guard entry", async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const readyCalls = [];
    const home = makeScreen("home");
    const library = makeScreen("library");
    let fail = true;
    const { router, historyEntries } = createRouterHarness(
      {
        home,
        library: makeChunkedRoute("library", () =>
          fail ? Promise.reject(new Error("chunk missing")) : Promise.resolve(library)
        )
      },
      {
        isWebOS: true,
        bootGuard: {
          isActive: () => true,
          stage: () => {},
          ready: (loading) => readyCalls.push(loading)
        }
      }
    );

    router.seedWebOsResumeBackStack();
    await router.navigate(
      "library",
      { preserve: "1" },
      { replaceHistory: true, skipStackPush: true }
    );

    assert.equal(router.getCurrent(), "home");
    assert.equal(home.mountCalls.length, 1);
    assert.deepEqual({ ...home.mountCalls[0].params }, {});
    assert.equal(readyCalls.length, 1);
    assert.deepEqual(
      historyEntries.map((entry) => entry.route),
      ["home", "home"],
      "Home must keep the normal webOS overlay guard entry without adding another duplicate"
    );
    assert.deepEqual(
      router.stack,
      [],
      "the seeded root is cleared once Home is the current screen"
    );

    fail = false;
    await router.navigate("library", { preserve: "2" });
    assert.equal(router.getCurrent(), "library");
    assert.equal(library.mountCalls.length, 1);
    assert.deepEqual(library.mountCalls[0].params, { preserve: "2" });
    assert.deepEqual(
      historyEntries.map((entry) => entry.route),
      ["home", "home", "library"]
    );
    assert.deepEqual(JSON.parse(JSON.stringify(router.stack)), [{ route: "home", params: {} }]);
  } finally {
    console.warn = originalWarn;
  }
});

test("a failed first Home chunk does not recurse into another fallback", async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    let calls = 0;
    const { router, historyEntries } = createRouterHarness({
      home: makeChunkedRoute("home", () => {
        calls += 1;
        return Promise.reject(new Error("home chunk missing"));
      })
    });

    await router.navigate("home");
    assert.equal(calls, 1);
    assert.equal(router.getCurrent(), null);
    assert.equal(router.historyInitialized, false);
    assert.deepEqual(historyEntries, []);
    assert.equal(router.routes.home.__nuvioLoadPromise, null);
  } finally {
    console.warn = originalWarn;
  }
});

test("back resolves a chunked previous route before popping the stack", async () => {
  const detail = makeScreen("detail");
  const player = makeScreen("player");
  const playerGate = deferred();
  const { router } = createRouterHarness({
    home: makeScreen("home"),
    detail,
    player: makeChunkedRoute("player", () => playerGate.promise)
  });

  await router.navigate("detail", { itemId: "tt1" });
  router.stack = [{ route: "player", params: { streamUrl: "https://example.test/a.m3u8" } }];
  router.current = "detail";
  router.currentParams = { itemId: "tt1" };

  const back = router.back({ skipHistory: true, skipConsume: true });
  assert.equal(router.getCurrent(), "detail");
  assert.equal(router.stack.length, 1, "the stack entry stays until its chunk screen is available");
  playerGate.resolve(player);
  await back;

  assert.equal(router.getCurrent(), "player");
  assert.equal(router.stack.length, 0);
  assert.equal(router.routes.player, player);
  assert.equal(player.mountCalls.length, 1);
  assert.deepEqual(player.mountCalls[0].params, { streamUrl: "https://example.test/a.m3u8" });

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const failedPlayer = makeChunkedRoute("player", () => Promise.reject(new Error("offline")));
    router.routes.player = failedPlayer;
    router.current = "detail";
    router.currentParams = { itemId: "tt1" };
    router.stack = [{ route: "player", params: { streamUrl: "https://example.test/b.m3u8" } }];
    await router.back({ skipHistory: true, skipConsume: true });
    assert.equal(router.getCurrent(), "detail");
    assert.equal(router.stack.length, 1);
    assert.equal(router.routes.player, failedPlayer);
  } finally {
    console.warn = originalWarn;
  }
});

test("back to a non-chunked route cancels a pending route chunk navigation", async () => {
  const playerGate = deferred();
  const home = makeScreen("home");
  const detail = makeScreen("detail");
  const player = makeScreen("player");
  const { router } = createRouterHarness({
    home,
    detail,
    player: makeChunkedRoute("player", () => playerGate.promise)
  });

  await router.navigate("detail", { itemId: "tt1" });
  const pendingPlayer = router.navigate("player", { streamUrl: "https://example.test/a.m3u8" });
  await router.back({ skipHistory: true, skipConsume: true });
  assert.equal(router.getCurrent(), "home");

  playerGate.resolve(player);
  await pendingPlayer;
  assert.equal(router.getCurrent(), "home", "the canceled navigation must not open Player");
  assert.equal(player.mountCalls.length, 0);
  assert.equal(router.routes.player, player, "the loaded chunk stays cached for the next visit");
});
