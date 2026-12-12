import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { isLiveContinueWatchingItem } from "./liveContinueWatching.js";

const ROW_SELECTOR = ".home-row, .home-modern-row, .home-grid-section, .home-row-continue";
const LIFECYCLE_SELECTOR =
  ".home-main .content-poster, .home-main .home-poster-landscape-logo, .home-main .home-continue-bg";

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

const [source24, source30] = await Promise.all([
  readFile(
    new URL("./homeScreenMethods-24-schedule-home-lazy-image-hydration.js", import.meta.url),
    "utf8"
  ).then(stripModule),
  readFile(new URL("./homeScreenMethods-30-cleanup.js", import.meta.url), "utf8").then(stripModule)
]);

function createHydrationEnv({ evictMarginPx = 1600, rescale = false } = {}) {
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (cb) => cb(),
    cancelAnimationFrame: () => {},
    isLiveContinueWatchingItem,
    internals: {
      MODERN_HOME_CONSTANTS: {
        smartTvLazyHydrationDebounceMs: 0,
        verticalScrollSettlePollMs: 0
      },
      CW_DAYS_CAP: 30,
      HOME_LAZY_IMAGE_LIFECYCLE_SELECTOR: LIFECYCLE_SELECTOR,
      HOME_LAZY_IMAGE_ROW_SELECTOR: ROW_SELECTOR,
      HOME_LEGACY_LAZY_HYDRATION_DEBOUNCE_MS: 180,
      HOME_LEGACY_LAZY_HYDRATION_MAX_PER_FRAME: 2,
      Router: { getCurrent: () => "home" },
      getTvRuntimePerformanceProfile: () => ({ isTvRuntime: true }),
      isSeriesTypeForContinueWatching: () => false,
      isCompletedForContinueWatching: () => false,
      episodeKey: () => "",
      episodeSortKey: () => 0,
      buildNextUpSeedFromWatchedItem: () => null
    },
    rescaleHomeArtwork: () => Promise.resolve(null),
    releaseHomeArtwork: () => {},
    shouldRescaleHomeArtwork: () => rescale,
    getTvArtworkPixelRatio: () => 1,
    getHomeArtworkObjectFit: () => "cover",
    isRescalableArtworkFit: (fit) => fit === "cover" || fit === "fill",
    getArtworkEvictIdleMs: () => 0,
    getArtworkEvictMarginPx: () => evictMarginPx,
    getDeviceMemoryGb: () => 2
  });
  context.globalThis = context;
  context.innerWidth = 1920;
  context.innerHeight = 1080;
  context.document = { documentElement: { clientWidth: 1920, clientHeight: 1080 } };
  class HTMLElement {}
  class HTMLImageElement extends HTMLElement {}
  context.HTMLElement = HTMLElement;
  context.HTMLImageElement = HTMLImageElement;
  vm.runInContext(`${source24}\nglobalThis.api = createHomeScreenMethods24();`, context);
  return context;
}

function makeRowAndImage(
  context,
  { index, parked = false, top = 200, prehydrated = false, onMeasure = null }
) {
  const classes = new Set(["home-row", "home-modern-row", ...(parked ? ["home-row-parked"] : [])]);
  const row = new context.HTMLElement();
  row.isConnected = true;
  row.rowIndex = index;
  row.top = top;
  row.classList = {
    contains: (name) => classes.has(name),
    add: (name) => classes.add(name),
    remove: (name) => classes.delete(name)
  };
  row.querySelector = (sel) => (sel === ".home-track" ? {} : null);
  row.closest = (sel) => (sel === ROW_SELECTOR ? row : null);
  row.getBoundingClientRect = () => {
    onMeasure?.(row, classes.has("home-row-parked"));
    return {
      top: row.top,
      bottom: row.top + 320,
      left: 0,
      right: 1920,
      width: 1920,
      height: 320
    };
  };

  const img = new context.HTMLImageElement();
  const attrs = new Map();
  img.isConnected = true;
  img.dataset = prehydrated ? {} : { src: `https://art/row-${index}.jpg` };
  if (prehydrated) {
    attrs.set("src", `https://art/row-${index}.jpg`);
  }
  img.loading = "";
  img.decoding = "";
  img.classList = { contains: (name) => name === "content-poster" };
  img.closest = (sel) => (sel === ROW_SELECTOR ? row : null);
  img.getBoundingClientRect = () => ({
    top: row.top,
    bottom: row.top + 320,
    left: 120,
    right: 340,
    width: 220,
    height: 320
  });
  img.getAttribute = (name) => (attrs.has(name) ? attrs.get(name) : null);
  img.removeAttribute = (name) => {
    attrs.delete(name);
    if (name === "data-src") delete img.dataset.src;
  };
  Object.defineProperty(img, "src", {
    get: () => attrs.get("src") || "",
    set(value) {
      attrs.set("src", value);
    }
  });

  return { row, img };
}

