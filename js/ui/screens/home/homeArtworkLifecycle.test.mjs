import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { isLiveContinueWatchingItem } from "./liveContinueWatching.js";

// homeScreenMethods-24 reaches the whole app through homeScreenContext, so the
// methods are evaluated against stubs the way the other home tests do it. The
// point is to drive the real hydration and eviction code, not a copy of it.
const source = await readFile(
  new URL("./homeScreenMethods-24-schedule-home-lazy-image-hydration.js", import.meta.url),
  "utf8"
);

const ROW_SELECTOR = ".home-row, .home-modern-row, .home-grid-section, .home-row-continue";
const LIFECYCLE_SELECTOR =
  ".home-main .content-poster, .home-main .home-poster-landscape-logo, .home-main .home-continue-bg";

function buildHome({ rescale = null, tv = true, route = "home", constants = {} } = {}) {
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (callback) => callback(),
    isLiveContinueWatchingItem,
    internals: {
      MODERN_HOME_CONSTANTS: {
        smartTvLazyHydrationDebounceMs: 0,
        verticalScrollSettlePollMs: 0,
        ...constants
      },
      CW_DAYS_CAP: 30,
      HOME_LAZY_IMAGE_LIFECYCLE_SELECTOR: LIFECYCLE_SELECTOR,
      HOME_LAZY_IMAGE_ROW_SELECTOR: ROW_SELECTOR,
      HOME_LEGACY_LAZY_HYDRATION_DEBOUNCE_MS: 180,
      HOME_LEGACY_LAZY_HYDRATION_MAX_PER_FRAME: 2,
      Router: { getCurrent: () => route },
      getTvRuntimePerformanceProfile: () => ({ isTvRuntime: tv }),
      isSeriesTypeForContinueWatching: () => false,
      isCompletedForContinueWatching: () => false,
      episodeKey: () => "",
      episodeSortKey: () => 0,
      buildNextUpSeedFromWatchedItem: () => null
    },
    rescaleHomeArtwork: rescale?.rescale || (() => Promise.resolve(null)),
    releaseHomeArtwork: rescale?.release || (() => {}),
    shouldRescaleHomeArtwork: rescale?.enabled || (() => false),
    getTvArtworkPixelRatio: () => 1,
    getHomeArtworkObjectFit: rescale?.fit || (() => "cover"),
    isRescalableArtworkFit: (fit) => fit === "cover" || fit === "fill",
    getArtworkEvictIdleMs: () => 0,
    getArtworkEvictMarginPx: () => 1600,
    getDeviceMemoryGb: () => 0
  });
  context.globalThis = context;
  context.innerWidth = 1920;
  context.innerHeight = 1080;
  context.document = { documentElement: { clientWidth: 1920, clientHeight: 1080 } };
  class HTMLElement {}
  class HTMLImageElement extends HTMLElement {}
  context.HTMLElement = HTMLElement;
  context.HTMLImageElement = HTMLImageElement;
  vm.runInContext(
    source
      .replace(/^import [\s\S]*?";$/m, "")
      .replace(/^import [^;]+;$/gm, "")
      .replace(/^export /gm, "") + "\nglobalThis.api = createHomeScreenMethods24();",
    context
  );
  return context;
}

function makeRow(context, { top }) {
  const row = new context.HTMLElement();
  row.isConnected = true;
  row.top = top;
  row.getBoundingClientRect = () => ({
    top: row.top,
    bottom: row.top + 338,
    left: 0,
    right: 1920,
    width: 1920,
    height: 338
  });
  row.closest = (selector) => (selector === ROW_SELECTOR ? row : null);
  return row;
}

