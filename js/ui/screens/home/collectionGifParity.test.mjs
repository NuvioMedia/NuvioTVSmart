import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

import { shouldQueueRescale } from "../../images/tvPosterRescaler.js";

let isTvRuntime = false;
let route = "home";
let rescaleEnabled = false;
let rescaleCalls = [];
let releasedUrls = [];
let knownUnrescalable = new Set();
let settleRescale = null;

const context = vm.createContext({
  buildModernRowKey: () => "collection:test",
  buildPosterSubtitle: () => "",
  escapeHtml: String,
  escapeAttribute: String,
  buildLazyImageAttributes: (src, { defer = false } = {}) =>
    defer ? `data-src="${src}"` : `src="${src}"`,
  getTvRuntimePerformanceProfile: () => ({ isTvRuntime }),
  Router: { getCurrent: () => route },
  shouldRescaleHomeArtwork: () => rescaleEnabled,
  shouldQueueRescale,
  isKnownUnrescalableHomeArtwork: (url) => knownUnrescalable.has(url),
  rescaleHomeArtwork: (url, options) => {
    rescaleCalls.push({ url, options });
    return new Promise((resolve) => {
      settleRescale = resolve;
    });
  },
  releaseHomeArtwork: (url) => {
    if (String(url).startsWith("blob:")) releasedUrls.push(url);
  },
  getTvArtworkPixelRatio: () => 2,
  internals: {}
});

class TestElement {}
context.HTMLElement = TestElement;

function resetRescale() {
  rescaleEnabled = false;
  rescaleCalls = [];
  releasedUrls = [];
  settleRescale = null;
  knownUnrescalable.clear();
}

function focusCard(src, { width = 220, height = 338 } = {}) {
  let rectCalls = 0;
  class Image {
    dataset = { src };
    attributes = new Map();
    isConnected = true;
    getAttribute(key) {
      return this.attributes.get(key);
    }
    setAttribute(key, value) {
      this.attributes.set(key, value);
    }
    removeAttribute(key) {
      this.attributes.delete(key);
    }
    getBoundingClientRect() {
      rectCalls += 1;
      return { width, height };
    }
  }
  context.HTMLImageElement = Image;
  const image = new Image();
  const classes = new Set(["focused"]);
  const node = {
    querySelector: () => image,
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name)
    }
  };
  return { image, classes, node, getRectCalls: () => rectCalls };
}

async function loadFrom(file, start, end) {
  const source = await readFile(new URL(file, import.meta.url), "utf8");
  const from = source.indexOf(start);
  assert.ok(from >= 0);
  const to = end ? source.indexOf(end, from) : source.length;
  assert.ok(to > from);
  vm.runInContext(source.slice(from, to).replace(/^export /gm, ""), context);
}

await loadFrom(
  "./homeUtils.js",
  "export function firstNonEmpty",
  "export function uniqueNonEmptyValues"
);
await loadFrom(
  "./homeScreenHelpers-04-animate-hero-logo-swap.js",
  "export function normalizeCollectionPosterShape"
);
await loadFrom(
  "./homeScreenHelpers-05-normalize-collection-folder-item.js",
  "export function normalizeCollectionFolderItem"
);
await loadFrom(
  "./homeScreenHelpers-15-create-poster-card-markup.js",
  "export function createPosterCardMarkup"
);
await loadFrom("./homeScreenMethods-11-enrich-current-hero-async.js", "const focusGifRequests");

// The focus owner is the single place every focus transfer goes through, so it
// has to drop the previous collection overlay.
const focusStateSource = await readFile(
  new URL("./homeScreenMethods-05-apply-hero-to-dom.js", import.meta.url),
  "utf8"
);
const focusSetterStart = focusStateSource.indexOf("setCurrentFocusedNode(node = null) {");
const focusSetterEnd = focusStateSource.indexOf("\n    },", focusSetterStart);
assert.ok(focusSetterStart >= 0 && focusSetterEnd > focusSetterStart);
vm.runInContext(
  `function setCurrentFocusedNode(node = null) {${focusStateSource.slice(
    focusSetterStart + "setCurrentFocusedNode(node = null) {".length,
    focusSetterEnd
  )}}`,
  context
);