test("hydrateHomeLazyImages skips parked rows, sets decoding=async, and eviction measures only hydrated rows", () => {
  const context = createHydrationEnv();
  let rowRectReads = 0;
  let parkedRectReads = 0;
  const rows = [];
  const images = [];
  const TOTAL_ROWS = 120;
  const UNPARKED_COUNT = 6;

  for (let i = 0; i < TOTAL_ROWS; i += 1) {
    const { row, img } = makeRowAndImage(context, {
      index: i,
      parked: i >= UNPARKED_COUNT,
      top: i < 3 ? 200 + i * 340 : 4000 + i * 340,
      onMeasure: (_row, isParked) => {
        rowRectReads += 1;
        if (isParked) {
          parkedRectReads += 1;
        }
      }
    });
    rows.push(row);
    images.push(img);
  }

  const viewport = {
    getBoundingClientRect: () => ({
      top: 0,
      bottom: 1080,
      left: 0,
      right: 1920,
      width: 1920,
      height: 1080
    })
  };
  const screen = Object.assign(Object.create(context.api), {
    container: {
      querySelector: (sel) => (sel === ".home-modern-rows-viewport" ? viewport : null),
      querySelectorAll: () => images.slice()
    },
    layoutMode: "modern",
    isPerformanceConstrained: () => false,
    isLegacyTvRuntime: () => false,
    isSidebarFocusActive: () => false,
    shouldUseImmediateFocusScroll: () => false,
    isModernHydrationScrollActive: () => false,
    scheduleHomeLazyImageEviction: () => {}
  });

  // 1. Hydration skips all 114 parked rows without measuring them.
  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  assert.equal(parkedRectReads, 0, "parked rows must never call getBoundingClientRect()");
  assert.ok(
    rowRectReads <= UNPARKED_COUNT,
    `expected <= ${UNPARKED_COUNT} row rect reads, got ${rowRectReads}`
  );
  assert.equal(screen.hydratedHomeLazyRows.size, 3, "only the 3 visible rows hydrated");
  for (let i = 0; i < 3; i += 1) {
    assert.equal(images[i].loading, "eager");
    assert.equal(images[i].decoding, "async", "hydrated images must set decoding = 'async'");
    assert.equal(images[i].src, `https://art/row-${i}.jpg`);
  }

  // 2. Eviction across 120 rows measures ONLY the 3 hydrated rows.
  rowRectReads = 0;
  rows[0].top = 9000;
  rows[1].top = 9400;
  const released = screen.evictDistantHomeLazyImages(null);
  assert.equal(released, 2, "both distant hydrated rows must be evicted");
  assert.equal(rowRectReads, 3, "eviction must measure only the 3 hydrated rows, not all 120");
  assert.equal(
    screen.hydratedHomeLazyRows.size,
    1,
    "evicted rows must be removed from hydratedHomeLazyRows"
  );

  // 3. Subsequent eviction measures only the 1 remaining hydrated row.
  rowRectReads = 0;
  assert.equal(screen.evictDistantHomeLazyImages(null), 0);
  assert.equal(rowRectReads, 1);

  // 4. releaseAllHomeLazyImages clears hydratedHomeLazyRows so subsequent eviction measures 0 rows.
  assert.equal(screen.releaseAllHomeLazyImages(), 1);
  assert.equal(screen.hydratedHomeLazyRows.size, 0);
  rowRectReads = 0;
  assert.equal(screen.evictDistantHomeLazyImages(null), 0);
  assert.equal(rowRectReads, 0);
});