function makeImage(context, { row, src, left = 0, className = "content-poster" }) {
  const image = new context.HTMLImageElement();
  const attributes = new Map();
  image.isConnected = true;
  image.dataset = { src };
  image.loading = "";
  const classes = new Set([className]);
  image.classList = {
    contains: (name) => classes.has(name),
    add: (name) => classes.add(name),
    remove: (name) => classes.delete(name)
  };
  image.closest = (selector) => (selector === ROW_SELECTOR ? row : null);
  image.getBoundingClientRect = () => ({
    top: row.top,
    bottom: row.top + 338,
    left,
    right: left + 220,
    width: 220,
    height: 338
  });
  image.getAttribute = (name) => (attributes.has(name) ? attributes.get(name) : null);
  image.hasAttribute = (name) => attributes.has(name);
  image.removeAttribute = (name) => {
    attributes.delete(name);
    if (name === "data-src") {
      delete image.dataset.src;
    }
  };
  Object.defineProperty(image, "src", {
    get: () => attributes.get("src") || "",
    set(value) {
      attributes.set("src", value);
    }
  });
  const listeners = new Map();
  image.addEventListener = (type, fn, options = {}) => {
    const list = listeners.get(type) || [];
    list.push({ fn, once: Boolean(options?.once) });
    listeners.set(type, list);
  };
  image.removeEventListener = (type, fn) => {
    const list = listeners.get(type) || [];
    listeners.set(
      type,
      list.filter((entry) => entry.fn !== fn)
    );
  };
  image.dispatchEvent = (type) => {
    const list = (listeners.get(type) || []).slice();
    list.forEach((entry) => {
      if (entry.once) {
        image.removeEventListener(type, entry.fn);
      }
      entry.fn({ type, target: image });
    });
  };
  return image;
}

function makeScreen(context, { rows, images }) {
  const container = {
    getBoundingClientRect: () => ({
      top: 0,
      bottom: 1080,
      left: 0,
      right: 1920,
      width: 1920,
      height: 1080
    }),
    querySelector: () => null,
    querySelectorAll: (selector) => {
      // Narrowing the query to [data-src] is the defect this file guards, so
      // make the fake refuse it rather than quietly answer.
      assert.equal(
        selector,
        LIFECYCLE_SELECTOR,
        "home artwork must be indexed in every lifecycle state"
      );
      return images.slice();
    }
  };
  return Object.assign(Object.create(context.api), {
    container,
    rows,
    homeLazyImageHydrationIndex: null,
    lastHomeLazyImageHydrationAnchorRow: null,
    isPerformanceConstrained: () => false,
    isLegacyTvRuntime: () => false,
    isSidebarFocusActive: () => false,
    shouldUseImmediateFocusScroll: () => false,
    isModernVerticalScrollActive: () => false,
    isModernHydrationScrollActive: () => false,
    getCurrentFocusedNode: () => null
  });
}

test("eviction still finds artwork after a later hydration pass", () => {
  const context = buildHome();
  const near = makeRow(context, { top: 100 });
  const images = [makeImage(context, { row: near, src: "https://art/a.jpg" })];
  const screen = makeScreen(context, { rows: [near], images });

  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  assert.equal(images[0].src, "https://art/a.jpg", "first pass loads the poster");
  assert.equal(images[0].dataset.src, undefined, "a loaded poster no longer carries data-src");

  // The pass that used to break eviction: the index is walked again while the
  // poster is loaded, which is when the filter dropped it for good.
  screen.hydrateHomeLazyImages(null, { forceFullScan: true });

  near.top = 9000;
  const released = screen.evictDistantHomeLazyImages(null);
  assert.equal(released, 1, "a loaded poster far from the viewport must be released");
  assert.equal(images[0].getAttribute("src"), null);
  assert.equal(
    images[0].dataset.src,
    "https://art/a.jpg",
    "the original url goes back into data-src"
  );
});

test("constrained non-legacy hydration uses the paced commit queue", () => {
  const context = buildHome();
  const row = makeRow(context, { top: 100 });
  const images = [
    makeImage(context, { row, src: "https://art/a.jpg" }),
    makeImage(context, { row, src: "https://art/b.jpg" }),
    makeImage(context, { row, src: "https://art/c.jpg" })
  ];
  const screen = makeScreen(context, { rows: [row], images });
  let committed = 0;
  screen.isPerformanceConstrained = () => true;
  screen.commitHomeLazyImageSources = (queued) => {
    committed = queued.length;
  };

  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });

  assert.equal(committed, 3, "constrained hydration must go through the paced commit queue");
});

