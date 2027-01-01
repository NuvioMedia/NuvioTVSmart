import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const strip = (source) => source.replace(/^import [\s\S]*?;$/gm, "").replace(/^export /gm, "");

const source05 = strip(
  await readFile(new URL("./homeScreenMethods-05-apply-hero-to-dom.js", import.meta.url), "utf8")
);

test("applyHeroToDom replaces div placeholder with img and animates backdrop swap when src arrives", () => {
  const registered = [];
  const swapped = [];
  class FakeImg {
    constructor(tag = "img") {
      this.tagName = tag.toUpperCase();
      this.attrs = {};
      this.className = "";
      this.classList = { add() {}, remove() {}, toggle() {} };
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    getAttribute(k) {
      return this.attrs[k] ?? null;
    }
  }
  const placeholderDiv = {
    tagName: "DIV",
    className: "home-hero-backdrop placeholder",
    parentNode: null,
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {},
    removeAttribute() {}
  };
  const wrap = {
    children: [placeholderDiv],
    replaceChild(nextNode, oldNode) {
      const idx = this.children.indexOf(oldNode);
      assert.notEqual(idx, -1);
      this.children[idx] = nextNode;
      nextNode.parentNode = this;
      oldNode.parentNode = null;
    }
  };
  placeholderDiv.parentNode = wrap;

  const heroNode = {
    dataset: {},
    classList: { toggle() {}, remove() {}, contains: () => false },
    querySelectorAll: () => [],
    querySelector: (selector) =>
      selector === ".home-hero-backdrop:not(.home-hero-backdrop-transition-ghost)"
        ? wrap.children[0]
        : null
  };

  const context = vm.createContext({
    HTMLImageElement: FakeImg,
    document: { createElement: (tag) => new FakeImg(tag) },
    ensureHeroMdbListRatings: () => {},
    heroArtworkBackground: () => null,
    registerHomeDomNodes: (nodes) => registered.push(...nodes),
    createHeroDescriptionAutoScroller: () => ({ apply() {}, stop() {} }),
    internals: {
      focusWithoutAutoScroll: () => {},
      setLegacySidebarExpanded: () => {},
      HOME_LEGACY_HERO_BACKDROP_CROSSFADE_MS: 200,
      HOME_MODERN_HERO_BACKDROP_CROSSFADE_MS: 200,
      escapeHtml: (v) => String(v || ""),
      animateHeroBackdropSwap: (el, src) => swapped.push({ el, src }),
      animateHeroLogoSwap: () => {},
      normalizeHomeRowItem: (x) => x,
      normalizeContinueWatchingItem: (x) => x,
      buildHeroDisplayModel: () => ({
        title: "Film",
        backdrop: "https://img.example/bg.jpg",
        logo: null,
        metaPrimary: [],
        metaSecondary: [],
        chips: [],
        description: "",
        mdbListMarkup: ""
      }),
      buildModernHeroPresentation: () => null,
      renderModernHeroPrimary: () => "",
      renderModernHeroSecondary: () => "",
      renderMetaTokens: () => "",
      buildHeroIndicators: () => ""
    }
  });
  context.globalThis = context;
  vm.runInContext(`${source05}\nglobalThis.api = createHomeScreenMethods05();`, context);

  const screen = Object.assign(Object.create(context.api), {
    layoutMode: "legacy",
    heroItem: { id: "tt1", type: "movie", name: "Film" },
    heroCandidates: [],
    container: {
      querySelector: (sel) => (sel === ".home-hero-card" ? heroNode : null)
    },
    ensureHeroTrailerLayerMounted() {},
    scheduleHomeTruncationUpdate() {},
    syncCollectionHeroMedia() {},
    applyHeroDescriptionAutoScroll() {},
    scheduleHeroTrailerStart() {},
    hasHeroFocus() {
      return false;
    }
  });

  screen.applyHeroToDom();
  assert.ok(wrap.children[0] instanceof FakeImg, "div placeholder must be replaced with <img>");
  assert.equal(registered.length, 1);
  assert.deepEqual(swapped, [{ el: wrap.children[0], src: "https://img.example/bg.jpg" }]);
});

test("applyHeroToDom keeps the previous backdrop and copy untouched while enrichment is pending", () => {
  const classes = new Set();
  const indicators = { innerHTML: "" };
  const registered = [];
  let backdropQueries = 0;
  let logoSwaps = 0;
  let backdropSwaps = 0;
  let titleReads = 0;

  const heroNode = {
    dataset: {},
    classList: {
      toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name)
    },
    querySelectorAll: () => [],
    querySelector: (selector) => {
      if (selector === ".home-hero-indicators") return indicators;
      if (selector === ".home-hero-backdrop:not(.home-hero-backdrop-transition-ghost)") {
        backdropQueries += 1;
        return null;
      }
      if (selector === ".home-hero-title-text") {
        titleReads += 1;
        return null;
      }
      return null;
    }
  };

  const context = vm.createContext({
    HTMLImageElement: class {},
    document: { createElement: () => ({ classList: { add() {}, remove() {} } }) },
    registerHomeDomNodes: (nodes) => registered.push(...nodes),
    ensureHeroMdbListRatings: () => {},
    heroArtworkBackground: () => null,
    createHeroDescriptionAutoScroller: () => ({ apply() {}, stop() {} }),
    internals: {
      focusWithoutAutoScroll: () => {},
      setLegacySidebarExpanded: () => {},
      HOME_LEGACY_HERO_BACKDROP_CROSSFADE_MS: 200,
      HOME_MODERN_HERO_BACKDROP_CROSSFADE_MS: 200,
      escapeHtml: (v) => String(v || ""),
      animateHeroBackdropSwap: () => {
        backdropSwaps += 1;
      },
      animateHeroLogoSwap: () => {
        logoSwaps += 1;
      },
      normalizeHomeRowItem: (x) => x,
      normalizeContinueWatchingItem: (x) => x,
      buildHeroDisplayModel: () => ({ title: "Italiano", backdrop: "new-bg", logo: "new-logo" }),
      buildModernHeroPresentation: () => ({
        title: "Italiano",
        backdrop: "new-bg",
        logo: "new-logo"
      }),
      renderModernHeroPrimary: () => "",
      renderModernHeroSecondary: () => "",
      renderMetaTokens: () => "",
      buildHeroIndicators: () => "<span>indicator</span>"
    }
  });
  context.globalThis = context;
  vm.runInContext(`${source05}\nglobalThis.api = createHomeScreenMethods05();`, context);

  const screen = Object.assign(Object.create(context.api), {
    layoutMode: "modern",
    heroItem: { id: "tt2", type: "movie", name: "Italiano", heroMetaEnriching: true },
    heroCandidates: [],
    container: { querySelector: (sel) => (sel === ".home-hero-card" ? heroNode : null) },
    scheduleHomeTruncationUpdate() {},
    syncCollectionHeroMedia() {},
    applyHeroDescriptionAutoScroll() {}
  });

  screen.applyHeroToDom();

  assert.equal(classes.has("is-hero-meta-enriching"), true);
  assert.equal(heroNode.dataset.itemId, "tt2");
  assert.equal(indicators.innerHTML, "<span>indicator</span>");
  assert.equal(registered.length, 1);
  assert.equal(backdropQueries, 0, "pending hero must not swap or preload catalog artwork");
  assert.equal(titleReads, 0, "pending hero must not update the hidden copy");
  assert.equal(backdropSwaps, 0);
  assert.equal(logoSwaps, 0);
});