test("hydratedHomeLazyRows and homeLazyImageEntriesByRow are own-property isolated across prototype-inheriting screens", () => {
  const context = createHydrationEnv();
  const basePair = makeRowAndImage(context, { index: 0, top: 200 });
  const childPair = makeRowAndImage(context, { index: 1, top: 200 });
  const viewport = {
    getBoundingClientRect: () => ({
      top: 0,
      bottom: 1080,
      left: 0,
      right: 1920,
      width: 1920,
      height: 1080
    })
  };

  const baseScreen = Object.assign(Object.create(context.api), {
    container: {
      querySelector: (sel) => (sel === ".home-modern-rows-viewport" ? viewport : null),
      querySelectorAll: () => [basePair.img]
    },
    layoutMode: "modern",
    isPerformanceConstrained: () => false,
    isLegacyTvRuntime: () => false,
    isSidebarFocusActive: () => false,
    shouldUseImmediateFocusScroll: () => false,
    isModernHydrationScrollActive: () => false,
    scheduleHomeLazyImageEviction: () => {}
  });
  baseScreen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  assert.equal(baseScreen.hydratedHomeLazyRows.size, 1);
  assert.equal(baseScreen.hydratedHomeLazyRows.has(basePair.row), true);

  // Child screen inherits from baseScreen via prototype chain (like FolderDetailScreen).
  const childScreen = Object.create(baseScreen);
  childScreen.container = {
    querySelector: (sel) => (sel === ".home-modern-rows-viewport" ? viewport : null),
    querySelectorAll: () => [childPair.img]
  };
  childScreen.lastHomeLazyImageHydrationAnchorRow = null;
  childScreen.assignHomeLazyImageSource(childPair.img, "https://art/child.jpg", 0, {
    row: childPair.row
  });

  assert.equal(Object.prototype.hasOwnProperty.call(childScreen, "hydratedHomeLazyRows"), true);
  assert.notEqual(childScreen.hydratedHomeLazyRows, baseScreen.hydratedHomeLazyRows);
  assert.equal(
    baseScreen.hydratedHomeLazyRows.has(childPair.row),
    false,
    "child hydration must not pollute prototype Set"
  );
  assert.equal(childScreen.hydratedHomeLazyRows.has(childPair.row), true);

  // Evicting on child must not touch baseScreen's Map or Set.
  childScreen.homeLazyImageHydrationIndex = [{ row: childPair.row, images: [childPair.img] }];
  childPair.row.top = 9000;
  assert.equal(childScreen.evictDistantHomeLazyImages(null), 1);
  assert.equal(
    Object.prototype.hasOwnProperty.call(childScreen, "homeLazyImageEntriesByRow"),
    true
  );
  assert.notEqual(childScreen.homeLazyImageEntriesByRow, baseScreen.homeLazyImageEntriesByRow);
  assert.equal(
    baseScreen.hydratedHomeLazyRows.has(basePair.row),
    true,
    "child eviction must not alter prototype hydrated set"
  );

  // releaseAllHomeLazyImages on child without own hydratedHomeLazyRows must not clear baseScreen's Set.
  const childWithoutOwnSet = Object.create(baseScreen);
  childWithoutOwnSet.container = { querySelectorAll: () => [] };
  childWithoutOwnSet.releaseAllHomeLazyImages();
  assert.equal(
    baseScreen.hydratedHomeLazyRows.size,
    1,
    "releaseAllHomeLazyImages must not clear inherited hydratedHomeLazyRows"
  );
});