test("bounded TV tracks skip posters behind the left margin and queue them on return", () => {
  const context = buildHome();
  const row = makeRow(context, { top: 100 });
  row.querySelector = (selector) => (selector === ".home-track" ? {} : null);
  // A 220px poster at -700 ends exactly on the settled 480px prefetch boundary.
  const images = [-940, -700, 20].map((left, index) =>
    makeImage(context, { row, left, src: `https://art/${index}.jpg` })
  );
  const screen = makeScreen(context, { rows: [row], images });
  screen.isPerformanceConstrained = () => true;
  let queued = [];
  screen.commitHomeLazyImageSources = (entries) => {
    queued = Array.from(entries, ({ src }) => src);
  };

  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  assert.deepEqual(queued, ["https://art/1.jpg", "https://art/2.jpg"]);
  assert.equal(images[0].dataset.src, "https://art/0.jpg");

  for (const image of images) {
    const rect = image.getBoundingClientRect();
    image.getBoundingClientRect = () => ({
      ...rect,
      left: rect.left + 960,
      right: rect.right + 960
    });
  }
  queued = [];
  screen.hydrateHomeLazyImages(null, { forceFullScan: true });
  assert.ok(queued.includes("https://art/0.jpg"));
});

test("eviction reads every row before releasing artwork", () => {
  const context = buildHome();
  const first = makeRow(context, { top: 100 });
  const second = makeRow(context, { top: 500 });
  const images = [
    makeImage(context, { row: first, src: "https://art/a.jpg" }),
    makeImage(context, { row: second, src: "https://art/b.jpg" })
  ];
  const screen = makeScreen(context, { rows: [first, second], images });
  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });

  first.top = 9000;
  second.top = 9500;
  const order = [];
  [first, second].forEach((row, index) => {
    const original = row.getBoundingClientRect.bind(row);
    row.getBoundingClientRect = () => {
      order.push(`rect:${index}`);
      return original();
    };
  });
  screen.releaseHomeLazyImage = () => {
    order.push("release");
    return true;
  };

  assert.equal(screen.evictDistantHomeLazyImages(null), 2);
  assert.deepEqual(order.slice(0, 2).sort(), ["rect:0", "rect:1"]);
  assert.ok(order.slice(2).every((entry) => entry === "release"));
});

test("classic home hydrates only near the screen when its main container spans every row", () => {
  const context = buildHome();
  const near = makeRow(context, { top: 100 });
  const distant = makeRow(context, { top: 9000 });
  const images = [
    makeImage(context, { row: near, src: "https://art/near.jpg" }),
    makeImage(context, { row: distant, src: "https://art/far.jpg" })
  ];
  const screen = makeScreen(context, { rows: [near, distant], images });
  screen.container.getBoundingClientRect = () => ({ top: 0, bottom: 25000, left: 0, right: 1920 });
  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  assert.equal(images[0].src, "https://art/near.jpg");
  assert.equal(images[1].src, "");
  assert.equal(images[1].dataset.src, "https://art/far.jpg");
});

test("browser and folder detail do not evict images through the Home lifecycle", () => {
  for (const options of [{ tv: false }, { route: "folderDetail" }]) {
    const context = buildHome(options);
    const row = makeRow(context, { top: 9000 });
    const image = makeImage(context, { row, src: "https://art/a.jpg" });
    image.src = image.dataset.src;
    delete image.dataset.src;
    const screen = makeScreen(context, { rows: [row], images: [image] });
    screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
    assert.equal(image.src, "https://art/a.jpg");
  }
});

test("sidebar focus does not start a Home artwork pass", () => {
  const context = buildHome();
  const row = makeRow(context, { top: 100 });
  const images = [makeImage(context, { row, src: "https://art/g.jpg" })];
  const screen = makeScreen(context, { rows: [row], images });
  screen.isSidebarFocusActive = () => true;

  screen.scheduleHomeLazyImageHydration(row, { refreshIndex: true });
  assert.equal(images[0].src, "", "opening the menu must not hydrate posters behind it");

  // A frame queued before the sidebar took focus must also be dropped.
  screen.hydrateHomeLazyImages(row, { forceFullScan: true, refreshIndex: true });
  assert.equal(images[0].src, "");
  assert.equal(images[0].dataset.src, "https://art/g.jpg");

  // The dropped pass keeps its pending full scan/index refresh for the return.
  screen.isSidebarFocusActive = () => false;
  screen.scheduleHomeLazyImageHydration(row);
  assert.equal(images[0].src, "https://art/g.jpg");
});