test("a new title drops the previous logo but keeps the same one (#2477)", () => {
  const reveal = (paintedLogo, { itemId = "tt2", enriching = true } = {}) => {
    const classes = new Set(enriching ? ["is-hero-meta-enriching"] : []);
    const swaps = [];
    const logo = {
      heroLogoSourceUrl: paintedLogo,
      removed: false,
      getAttribute: () => "blob:logo",
      remove() {
        this.removed = true;
      }
    };
    const brand = { firstChild: null, insertBefore() {} };
    const heroNode = {
      dataset: { itemId },
      classList: {
        toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)),
        remove: (name) => classes.delete(name),
        contains: (name) => classes.has(name)
      },
      querySelectorAll: () => [],
      querySelector: (selector) => {
        if (selector.startsWith(".home-hero-logo")) return logo.removed ? null : logo;
        return selector === ".home-hero-brand" ? brand : null;
      }
    };
    const context = vm.createContext({
      HTMLImageElement: class {},
      document: { createElement: () => ({}) },
      registerHomeDomNodes: () => {},
      ensureHeroMdbListRatings: () => {},
      heroArtworkBackground: () => null,
      createHeroDescriptionAutoScroller: () => ({ apply() {}, stop() {} }),
      internals: {
        animateHeroLogoSwap: (node, src) => swaps.push({ node, src }),
        buildModernHeroPresentation: () => ({ title: "New", logo: "new-logo" })
      }
    });
    context.globalThis = context;
    vm.runInContext(`${source05}\nglobalThis.api = createHomeScreenMethods05();`, context);
    Object.assign(Object.create(context.api), {
      layoutMode: "modern",
      heroItem: { id: "tt2", type: "movie", name: "New", heroMetaEnriching: false },
      container: { querySelector: () => heroNode },
      scheduleHomeTruncationUpdate() {},
      syncCollectionHeroMedia() {},
      applyHeroDescriptionAutoScroll() {}
    }).applyHeroToDom();
    assert.equal(swaps.length, 1);
    assert.equal(swaps[0].src, "new-logo");
    return { logo, swapped: swaps[0].node };
  };

  const stale = reveal("old-logo");
  assert.equal(stale.logo.removed, true);
  assert.equal(stale.swapped.hidden, true, "the new logo stays hidden until it has loaded");

  const preloaded = reveal("old-logo", { itemId: "tt1", enriching: false });
  assert.equal(preloaded.logo.removed, true, "a title enriched ahead behaves the same");

  const patched = reveal("old-logo", { enriching: false });
  assert.equal(patched.logo.removed, false, "an update of the same title crossfades its logo");

  const same = reveal("new-logo");
  assert.equal(same.logo.removed, false);
  assert.equal(same.swapped, same.logo);
});

