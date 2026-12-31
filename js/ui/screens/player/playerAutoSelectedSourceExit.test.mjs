import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

const [stream10Source, player21Source] = await Promise.all([
  readFile(new URL("../stream/streamScreenMethods-10-play-stream.js", import.meta.url), "utf8"),
  readFile(
    new URL("./playerScreenMethods-21-resolve-next-episode-info.js", import.meta.url),
    "utf8"
  )
]);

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
    Promise,
    setTimeout,
    clearTimeout,
    ...globals
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(`${stripModule(source)}\nglobalThis.__factory = ${factoryName};`, sandbox);
  return sandbox.__factory;
}

const stream = { id: "stream-1", url: "https://example.com/1.mkv", addonName: "Addon" };

function createStreamScreen({ autoSelected = false, navigationCalls = [] } = {}) {
  const internals = {
    Router: {
      getCurrent: () => "stream",
      navigate: (route, params, options) => {
        navigationCalls.push({ route, params, options });
      }
    },
    streamRepository: { setLocalPluginSearchPaused() {} },
    watchProgressRepository: { getResumeByContentId: async () => null },
    isWatchProgressInProgress: () => false,
    STREAM_DPAD_REPEAT_THROTTLE_MS: 120,
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
    getDpadDirection: () => null,
    isBackEvent: () => false,
    normalizeType: (type) => String(type || "movie").toLowerCase(),
    DirectDebridResolver: {
      isTorrentStream: () => false,
      canResolveStream: () => false
    },
    WebOsEngineFsResolver: { supportsP2p: () => false },
    TizenStreamingServerResolver: { supportsP2p: () => false },
    TorrentSettingsStore: {
      get: () => ({ p2pEnabled: false }),
      setP2pEnabled() {}
    },
    NuvioDialog: class {},
    t: (key, _params, fallback) => fallback || key
  };
  const screen = {
    ...loadFactory(stream10Source, "createStreamScreenMethods10", internals, {
      activeStreamLinkProfile: () => "profile",
      PlayerController: { mayNeedWebOsAudioConversion: () => false },
      SimklAuthService: { isAuthenticated: () => false },
      SimklSyncService: {},
      SimklRewatchConsent: {},
      activeRewatchSessionId: () => null,
      isSimklRewatchPlanEligible: () => false,
      shouldAskToStartSimklRewatch: () => false,
      SimklRewatchMode: { OFF: "OFF", SEMI_AUTOMATIC: "SEMI_AUTOMATIC" },
      TraktSettingsStore: { get: () => ({}) }
    })(),
    loadToken: 1,
    params: {
      itemId: "tt100",
      itemType: "movie",
      itemTitle: "Movie",
      videoId: "tt100",
      streamRouteParams: { itemId: "tt100", itemType: "movie" }
    },
    cancelAutoPlaySelectionWait() {},
    getFilteredStreams: () => [stream],
    getBackdropUrl: () => ""
  };
  return { screen, navigationCalls, autoSelected };
}

test("auto-selected playback leaves the Stream entry out of the back stack", async () => {
  const { screen, navigationCalls } = createStreamScreen({ autoSelected: true });
  await screen.playStream(stream.id, { autoSelected: true });

  assert.equal(navigationCalls.length, 1);
  const [{ route, params, options }] = navigationCalls;
  assert.equal(route, "player");
  assert.equal(params.returnToStreamOnBack, false);
  assert.equal(params.autoPlayNav, true);
  assert.deepEqual({ ...options }, { dropCurrentRoute: true, replaceHistory: true });
});

test("a source picked by the user keeps the Stream entry for Back", async () => {
  const { screen, navigationCalls } = createStreamScreen();
  await screen.playStream(stream.id);

  assert.equal(navigationCalls.length, 1);
  const [{ route, params, options }] = navigationCalls;
  assert.equal(route, "player");
  assert.equal(params.returnToStreamOnBack, true);
  assert.equal(params.autoPlayNav, false);
  assert.equal(options, undefined);
});