test("animated vertical navigation waits for the camera to settle before hydrating", async () => {
  const context = buildHome({ constants: { verticalScrollSettlePollMs: 5 } });
  const row = makeRow(context, { top: 100 });
  const images = [makeImage(context, { row, src: "https://art/settle.jpg" })];
  const screen = makeScreen(context, { rows: [row], images });
  screen.layoutMode = "modern";
  let scrolling = true;
  screen.isModernVerticalScrollActive = () => scrolling;
  screen.isModernHydrationScrollActive = () => scrolling;

  screen.scheduleHomeLazyImageHydration(row, { deferUntilVerticalSettle: true });
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(images[0].src, "", "poster work must not start while the camera is moving");

  scrolling = false;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(images[0].src, "https://art/settle.jpg");
});

test("a released and rehydrated poster rejects the earlier request even when the URL is unchanged", async () => {
  const resolvers = [];
  const released = [];
  const context = buildHome({
    rescale: {
      enabled: () => true,
      rescale: () => new Promise((resolve) => resolvers.push(resolve)),
      release: (url) => released.push(url)
    }
  });
  const row = makeRow(context, { top: 100 });
  const image = makeImage(context, { row, src: "https://art/a.jpg" });
  const screen = makeScreen(context, { rows: [row], images: [image] });
  screen.assignHomeLazyImageSource(image, image.dataset.src);
  screen.releaseHomeLazyImage(image);
  screen.assignHomeLazyImageSource(image, image.dataset.src);
  resolvers[0]("blob:old");
  await Promise.resolve();
  assert.equal(image.src, "");
  assert.deepEqual(released, ["", "blob:old"]);
  resolvers[1]("blob:new");
  await Promise.resolve();
  assert.equal(image.src, "blob:new");
});

test("rebuilding the index keeps artwork that has already loaded", () => {
  const context = buildHome();
  const row = makeRow(context, { top: 100 });
  const images = [makeImage(context, { row, src: "https://art/b.jpg" })];
  const screen = makeScreen(context, { rows: [row], images });

  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  // A new catalog mounting forces a rebuild while earlier rows are loaded.
  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });

  row.top = 9000;
  assert.equal(screen.evictDistantHomeLazyImages(null), 1);
});

test("a poster closer than the evict margin is left alone", () => {
  const context = buildHome();
  const row = makeRow(context, { top: 100 });
  const images = [makeImage(context, { row, src: "https://art/c.jpg" })];
  const screen = makeScreen(context, { rows: [row], images });

  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  row.top = 1080 + 1500;
  assert.equal(screen.evictDistantHomeLazyImages(null), 0, "1500px is inside the 1600px margin");
  assert.equal(images[0].src, "https://art/c.jpg");
});

test("teardown hands every rescaled poster back to its original url", () => {
  const released = [];
  const context = buildHome({
    rescale: {
      enabled: () => true,
      rescale: () => Promise.resolve("blob:rescaled-1"),
      release: (url) => released.push(url)
    }
  });
  const row = makeRow(context, { top: 100 });
  const images = [makeImage(context, { row, src: "https://art/d.jpg" })];
  const screen = makeScreen(context, { rows: [row], images });

  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  return Promise.resolve().then(() => {
    assert.equal(images[0].src, "blob:rescaled-1");
    // Cleanup drops the index before the rescaler is reset, so the sweep has
    // to work off the document.
    screen.homeLazyImageHydrationIndex = null;
    assert.equal(screen.releaseAllHomeLazyImages(), 1);
    assert.deepEqual(
      released,
      ["blob:rescaled-1"],
      "the blob url is handed back, not revoked underneath the card"
    );
    assert.equal(images[0].dataset.src, "https://art/d.jpg");
    assert.equal(images[0].getAttribute("src"), null);
  });
});