test("modern hero keeps the backdrop crossfade settle promise for adjacent warming", async () => {
  let resolveBackdrop = null;
  class FakeImg {
    constructor() {
      this.attrs = {};
      this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
    }
    getAttribute(name) {
      return this.attrs[name] ?? null;
    }
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    }
    removeAttribute(name) {
      delete this.attrs[name];
    }
  }
  const backdrop = new FakeImg();
  backdrop.attrs.src = "old-bg";
  const heroNode = {
    dataset: {},
    classList: { toggle() {}, remove() {}, contains: () => false },
    querySelectorAll: () => [],
    querySelector: (selector) =>
      selector === ".home-hero-backdrop:not(.home-hero-backdrop-transition-ghost)" ? backdrop : null
  };
  const context = vm.createContext({
    HTMLImageElement: FakeImg,
    document: { createElement: () => new FakeImg() },
    setTimeout,
    clearTimeout,
    registerHomeDomNodes: () => {},
    ensureHeroMdbListRatings: () => {},
    heroArtworkBackground: () => null,
    createHeroDescriptionAutoScroller: () => ({ apply() {}, stop() {} }),
    internals: {
      focusWithoutAutoScroll: () => {},
      setLegacySidebarExpanded: () => {},
      HOME_LEGACY_HERO_BACKDROP_CROSSFADE_MS: 200,
      HOME_MODERN_HERO_BACKDROP_CROSSFADE_MS: 20,
      escapeHtml: (value) => String(value || ""),
      animateHeroBackdropSwap: () => new Promise((resolve) => (resolveBackdrop = resolve)),
      animateHeroLogoSwap: () => {},
      normalizeHomeRowItem: (value) => value,
      normalizeContinueWatchingItem: (value) => value,
      buildHeroDisplayModel: () => null,
      buildModernHeroPresentation: () => ({
        title: "Film",
        backdrop: "next-bg",
        logo: "",
        description: "",
        leadingMeta: [],
        trailingMeta: [],
        secondaryHighlightText: "",
        badges: [],
        languageText: "",
        showImdbPrimary: false,
        showImdbSecondary: false,
        imdbText: "",
        mdbListMarkup: ""
      }),
      renderModernHeroPrimary: () => "",
      renderModernHeroSecondary: () => "",
      renderMetaTokens: () => "",
      buildHeroIndicators: () => ""
    }
  });
  context.globalThis = context;
  vm.runInContext(`${source05}\nglobalThis.api = createHomeScreenMethods05();`, context);
  const screen = Object.assign(Object.create(context.api), {
    layoutMode: "modern",
    heroItem: { id: "tt2", type: "movie", name: "Film" },
    heroCandidates: [],
    container: {
      querySelector: (selector) => (selector === ".home-hero-card" ? heroNode : null)
    },
    scheduleHomeTruncationUpdate() {},
    syncCollectionHeroMedia() {},
    applyHeroDescriptionAutoScroll() {}
  });

  screen.applyHeroToDom();
  const settlePromise = screen.heroBackdropSettlePromise;
  let settled = false;
  void settlePromise.then(() => {
    settled = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(settled, false, "waits for the active backdrop load before the crossfade settles");

  resolveBackdrop();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(settled, false, "the crossfade duration runs after the backdrop becomes ready");
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(settled, true);
  assert.equal(screen.heroBackdropSettlePromise, null);
});