const gif = "https://example.invalid/focus.gif";
const cover = "https://example.invalid/cover.jpg";
const backdrop = "https://example.invalid/backdrop.jpg";
const collection = { id: "test", title: "Collection", backdropImageUrl: backdrop };
const folder = { id: "folder", title: "Folder", focusGifUrl: gif, coverImageUrl: cover };

test("collection poster uses the Android cover/backdrop order regardless of the GIF toggle", () => {
  for (const focusGifEnabled of [false, true, undefined]) {
    for (const [coverImageUrl, backdropImageUrl, expected] of [
      [cover, backdrop, cover],
      ["", backdrop, backdrop],
      ["", "", ""]
    ]) {
      const item = context.normalizeCollectionFolderItem(
        { ...folder, coverImageUrl, focusGifEnabled },
        { ...collection, backdropImageUrl }
      );
      assert.equal(item.poster, expected);
      assert.equal(item.focusGifUrl, gif, "keep configured GIF for later re-enabling");
      assert.equal(item.focusGifEnabled, focusGifEnabled !== false);
      assert.equal(item.background, coverImageUrl || backdropImageUrl);
    }
  }
});

test("all Home layouts and tile shapes leave disabled GIFs unloaded and preserve focus overlays", () => {
  const row = { rowKind: "collection", collectionId: collection.id, collection };
  for (const layout of ["classic", "modern", "grid"]) {
    for (const tileShape of ["POSTER", "SQUARE", "LANDSCAPE"]) {
      for (const focusGifEnabled of [false, true, undefined]) {
        const markup = context.createPosterCardMarkup(
          { ...folder, tileShape, focusGifEnabled },
          0,
          0,
          "collection_folder",
          row,
          true,
          layout
        );
        assert.ok(markup.includes(`class="content-poster" src="${cover}"`));
        for (const image of markup.match(/<img\b[^>]*>/g) || []) {
          assert.ok(!image.includes(` src="${gif}"`), "no eagerly loaded GIF image");
        }
        assert.equal(markup.includes('class="home-poster-focus-gif"'), focusGifEnabled !== false);
        if (focusGifEnabled !== false) {
          assert.ok(markup.includes(`class="home-poster-focus-gif" data-src="${gif}"`));
        }
      }
    }
  }
});

test("focused GIF loads immediately, unloads on blur and reloads on refocus", () => {
  class Image {
    dataset = { src: gif };
    attributes = new Map();
    getAttribute(key) {
      return this.attributes.get(key);
    }
    setAttribute(key, value) {
      this.attributes.set(key, value);
    }
    removeAttribute(key) {
      this.attributes.delete(key);
    }
  }
  context.HTMLImageElement = Image;
  const image = new Image();
  const classes = new Set();
  const node = {
    querySelector: () => image,
    classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) }
  };
  const { hydrateCollectionFocusGif } = context.createHomeScreenMethods11();
  hydrateCollectionFocusGif(node, true);
  assert.equal(image.getAttribute("src"), gif);
  assert.ok(classes.has("is-focus-gif-active"));
  hydrateCollectionFocusGif(node, false);
  assert.equal(image.getAttribute("src"), undefined);
  assert.ok(!classes.has("is-focus-gif-active"));
  hydrateCollectionFocusGif(node, true);
  assert.equal(image.getAttribute("src"), gif);
});

test("a static focus overlay is painted from a card-sized decode and released on blur", async () => {
  resetRescale();
  rescaleEnabled = true;
  const jpg = "https://example.invalid/focus.jpg";
  const { image, classes, node } = focusCard(jpg);
  const { hydrateCollectionFocusGif } = context.createHomeScreenMethods11();

  hydrateCollectionFocusGif(node, true);
  assert.equal(image.getAttribute("src"), undefined, "the full-size original never paints");
  assert.ok(!classes.has("is-focus-gif-active"), "the fade waits for the bounded decode");
  assert.equal(rescaleCalls.length, 1);
  assert.equal(rescaleCalls[0].url, jpg);
  assert.deepEqual(
    {
      width: rescaleCalls[0].options.width,
      height: rescaleCalls[0].options.height,
      fit: rescaleCalls[0].options.fit,
      priority: rescaleCalls[0].options.priority
    },
    { width: 440, height: 676, fit: "fill", priority: 0 }
  );

  settleRescale("blob:scaled");
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(image.getAttribute("src"), "blob:scaled");
  assert.ok(classes.has("is-focus-gif-active"));

  classes.delete("focused");
  hydrateCollectionFocusGif(node, false);
  assert.equal(image.getAttribute("src"), undefined);
  assert.ok(!classes.has("is-focus-gif-active"));
  assert.deepEqual(releasedUrls, ["blob:scaled"]);
});