test("a poster the stylesheet does not crop or stretch is never rescaled", () => {
  const asked = [];
  const context = buildHome({
    rescale: {
      enabled: () => true,
      fit: () => "contain",
      rescale: (url, options) => {
        asked.push({ url, ...options });
        return Promise.resolve("blob:should-not-happen");
      }
    }
  });
  const row = makeRow(context, { top: 100 });
  const images = [makeImage(context, { row, src: "https://art/e.png" })];
  const screen = makeScreen(context, { rows: [row], images });

  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  assert.deepEqual(asked, [], "object-fit: contain must load untouched");
  assert.equal(images[0].src, "https://art/e.png");
});

test("the stylesheet's own object-fit reaches the rescaler", () => {
  const asked = [];
  const context = buildHome({
    rescale: {
      enabled: () => true,
      fit: () => "fill",
      rescale: (url, options) => {
        asked.push({ url, ...options });
        return Promise.resolve(null);
      }
    }
  });
  const row = makeRow(context, { top: 100 });
  const images = [makeImage(context, { row, src: "https://art/f.jpg" })];
  const screen = makeScreen(context, { rows: [row], images });

  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  assert.equal(asked.length, 1);
  assert.equal(
    asked[0].fit,
    "fill",
    "a collection poster stretches, so it must not be asked for a crop"
  );
  assert.equal(asked[0].width, 220);
  assert.equal(asked[0].height, 338);
});

test("continue watching card backdrops rescale and release on eviction", async () => {
  const asked = [];
  const released = [];
  const context = buildHome({
    rescale: {
      enabled: () => true,
      fit: () => "cover",
      rescale: (url, options) => {
        asked.push({ url, ...options });
        return Promise.resolve("blob:cw-rescaled-1");
      },
      release: (url) => released.push(url)
    }
  });
  const row = makeRow(context, { top: 100 });
  const cwImage = makeImage(context, {
    row,
    src: "https://art/cw-backdrop.jpg",
    className: "home-continue-bg"
  });
  const screen = makeScreen(context, { rows: [row], images: [cwImage] });

  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  await Promise.resolve();
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url, "https://art/cw-backdrop.jpg");
  assert.equal(cwImage.src, "blob:cw-rescaled-1");
  assert.equal(cwImage.dataset.originalSrc, "https://art/cw-backdrop.jpg");

  row.top = 9000;
  assert.equal(screen.evictDistantHomeLazyImages(null), 1);
  assert.deepEqual(released, ["blob:cw-rescaled-1"]);
  assert.equal(cwImage.dataset.src, "https://art/cw-backdrop.jpg");
  assert.equal(cwImage.getAttribute("src"), null);
});

test("TV continue watching cards defer their backdrop to the artwork pass", async () => {
  const previousPlatform = globalThis.__NUVIO_PLATFORM__;
  const { Platform } = await import("../../../platform/index.js");
  globalThis.__NUVIO_PLATFORM__ = "tizen";
  Platform.current = null;
  try {
    const { renderContinueWatchingCard } =
      await import("./homeScreenHelpers-12-build-hero-indicators.js");
    const card = renderContinueWatchingCard(
      { contentId: "tt1", contentType: "series", title: "Show", poster: "https://art/poster.jpg" },
      0,
      { rowKey: "continue_watching", navIndex: 0, posterSettings: {} }
    );
    assert.match(card, /class="home-continue-bg"[^>]*data-src="https:\/\/art\/poster\.jpg"/);
    assert.doesNotMatch(card, /class="home-continue-bg"[^>]* src=/);
  } finally {
    globalThis.__NUVIO_PLATFORM__ = previousPlatform;
    Platform.current = null;
  }
});

