import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const focusSource = await readFile(
  new URL("./homeScreenMethods-18-focus-node.js", import.meta.url),
  "utf8"
);
const hydrationSource = await readFile(
  new URL("./homeScreenMethods-24-schedule-home-lazy-image-hydration.js", import.meta.url),
  "utf8"
);

const ROW_SELECTOR = ".home-modern-row, .home-row, .home-row-continue";
const LIFECYCLE_SELECTOR =
  ".home-main .content-poster, .home-main .home-poster-landscape-logo, .home-main .home-continue-bg";

const stripImportsAndExports = (source) =>
  source
    .replace(/^import [\s\S]*?";$/gm, "")
    .replace(/^import [^;]+;$/gm, "")
    .replace(/^export /gm, "");

function buildHarness({ legacy = false, constrained = true } = {}) {
  let nowMs = 1000;
  let timerSeq = 0;
  let rafSeq = 0;
  const timers = new Map();
  const rafs = new Map();

  class HTMLElement {}
  class HTMLImageElement extends HTMLElement {}

  const context = vm.createContext({
    HTMLElement,
    HTMLImageElement,
    Map,
    Set,
    WeakMap,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Math,
    Promise,
    Date: { now: () => nowMs },
    console,
    innerWidth: 1920,
    innerHeight: 1080,
    document: { documentElement: { clientWidth: 1920, clientHeight: 1080 } },
    setTimeout(fn, ms = 0) {
      const id = ++timerSeq;
      timers.set(id, { fn, at: nowMs + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    requestAnimationFrame(fn) {
      const id = ++rafSeq;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      rafs.delete(id);
    },
    getTvArtworkPixelRatio: () => 1,
    getArtworkEvictIdleMs: () => 0,
    getArtworkEvictMarginPx: () => 1600,
    getDeviceMemoryGb: () => 2,
    shouldRescaleHomeArtwork: () => false,
    getHomeArtworkObjectFit: () => "cover",
    isRescalableArtworkFit: () => true,
    rescaleHomeArtwork: () => Promise.resolve(null),
    releaseHomeArtwork: () => {},
    isHomeRowWindowSupported: () => false,
    supportsHomeGridRowWindow: () => false,
    HOME_LEGACY_ROW_WINDOW_SELECTOR: "",
    HOME_ROW_WINDOW_SELECTOR: "",
    createHomeRowWindow: () => null,
    chunkHomeGridCards: () => [],
    TraktSettingsStore: { get: () => ({}) },
    SimklRewatchMode: { OFF: "off" },
    SimklAuthService: { isAuthenticated: () => false },
    SimklSyncService: { getRewatchRuns: () => [] },
    applyRewatchRunPositions: (seeds) => seeds,
    isLiveContinueWatchingItem: () => false,
    internals: {
      HOME_PERF_DEBUG: false,
      homePerfNow: () => nowMs,
      logHomePerf: () => {},
      groupNodesByOffsetTop: () => [],
      MODERN_HOME_CONSTANTS: {
        verticalScrollSettlePollMs: 60,
        smartTvLazyHydrationDebounceMs: 240
      },
      HOME_LAZY_IMAGE_LIFECYCLE_SELECTOR: LIFECYCLE_SELECTOR,
      HOME_LAZY_IMAGE_ROW_SELECTOR: ROW_SELECTOR,
      HOME_LEGACY_LAZY_HYDRATION_DEBOUNCE_MS: 180,
      HOME_LEGACY_LAZY_HYDRATION_MAX_PER_FRAME: 2,
      Router: { getCurrent: () => "home" },
      getTvRuntimePerformanceProfile: () => ({
        isTvRuntime: true,
        isLegacyTvRuntime: legacy,
        isPerformanceConstrained: constrained
      }),
      isSeriesTypeForContinueWatching: () => false,
      isCompletedForContinueWatching: () => false,
      episodeKey: () => "",
      episodeSortKey: () => 0,
      buildNextUpSeedFromWatchedItem: () => null
    }
  });
  context.globalThis = context;
  vm.runInContext(
    `${stripImportsAndExports(focusSource)}\n${stripImportsAndExports(hydrationSource)}\nglobalThis.api = { ...createHomeScreenMethods18(), ...createHomeScreenMethods24() };`,
    context
  );

  const makeClassList = (initial = []) => {
    const values = new Set(initial);
    return {
      add: (v) => values.add(v),
      remove: (v) => values.delete(v),
      contains: (v) => values.has(v)
    };
  };

  const row = new HTMLElement();
  row.isConnected = true;
  row.classList = makeClassList(["home-modern-row"]);
  row.getBoundingClientRect = () => ({
    top: 520,
    bottom: 840,
    left: 0,
    right: 1920,
    width: 1920,
    height: 320
  });
  row.closest = (sel) => (sel === ROW_SELECTOR ? row : null);
  row.querySelector = (sel) => (sel === ".home-track" ? track : null);

  const track = new HTMLElement();
  track.isConnected = true;
  track.scrollLeft = 0;

  let viewportRectReads = 0;
  const viewport = new HTMLElement();
  viewport.isConnected = true;
  viewport.getBoundingClientRect = () => {
    viewportRectReads += 1;
    return { top: 520, bottom: 1080, left: 0, right: 1920, width: 1920, height: 560 };
  };

  const makeImg = (src, left) => {
    const img = new HTMLImageElement();
    const attrs = new Map();
    img.isConnected = true;
    img.dataset = { src };
    img.loading = "";
    img.classList = makeClassList(["content-poster"]);
    img.left = left;
    img.closest = (sel) => (sel === ROW_SELECTOR ? row : null);
    img.getBoundingClientRect = () => ({
      top: 520,
      bottom: 820,
      left: img.left,
      right: img.left + 400,
      width: 400,
      height: 300
    });
    img.getAttribute = (k) => (attrs.has(k) ? attrs.get(k) : null);
    img.removeAttribute = (k) => {
      attrs.delete(k);
      if (k === "data-src") delete img.dataset.src;
    };
    Object.defineProperty(img, "src", {
      get: () => attrs.get("src") || "",
      set: (v) => {
        attrs.set("src", v);
      }
    });
    return img;
  };

  const makeCard = (col, img) => {
    const card = new HTMLElement();
    card.isConnected = true;
    card.dataset = { navCol: String(col), navRow: "0", navRowKey: "movies" };
    card.classList = makeClassList(["home-content-card", "focusable"]);
    card.closest = (sel) => {
      if (sel === ROW_SELECTOR) return row;
      if (sel === ".home-track, .home-grid-track") return track;
      return null;
    };
    card.querySelector = (sel) => (sel.includes("data-src") && img?.dataset?.src ? img : null);
    return card;
  };

  const firstImg = makeImg("https://art/first.jpg", 104);
  const nextImg = makeImg("https://art/next.jpg", 2600);
  const card0 = makeCard(0, firstImg);
  const card1 = makeCard(1, nextImg);
  card0.classList.add("focused");

  let animatingX = false;
  let fullScans = 0;
  let current = card0;

  const screen = Object.assign(Object.create(context.api), {
    layoutMode: "modern",
    lastHomeInputAt: nowMs,
    container: {
      querySelector: (sel) => (sel === ".home-modern-rows-viewport" ? viewport : null),
      querySelectorAll(sel) {
        if (sel === LIFECYCLE_SELECTOR) {
          fullScans += 1;
          return [firstImg, nextImg];
        }
        return [];
      }
    },
    navModel: { rows: [[card0, card1]] },
    getCurrentFocusedNode: () => current,
    setCurrentFocusedNode: (node) => {
      current = node;
    },
    isPerformanceConstrained: () => constrained,
    isLegacyTvRuntime: () => legacy,
    isSidebarFocusActive: () => false,
    shouldUseImmediateFocusScroll: () => constrained,
    isModernHydrationScrollActive: () => false,
    isScrollAnimationActive: (node, axis) => animatingX && node === track && axis === "x",
    refreshPendingHomeTrailerCleanup: () => {},
    getExpandedPosterScrollAdjustments: () => ({ horizontal: 0, vertical: 0 }),
    focusWithoutAutoScroll: () => {},
    isCollectionFolderNode: () => false,
    setSidebarExpanded: () => {},
    isMainNode: () => true,
    isSidebarNode: () => false,
    rememberMainRowFocus: () => {},
    shouldDeferContinueWatchingFocusEffects: () => false,
    scheduleModernCameraFollow: () => false,
    getMainFocusAnchor: () => row,
    ensureTrackHorizontalVisibility: () => {},
    ensureMainVerticalVisibility: () => {},
    scheduleModernTrackPaginationForFocus: () => {},
    ensureContinueWatchingRenderAhead: () => {},
    scheduleModernHeroUpdate: () => {},
    scheduleFocusedPosterFlow: () => {}
  });

  const advance = (ms) => {
    const end = nowMs + ms;
    while (nowMs < end) {
      nowMs = Math.min(end, nowMs + 16);
      const due = Array.from(timers.entries()).filter(([, entry]) => entry.at <= nowMs);
      due.forEach(([id, entry]) => {
        timers.delete(id);
        entry.fn();
      });
      const frameCallbacks = Array.from(rafs.values());
      rafs.clear();
      frameCallbacks.forEach((cb) => cb(nowMs));
    }
  };

  return {
    screen,
    row,
    track,
    card0,
    card1,
    firstImg,
    nextImg,
    advance,
    setAnimatingX: (value) => {
      animatingX = value;
    },
    setInputNow: () => {
      screen.lastHomeInputAt = nowMs;
    },
    getFullScans: () => fullScans,
    getViewportRectReads: () => viewportRectReads,
    resetCounters: () => {
      fullScans = 0;
      viewportRectReads = 0;
    }
  };
}

test("constrained Modern Home defers horizontal hydration and keeps deferred refreshIndex behind settle", () => {
  const h = buildHarness({ legacy: false, constrained: true });
  h.screen.hydrateHomeLazyImages(h.card0, { forceFullScan: true, refreshIndex: true });
  h.advance(16);
  assert.equal(h.firstImg.src, "https://art/first.jpg");
  assert.equal(h.nextImg.src, "");
  h.resetCounters();

  // Simulate a deferred full index refresh queued during scrolling (e.g. pagination).
  h.setAnimatingX(true);
  h.nextImg.left = 1400;
  h.screen.scheduleHomeLazyImageHydration(h.card0, {
    refreshIndex: true,
    viewportChanged: true,
    deferUntilVerticalSettle: true
  });

  // Next horizontal D-pad move on a constrained non-legacy TV must stay behind settle.
  h.setInputNow();
  assert.equal(h.screen.focusNode(h.card0, h.card1, "right"), true);
  h.advance(64);

  assert.equal(
    h.getViewportRectReads(),
    0,
    "must not measure viewport geometry mid-scroll on constrained horizontal moves"
  );
  assert.equal(h.getFullScans(), 0, "must not cancel a deferred index refresh mid-scroll");
  assert.equal(h.nextImg.src, "", "incoming poster waits until horizontal animation settles");

  // Even after the initial timer fires, keep waiting while the track tween is still active.
  h.advance(250);
  assert.equal(h.getFullScans(), 0);
  assert.equal(h.nextImg.src, "");

  // Once the tween finishes and input is quiet, the single coalesced pass runs.
  h.setAnimatingX(false);
  h.advance(100);
  assert.equal(h.getFullScans(), 1);
  assert.equal(h.nextImg.src, "https://art/next.jpg");
});

test("legacy TV runtimes keep focusedRowOnly horizontal hydration without deferral", () => {
  const h = buildHarness({ legacy: true, constrained: true });
  const calls = [];
  h.screen.scheduleHomeLazyImageHydration = (target, opts) => calls.push({ target, opts });

  assert.equal(h.screen.focusNode(h.card0, h.card1, "right"), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.deferUntilVerticalSettle, false);
  assert.equal(calls[0].opts.focusedRowOnly, true);
});