test("an animated focus overlay paints immediately and never queues a decode", () => {
  resetRescale();
  rescaleEnabled = true;
  const { image, classes, node } = focusCard("https://example.invalid/focus.gif");
  const { hydrateCollectionFocusGif } = context.createHomeScreenMethods11();

  hydrateCollectionFocusGif(node, true);
  assert.equal(image.getAttribute("src"), "https://example.invalid/focus.gif");
  assert.ok(classes.has("is-focus-gif-active"));
  assert.equal(rescaleCalls.length, 0);
});

test("a focus overlay blurred while decoding is released instead of painted", async () => {
  resetRescale();
  rescaleEnabled = true;
  const { image, classes, node } = focusCard("https://example.invalid/late.jpg");
  const { hydrateCollectionFocusGif } = context.createHomeScreenMethods11();

  hydrateCollectionFocusGif(node, true);
  classes.delete("focused");
  hydrateCollectionFocusGif(node, false);
  settleRescale("blob:late");
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(image.getAttribute("src"), undefined);
  assert.ok(!classes.has("is-focus-gif-active"));
  assert.deepEqual(releasedUrls, ["blob:late"]);
});

test("a focus overlay that cannot be rescaled still paints the original url", async () => {
  resetRescale();
  rescaleEnabled = true;
  const jpg = "https://example.invalid/plain.jpg";
  const { image, node } = focusCard(jpg);
  const { hydrateCollectionFocusGif } = context.createHomeScreenMethods11();

  hydrateCollectionFocusGif(node, true);
  settleRescale(null);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(image.getAttribute("src"), jpg);
  assert.deepEqual(releasedUrls, []);
});

test("repeated hydration of a focused overlay starts a single decode", () => {
  resetRescale();
  rescaleEnabled = true;
  const { node } = focusCard("https://example.invalid/once.jpg");
  const { hydrateCollectionFocusGif } = context.createHomeScreenMethods11();

  hydrateCollectionFocusGif(node, true);
  hydrateCollectionFocusGif(node, true);
  hydrateCollectionFocusGif(node, true);
  assert.equal(rescaleCalls.length, 1);
});