function createPlayerScreen({
  autoPlayNav = true,
  returnToStreamOnBack = false,
  itemType = "movie",
  streamRouteParams = null,
  navigationCalls = []
} = {}) {
  const internals = {
    PlayerController: { stop() {}, video: null },
    Router: {
      popToExistingRoute: () => false,
      navigate: (route, params, options) => {
        navigationCalls.push({ route, params, options });
        return Promise.resolve();
      },
      back() {}
    },
    TrackingScrobbleService: { isEnabled: () => false, stop() {}, cancel() {} },
    streamRepository: { setLocalPluginSearchPaused() {} },
    ENGINEFS_NAVIGATION_CLEANUP_GRACE_MS: 5000,
    normalizeItemType: (type) => String(type || "movie").toLowerCase(),
    isSeriesItemType: (type) => type === "series" || type === "tv"
  };
  const methods = loadFactory(player21Source, "createPlayerScreenMethods21", internals)();
  return {
    ...methods,
    params: { itemId: "tt100", itemType, autoPlayNav, returnToStreamOnBack, streamRouteParams },
    playerBackNavigationInProgress: false,
    playerFallbackNavigationInFlight: false,
    releaseCurrentEngineFsStreamBestEffort() {},
    stopTrackingBeforeTeardown() {},
    buildReturnStreamRouteParamsFromPlayer: () => ({ itemId: "tt100", itemType, videoId: "tt100" }),
    buildDetailRouteParamsFromPlayer: () => ({ itemId: "tt100", itemType, fallbackTitle: "Movie" })
  };
}

test("Back after auto-selected playback reaches the origin screen, not the source list", () => {
  const navigationCalls = [];
  const screen = createPlayerScreen({ navigationCalls });

  assert.equal(screen.navigateBackToStreamScreen(), true);
  assert.equal(navigationCalls.length, 1);
  const [{ route }] = navigationCalls;
  assert.equal(route, "detail");
});

test("a failed auto-selected source reopens the source list in manual mode", () => {
  const navigationCalls = [];
  const screen = createPlayerScreen({ navigationCalls });

  assert.equal(screen.navigateBackToStreamScreen({ forceSourceList: true }), true);
  assert.equal(navigationCalls.length, 1);
  const [{ route, params, options }] = navigationCalls;
  assert.equal(route, "stream");
  assert.equal(params.manualSelection, true);
  assert.equal(params.itemId, "tt100");
  assert.deepEqual(
    { ...options },
    {
      skipStackPush: true,
      replaceHistory: true,
      isBackNavigation: true,
      dropCurrentRoute: true
    }
  );
});

test("a failed manually picked source still returns to the existing source list", () => {
  const navigationCalls = [];
  const screen = createPlayerScreen({
    autoPlayNav: false,
    returnToStreamOnBack: true,
    navigationCalls
  });

  assert.equal(screen.navigateBackToStreamScreen({ forceSourceList: true }), true);
  assert.equal(navigationCalls.length, 1);
  const [{ route, params }] = navigationCalls;
  assert.equal(route, "stream");
  assert.equal(params.manualSelection, undefined);
});

test("Back from an auto-played Continue Watching movie returns Home", () => {
  const navigationCalls = [];
  const screen = createPlayerScreen({
    navigationCalls,
    streamRouteParams: { continueWatchingBackHome: true }
  });

  assert.equal(screen.navigateBackToStreamScreen(), true);
  assert.equal(navigationCalls.length, 1);
  assert.equal(navigationCalls[0].route, "home");
});

test("Back from an auto-played Continue Watching episode returns its Detail", () => {
  const navigationCalls = [];
  const screen = createPlayerScreen({
    navigationCalls,
    itemType: "series",
    streamRouteParams: { continueWatchingBackHome: true }
  });

  assert.equal(screen.navigateBackToStreamScreen(), true);
  assert.equal(navigationCalls.length, 1);
  assert.equal(navigationCalls[0].route, "detail");
});

test("a failed auto-selected Continue Watching movie still reopens the source list", () => {
  const navigationCalls = [];
  const screen = createPlayerScreen({
    navigationCalls,
    streamRouteParams: { continueWatchingBackHome: true }
  });

  assert.equal(screen.navigateBackToStreamScreen({ forceSourceList: true }), true);
  assert.equal(navigationCalls.length, 1);
  assert.equal(navigationCalls[0].route, "stream");
  assert.equal(navigationCalls[0].params.manualSelection, true);
});