test("lazy hydration completes all rescaler geometry reads before mutating image loading attributes", () => {
  const events = [];
  const context = buildHome({
    tv: true,
    rescale: {
      enabled: () => true,
      fit: () => {
        events.push("read:fit");
        return "cover";
      },
      rescale: () => Promise.resolve(null)
    }
  });
  const row = makeRow(context, { top: 100 });
  const images = [
    makeImage(context, { row, src: "https://art/one.jpg", left: 0 }),
    makeImage(context, { row, src: "https://art/two.jpg", left: 260 })
  ];
  images.forEach((image) => {
    const origRect = image.getBoundingClientRect;
    image.getBoundingClientRect = () => {
      events.push("read:rect");
      return origRect();
    };
    const origRemove = image.removeAttribute;
    image.removeAttribute = (name) => {
      events.push(`write:removeAttribute:${name}`);
      origRemove(name);
    };
  });

  const screen = makeScreen(context, { rows: [row], images });
  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });

  const firstWriteIdx = events.findIndex((entry) => entry.startsWith("write:"));
  const lastReadIdx = events.reduce(
    (last, entry, idx) => (entry.startsWith("read:") ? idx : last),
    -1
  );
  assert.ok(firstWriteIdx > 0, "hydration must read geometry before writing attributes");
  assert.ok(
    lastReadIdx < firstWriteIdx,
    "all rect and fit reads must precede DOM attribute mutations"
  );
});

test("a viewport scroll pass hydrates visible rows outside the focused row", () => {
  const context = buildHome();
  const focusedRow = makeRow(context, { top: 100 });
  const secondRow = makeRow(context, { top: 500 });
  const focusedImage = makeImage(context, { row: focusedRow, src: "https://art/focused.jpg" });
  focusedImage.removeAttribute("data-src");
  focusedImage.src = "https://art/focused.jpg";
  const secondImage = makeImage(context, { row: secondRow, src: "https://art/second.jpg" });
  const screen = makeScreen(context, {
    rows: [focusedRow, secondRow],
    images: [focusedImage, secondImage]
  });
  screen.homeLazyImageHydrationIndex = screen.buildHomeLazyImageHydrationIndex();
  screen.lastHomeLazyImageHydrationAnchorRow = focusedRow;
  screen.hydrateHomeLazyImages(focusedRow, {});
  assert.equal(secondImage.src, "", "a same-row pass must leave other rows pending");

  screen.scheduleHomeLazyImageHydration(focusedRow, { viewportChanged: true });
  assert.equal(
    secondImage.src,
    "https://art/second.jpg",
    "the settled viewport pass must hydrate every visible row, not only the focused one"
  );
});

test("a failed rescaled blob falls back to the original artwork", async () => {
  const released = [];
  const context = buildHome({
    rescale: {
      enabled: () => true,
      rescale: () => Promise.resolve("blob:broken"),
      release: (url) => released.push(url)
    }
  });
  const row = makeRow(context, { top: 100 });
  const image = makeImage(context, { row, src: "https://art/original.jpg" });
  const screen = makeScreen(context, { rows: [row], images: [image] });
  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  await Promise.resolve();
  assert.equal(image.src, "blob:broken");

  image.dispatchEvent("error");
  assert.equal(image.src, "https://art/original.jpg");
  assert.deepEqual(released, ["blob:broken"]);
});

test("a rejected rescale falls back to the original artwork", async () => {
  const context = buildHome({
    rescale: {
      enabled: () => true,
      rescale: () => Promise.reject(new Error("worker unavailable"))
    }
  });
  const row = makeRow(context, { top: 100 });
  const image = makeImage(context, { row, src: "https://art/fallback.jpg" });
  const screen = makeScreen(context, { rows: [row], images: [image] });
  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(image.src, "https://art/fallback.jpg");
});

