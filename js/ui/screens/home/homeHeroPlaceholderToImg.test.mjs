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
    classList: { toggle() {}, remove() {} },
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
    registerHomeDomNodes: (nodes) => registered.push(...nodes),
    createHeroDescriptionAutoScroller: () => ({ apply() {}, stop() {} }),
    internals: {
      getTvHeroTransitionMode: () => "crossfade",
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
    createHeroDescriptionAutoScroller: () => ({ apply() {}, stop() {} }),
    internals: {
      getTvHeroTransitionMode: () => "crossfade",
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