test("smart TV posters are handed to the lazy hydration pass instead of loading on mount", () => {
  const row = { rowKind: "collection", collectionId: collection.id, collection };
  const item = context.normalizeCollectionFolderItem({ ...folder }, { ...collection });
  const render = () =>
    context.createPosterCardMarkup(item, 0, 0, "collection", row, true, "classic", false, false);

  isTvRuntime = false;
  const browser = render();
  assert.match(
    browser,
    /<img class="content-poster" src="/,
    "other runtimes keep loading posters on mount"
  );

  isTvRuntime = true;
  const tv = render();
  assert.match(tv, /<img class="content-poster" data-src="/, "a TV poster waits for hydration");
  assert.doesNotMatch(tv, /<img class="content-poster" src="/);
  route = "folderDetail";
  assert.match(
    render(),
    /<img class="content-poster" src="/,
    "folder detail has its own loading lifecycle"
  );
  route = "home";
  isTvRuntime = false;
});

test("hydrating a collection overlay tears down any previously active overlay", () => {
  resetRescale();
  const firstCard = focusCard("https://example.invalid/one.gif");
  const ImageCtor = context.HTMLImageElement;
  const secondImage = new ImageCtor();
  secondImage.dataset.src = "https://example.invalid/two.gif";
  const secondClasses = new Set(["focused"]);
  const secondNode = {
    querySelector: () => secondImage,
    classList: {
      add: (name) => secondClasses.add(name),
      remove: (name) => secondClasses.delete(name),
      contains: (name) => secondClasses.has(name)
    }
  };
  const methods = context.createHomeScreenMethods11();

  methods.hydrateCollectionFocusGif(firstCard.node, true);
  assert.equal(methods.activeCollectionFocusGifNode, firstCard.node);
  assert.equal(firstCard.image.getAttribute("src"), "https://example.invalid/one.gif");
  assert.ok(firstCard.classes.has("is-focus-gif-active"));

  methods.hydrateCollectionFocusGif(secondNode, true);
  assert.equal(firstCard.image.getAttribute("src"), undefined);
  assert.ok(!firstCard.classes.has("is-focus-gif-active"));
  assert.equal(methods.activeCollectionFocusGifNode, secondNode);
  assert.equal(secondImage.getAttribute("src"), "https://example.invalid/two.gif");
  assert.ok(secondClasses.has("is-focus-gif-active"));
});

test("hydrating an overlay that already carries src restores its active class and tracking", () => {
  resetRescale();
  const { image, classes, node } = focusCard("https://example.invalid/existing.gif");
  image.setAttribute("src", "https://example.invalid/existing.gif");
  const methods = context.createHomeScreenMethods11();

  methods.hydrateCollectionFocusGif(node, true);
  assert.ok(classes.has("is-focus-gif-active"));
  assert.equal(methods.activeCollectionFocusGifNode, node);
  assert.equal(rescaleCalls.length, 0);
});

test("hydrating a collection card without a focus gif overlay still tears down any previous overlay", () => {
  resetRescale();
  const firstCard = focusCard("https://example.invalid/one.gif");
  const methods = context.createHomeScreenMethods11();

  methods.hydrateCollectionFocusGif(firstCard.node, true);
  assert.equal(methods.activeCollectionFocusGifNode, firstCard.node);
  assert.equal(firstCard.image.getAttribute("src"), "https://example.invalid/one.gif");

  const staticCollectionNode = {
    querySelector: () => null
  };
  methods.hydrateCollectionFocusGif(staticCollectionNode, true);
  assert.equal(firstCard.image.getAttribute("src"), undefined);
  assert.ok(!firstCard.classes.has("is-focus-gif-active"));
  assert.equal(methods.activeCollectionFocusGifNode, null);
});

test("any focus move away from the collection card tears its overlay down", () => {
  resetRescale();
  const firstCard = focusCard("https://example.invalid/one.gif");
  Object.setPrototypeOf(firstCard.node, TestElement.prototype);
  const methods = context.createHomeScreenMethods11();
  methods.setCurrentFocusedNode = context.setCurrentFocusedNode;

  methods.hydrateCollectionFocusGif(firstCard.node, true);
  assert.equal(firstCard.image.getAttribute("src"), "https://example.invalid/one.gif");

  // Focus lands on a regular card: the overlay of the previous card cannot
  // stay painted just because a non-D-pad path moved the focus.
  methods.setCurrentFocusedNode(new TestElement());
  assert.equal(firstCard.image.getAttribute("src"), undefined);
  assert.ok(!firstCard.classes.has("is-focus-gif-active"));
  assert.equal(methods.activeCollectionFocusGifNode, null);

  methods.hydrateCollectionFocusGif(firstCard.node, true);
  assert.equal(firstCard.image.getAttribute("src"), "https://example.invalid/one.gif");

  // Focus leaves the Home content entirely.
  methods.setCurrentFocusedNode(null);
  assert.equal(firstCard.image.getAttribute("src"), undefined);
  assert.ok(!firstCard.classes.has("is-focus-gif-active"));
  assert.equal(methods.activeCollectionFocusGifNode, null);
});

test("skips getBoundingClientRect for gif and known unrescalable webp overlays", () => {
  resetRescale();
  rescaleEnabled = true;
  const { hydrateCollectionFocusGif } = context.createHomeScreenMethods11();

  const gifCard = focusCard("https://example.invalid/focus.gif");
  hydrateCollectionFocusGif(gifCard.node, true);
  assert.equal(gifCard.getRectCalls(), 0);
  assert.equal(gifCard.image.getAttribute("src"), "https://example.invalid/focus.gif");

  const animatedWebp = "https://example.invalid/animated.webp";
  knownUnrescalable.add(animatedWebp);
  const webpCard = focusCard(animatedWebp);
  hydrateCollectionFocusGif(webpCard.node, true);
  assert.equal(webpCard.getRectCalls(), 0);
  assert.equal(webpCard.image.getAttribute("src"), animatedWebp);
  assert.equal(rescaleCalls.length, 0);
});

test("static cover stays visible until focus GIF finishes loading and restores on error or blur", () => {
  resetRescale();
  const { hydrateCollectionFocusGif } = context.createHomeScreenMethods11();
  const card = focusCard("https://example.invalid/transparent.gif");
  card.image.isConnected = true;

  hydrateCollectionFocusGif(card.node, true);
  assert.ok(card.classes.has("is-focus-gif-active"));
  assert.ok(!card.classes.has("is-focus-gif-loaded"), "cover waits for GIF onload");

  card.image.onload();
  assert.ok(card.classes.has("is-focus-gif-loaded"), "cover fades out once GIF loads");

  card.image.onerror();
  assert.ok(!card.classes.has("is-focus-gif-loaded"), "failed GIF restores static cover");

  card.image.onload();
  hydrateCollectionFocusGif(card.node, false);
  assert.ok(!card.classes.has("is-focus-gif-active"));
  assert.ok(!card.classes.has("is-focus-gif-loaded"));
  assert.equal(card.image.onload, null);
  assert.equal(card.image.onerror, null);

  // Cached overlay already decoded before re-focus hides the cover right away.
  card.image.complete = true;
  card.image.naturalWidth = 300;
  hydrateCollectionFocusGif(card.node, true);
  assert.ok(card.classes.has("is-focus-gif-loaded"));
});

test("collection cover fades out over 200ms above the GIF and snaps back on blur", async () => {
  const { load } = await import("cheerio");
  const { default: postcss } = await import("postcss");
  const rules = [];
  for (const file of ["components-14.css", "components-17.css"]) {
    const css = await readFile(new URL(`../../../../css/${file}`, import.meta.url), "utf8");
    postcss.parse(css).walkDecls(/^(opacity|transition|z-index)$/, (decl) => {
      for (const selector of decl.parent.selectors || []) {
        if (
          /\.(content-poster|home-collection-emoji|home-poster-focus-gif|home-collection-title-overlay)$/.test(
            selector
          )
        ) {
          rules.push({ selector, prop: decl.prop, value: decl.value, order: rules.length });
        }
      }
    });
  }
  // These selectors use classes only, so the dot count is their specificity.
  const cascade = ($, prop, target) => {
    let winner = { value: "", rank: -1, order: -1 };
    for (const rule of rules) {
      const rank = (rule.selector.match(/\./g) || []).length;
      if (
        rule.prop === prop &&
        (rank > winner.rank || (rank === winner.rank && rule.order > winner.order)) &&
        $(target).is(rule.selector)
      ) {
        winner = { value: rule.value, rank, order: rule.order };
      }
    }
    return winner.value;
  };
  const render = (classes, layout = "modern") =>
    load(
      `<div class="home-screen-shell home-layout-${layout}"><article class="home-content-card home-poster-card home-collection-card focused ${classes}"><div class="home-poster-frame"><img class="content-poster"><img class="home-poster-focus-gif"><div class="home-collection-emoji"></div><div class="home-collection-title-overlay"></div></div></article></div>`
    );

  const loading = render("is-focus-gif-active");
  assert.notEqual(
    cascade(loading, "opacity", ".content-poster"),
    "0",
    "cover stays visible while loading"
  );
  assert.equal(cascade(loading, "transition", ".content-poster"), "opacity 200ms ease");
  assert.equal(
    cascade(loading, "transition", ".home-poster-focus-gif"),
    "",
    "the loaded GIF does not fade in again"
  );

  const loaded = render("is-focus-gif-active is-focus-gif-loaded");
  assert.equal(cascade(loaded, "opacity", ".content-poster"), "0");
  assert.equal(cascade(loaded, "opacity", ".home-collection-emoji"), "0");
  assert.equal(cascade(loaded, "transition", ".content-poster"), "opacity 200ms ease");
  assert.ok(
    Number(cascade(loaded, "z-index", ".home-poster-focus-gif")) <
      Number(cascade(loaded, "z-index", ".content-poster")),
    "the GIF paints below the cover so the fade reveals it"
  );
  assert.ok(
    Number(
      cascade(
        render("is-focus-gif-active is-focus-gif-loaded", "grid"),
        "z-index",
        ".home-collection-title-overlay"
      )
    ) > Number(cascade(loaded, "z-index", ".content-poster")),
    "the grid title stays above the cover"
  );

  const blurred = render("");
  assert.notEqual(cascade(blurred, "opacity", ".content-poster"), "0");
  assert.equal(
    cascade(blurred, "transition", ".content-poster"),
    "none",
    "blur restores the cover at once"
  );
});