test("constrained D-pad stepping keeps focused-row prefetch narrow without reading anchor width", () => {
  const context = buildHome();
  const row = makeRow(context, { top: 100 });
  const focusedImage = makeImage(context, { row, src: "https://art/focused.jpg", left: 120 });
  const neighborImage = makeImage(context, { row, src: "https://art/neighbor.jpg", left: 2300 });
  const screen = makeScreen(context, { rows: [row], images: [focusedImage, neighborImage] });
  screen.isPerformanceConstrained = () => true;
  screen.lastHomeInputAt = Date.now();
  let offsetWidthReads = 0;
  const anchor = {
    closest: (selector) => (selector === ROW_SELECTOR ? row : null),
    contains: (node) => node === focusedImage,
    querySelector: () => null
  };
  Object.defineProperty(anchor, "offsetWidth", {
    get: () => {
      offsetWidthReads += 1;
      return 220;
    }
  });

  screen.hydrateHomeLazyImages(anchor, { forceFullScan: true, refreshIndex: true });
  assert.equal(focusedImage.src, "https://art/focused.jpg");
  assert.equal(
    neighborImage.src,
    "",
    "a card beyond the narrow active-step margin waits for the settled pass"
  );
  assert.equal(offsetWidthReads, 0, "active constrained steps do not read anchor offsetWidth");

  // Once the input quiet window has passed, the wider focused-row prefetch returns.
  screen.lastHomeInputAt = Date.now() - 2000;
  screen.hydrateHomeLazyImages(anchor, { forceFullScan: true, includeNeighborRows: true });
  assert.equal(neighborImage.src, "https://art/neighbor.jpg");
  assert.ok(offsetWidthReads >= 1, "the settled pass restores the wider focused-row margin");
});

test("a rescaled poster queues the direct url ahead of alternate fallback artwork", async () => {
  const released = [];
  const context = buildHome({
    rescale: {
      enabled: () => true,
      rescale: () => Promise.resolve("blob:scaled"),
      release: (url) => released.push(url)
    }
  });
  const row = makeRow(context, { top: 100 });
  const image = makeImage(context, { row, src: "https://art/poster.jpg" });
  image.dataset.fallbackSrcs = encodeURIComponent("https://art/backup.jpg");
  image.onerror = () => {};
  const screen = makeScreen(context, { rows: [row], images: [image] });

  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  await Promise.resolve();
  assert.equal(image.src, "blob:scaled");
  assert.equal(
    image.dataset.fallbackSrcs,
    `${encodeURIComponent("https://art/poster.jpg")}|${encodeURIComponent("https://art/backup.jpg")}`
  );
  image.dispatchEvent("error");
  assert.deepEqual(released, ["blob:scaled"], "the failed blob is released for the fallback chain");
});

test("a resized poster without an inline fallback handler retries the original url on decode error", async () => {
  const released = [];
  const context = buildHome({
    rescale: {
      enabled: () => true,
      rescale: () => Promise.resolve("blob:scaled"),
      release: (url) => released.push(url)
    }
  });
  const row = makeRow(context, { top: 100 });
  const image = makeImage(context, { row, src: "https://art/poster.jpg" });
  const screen = makeScreen(context, { rows: [row], images: [image] });

  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  await Promise.resolve();
  assert.equal(image.src, "blob:scaled");
  image.dispatchEvent("error");
  assert.equal(image.src, "https://art/poster.jpg");
  assert.deepEqual(released, ["blob:scaled"]);
});

test("a card whose artwork failed is requested again a bounded number of times", () => {
  const context = buildHome();
  const timers = [];
  context.setTimeout = (callback, delay) => timers.push({ callback, delay });
  context.clearTimeout = () => {};
  const row = makeRow(context, { top: 100 });
  const image = makeImage(context, { row, src: "https://art/limited.jpg" });
  const screen = makeScreen(context, { rows: [row], images: [image] });
  screen.scheduleHomeLazyImageEviction = () => {};
  const fail = () => {
    // The inline handler drops the source once it runs out of fallbacks.
    image.removeAttribute("src");
    image.dispatchEvent("error");
  };
  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  for (const minimum of [4000, 15000, 45000]) {
    assert.equal(image.src, "https://art/limited.jpg");
    fail();
    assert.equal(image.src, "");
    const timer = timers.shift();
    assert.ok(timer.delay >= minimum);
    timer.callback();
  }
  assert.equal(image.src, "https://art/limited.jpg");
  fail();
  assert.equal(timers.length, 0, "a permanently broken url must not be retried forever");
});

test("a card that loaded a fallback is not requested again", () => {
  const context = buildHome();
  const timers = [];
  context.setTimeout = (callback) => timers.push(callback);
  const row = makeRow(context, { top: 100 });
  const image = makeImage(context, { row, src: "https://art/broken.jpg" });
  const screen = makeScreen(context, { rows: [row], images: [image] });
  screen.scheduleHomeLazyImageEviction = () => {};
  screen.hydrateHomeLazyImages(null, { forceFullScan: true, refreshIndex: true });
  image.src = "https://art/fallback.jpg";
  image.dispatchEvent("error");
  image.complete = true;
  image.naturalWidth = 300;
  timers.shift()();
  assert.equal(image.src, "https://art/fallback.jpg");
});