test("buildHomeLazyImageHydrationIndex seeds pre-hydrated rows and cleanup resets lazy hydration caches", () => {
  const context = createHydrationEnv();
  const { row: preRow, img: preImg } = makeRowAndImage(context, {
    index: 0,
    top: 9000,
    prehydrated: true
  });
  const { img: pendingImg } = makeRowAndImage(context, { index: 1, top: 9400, prehydrated: false });

  const screen = Object.assign(Object.create(context.api), {
    container: { querySelectorAll: () => [preImg, pendingImg] }
  });
  screen.buildHomeLazyImageHydrationIndex();
  assert.equal(screen.hydratedHomeLazyRows.size, 1);
  assert.equal(screen.hydratedHomeLazyRows.has(preRow), true);
  assert.equal(screen.homeLazyImageEntriesByRow.get(preRow)?.images[0], preImg);
  assert.equal(screen.homeLazyImageEntriesIndexRef, screen.homeLazyImageHydrationIndex);

  // Eviction releases the pre-hydrated distant row without touching pending rows.
  assert.equal(screen.evictDistantHomeLazyImages(null), 1);
  assert.equal(screen.hydratedHomeLazyRows.size, 0);

  // Verify cleanup() in homeScreenMethods-30 clears the caches properly.
  const ctx30 = vm.createContext({
    console,
    clearTimeout,
    cancelAnimationFrame: () => {},
    resetHomeArtworkRescaler: () => {},
    resetHeroArtworkWorker: () => {},
    resetHeroLogoRescaleCache: () => {},
    isLiveContinueWatchingItem,
    internals: {
      Platform: { isTizen: () => false, isWebOS: () => false },
      ScreenUtils: { hide: () => {} }
    }
  });
  ctx30.globalThis = ctx30;
  vm.runInContext(`${source30}\nglobalThis.api30 = createHomeScreenMethods30();`, ctx30);

  const cleanupScreen = Object.assign(Object.create(ctx30.api30), {
    container: {
      childNodes: [],
      classList: { remove: () => {} },
      style: { removeProperty: () => {} }
    },
    homeLazyImageHydrationIndex: [{ row: preRow, images: [preImg] }],
    homeLazyImageEntriesByRow: new Map([[preRow, { row: preRow, images: [preImg] }]]),
    homeLazyImageEntriesIndexRef: [],
    hydratedHomeLazyRows: new Set([preRow]),
    destroyHomeHoldDialog: () => {},
    unlockHomeHoldFocus: () => {},
    cancelScheduledRender: () => {},
    endModernVerticalFastScroll: () => {},
    stopHeroRotation: () => {},
    teardownGridStickyHeader: () => {},
    teardownModernTrackScrollPagination: () => {},
    teardownContinueWatchingProgressiveRendering: () => {},
    persistCurrentFocusState: () => {},
    cancelInitialHomeLoadTimeout: () => {},
    cancelPendingHeroFocus: () => {},
    cancelFocusedPosterFlow: () => {},
    clearFocusedPosterFlowState: () => {},
    collapseFocusedPoster: () => {},
    clearHomeTrailerLayers: () => {},
    cancelPendingContinueWatchingEnter: () => {},
    cancelPendingContinueWatchingHold: () => {},
    cancelModernSidebarPillAutoCollapse: () => {},
    cancelModernCameraFollow: () => {},
    releaseAllHomeLazyImages: () => {}
  });
  cleanupScreen.cleanup({ discardPreservedDom: true });
  assert.equal(cleanupScreen.homeLazyImageHydrationIndex, null);
  assert.equal(cleanupScreen.homeLazyImageEntriesByRow, null);
  assert.equal(cleanupScreen.homeLazyImageEntriesIndexRef, null);
  assert.equal(cleanupScreen.hydratedHomeLazyRows, null);
});