test("paced artwork follows the visible focused row across a move and reversal", () => {
  const context = buildHome();
  const frames = [];
  context.requestAnimationFrame = (callback) => frames.push(callback);
  const row = makeRow(context, { top: 100 });
  row.querySelector = (selector) => (selector === ".home-track" ? {} : null);
  let offset = 0;
  let reads = 0;
  const images = Array.from({ length: 10 }, (_, index) => {
    const image = makeImage(context, { row, left: index * 480, src: String(index) });
    const rect = image.getBoundingClientRect();
    image.getBoundingClientRect = () => {
      reads += 1;
      return { ...rect, left: rect.left - offset, right: rect.right - offset };
    };
    return image;
  });
  const screen = makeScreen(context, { rows: [row], images });
  screen.isPerformanceConstrained = () => true;
  const loads = [];
  screen.assignHomeLazyImageSource = (image, src, priority, { rect }) => {
    loads.push([src, rect.left]);
    image.removeAttribute("data-src");
  };
  screen.hydrateHomeLazyImages(images[0], { refreshIndex: true });
  offset = 2400;
  screen.hydrateHomeLazyImages(images[6]);
  const beforeDrain = reads;
  frames.shift()();
  assert.equal(reads, beforeDrain);
  assert.deepEqual(loads, [
    ["6", 480],
    ["5", 0]
  ]);
  offset = 0;
  screen.hydrateHomeLazyImages(images[2]);
  frames.shift()();
  assert.deepEqual(loads.slice(2), [
    ["2", 960],
    ["0", 0]
  ]);
  while (frames.length) frames.shift()();
  assert.equal(new Set(loads.map(([src]) => src)).size, images.length);
  assert.equal(loads.length, images.length);
});

test("focusing a failed poster requeues it with its alternate artwork restored", () => {
  const context = buildHome();
  const row = makeRow(context, { top: 100 });
  const image = makeImage(context, { row, src: "https://art/poster.jpg" });
  image.dataset.fallbackSrcs = `${encodeURIComponent("https://art/raw.jpg")}|${encodeURIComponent("https://art/backup.jpg")}`;
  const screen = makeScreen(context, { rows: [row], images: [image] });
  const card = {
    matches: () => false,
    querySelectorAll: (selector) => (selector.includes("content-poster") ? [image] : [])
  };

  screen.assignHomeLazyImageSource(image, image.dataset.src);
  assert.equal(image.src, "https://art/poster.jpg");
  // The inline error handler consumed the fallback queue and removed the url.
  image.dataset.fallbackSrcs = "";
  image.removeAttribute("src");
  image.classList.add("placeholder");

  assert.equal(screen.retryFailedHomeArtwork(card), true);
  assert.equal(image.dataset.src, "https://art/poster.jpg");
  assert.equal(image.getAttribute("src"), null);
  assert.equal(
    image.dataset.fallbackSrcs,
    `${encodeURIComponent("https://art/raw.jpg")}|${encodeURIComponent("https://art/backup.jpg")}`
  );
});

test("failed artwork retry skips cards still waiting for a rescaled blob", async () => {
  const context = buildHome({
    rescale: {
      enabled: () => true,
      rescale: () => new Promise(() => {}),
      release: () => {}
    }
  });
  const row = makeRow(context, { top: 100 });
  const image = makeImage(context, { row, src: "https://art/slow.jpg" });
  const screen = makeScreen(context, { rows: [row], images: [image] });
  const card = {
    matches: () => false,
    querySelectorAll: (selector) => (selector.includes("content-poster") ? [image] : [])
  };
  screen.assignHomeLazyImageSource(image, image.dataset.src);
  assert.equal(screen.retryFailedHomeArtwork(card), false);
  assert.equal(image.dataset.src, undefined, "a live rescale keeps its pending request");
});
