import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("an expanded portrait card hides its poster at once, landscape cards keep it (#2469)", async () => {
  const { load } = await import("cheerio");
  const { default: postcss } = await import("postcss");
  const rules = [];
  for (const file of [
    "components-14.css",
    "components-15.css",
    "components-17.css",
    "components-49.css"
  ]) {
    const css = await readFile(new URL(`../../../../css/${file}`, import.meta.url), "utf8");
    postcss.parse(css).walkDecls(/^(opacity|transition|background-color)$/, (decl) => {
      for (const selector of decl.parent.selectors || []) {
        if (/\.(content-poster|home-poster-frame)$/.test(selector)) {
          rules.push({
            selector,
            prop: decl.prop,
            value: decl.value,
            important: Boolean(decl.important)
          });
        }
      }
    });
  }
  // These selectors use classes only; :not contributes its argument's class.
  const cascade = ($, prop, target = ".content-poster") => {
    let winner = { value: "", rank: -1 };
    for (const rule of rules) {
      const rank = (rule.selector.match(/\./g) || []).length + (rule.important ? 100 : 0);
      if (rule.prop === prop && rank >= winner.rank && $(target).is(rule.selector)) {
        winner = { value: rule.value, rank };
      }
    }
    return winner.value;
  };
  for (const constrained of ["", "performance-constrained"]) {
    for (const layout of ["modern", "classic"]) {
      const render = (classes) =>
        load(
          `<body class="${constrained}"><div class="home-screen-shell home-layout-${layout}"><div class="home-row"><article class="home-content-card home-poster-card focused ${classes}"><div class="home-poster-frame"><img class="content-poster"></div></article></div></div></body>`
        );
      const expanded = render("is-expanded");
      assert.equal(cascade(expanded, "opacity"), "0", `${layout} ${constrained}`);
      assert.equal(cascade(expanded, "transition"), "none", `${layout} ${constrained}`);
      assert.equal(
        cascade(expanded, "background-color", ".home-poster-frame"),
        "var(--card-bg)",
        `${layout} ${constrained}`
      );
      assert.notEqual(cascade(render(""), "opacity"), "0");
      assert.notEqual(cascade(render("is-expanded is-landscape"), "opacity"), "0");
    }
  }
});

test("failed expanded artwork falls back to the poster once (#2469)", async () => {
  const { createHomeScreenMethods12 } =
    await import("./homeScreenMethods-12-sync-collection-hero-media.js");
  const listeners = {};
  const classes = new Set();
  const attributes = {};
  const backdrop = {
    tagName: "IMG",
    dataset: { src: "landscape.jpg" },
    complete: false,
    naturalWidth: 0,
    getAttribute: (name) => attributes[name] ?? null,
    setAttribute: (name, value) => (attributes[name] = value),
    removeAttribute: () => {},
    addEventListener: (type, listener) => (listeners[type] = listener)
  };
  const poster = { getAttribute: () => "poster.jpg" };
  const node = {
    isConnected: true,
    classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) },
    querySelector: (selector) =>
      selector === ".home-poster-expanded-backdrop"
        ? backdrop
        : selector === "img.content-poster"
          ? poster
          : null
  };
  const screen = { ...createHomeScreenMethods12(), isExpandablePosterNode: () => true };
  screen.hydrateFocusedPosterAssets(node);
  assert.equal(attributes.src, "landscape.jpg");
  listeners.error();
  assert.equal(attributes.src, "poster.jpg");
  listeners.load();
  assert.ok(classes.has("is-expanded-backdrop-ready"));
  listeners.error();
  assert.equal(backdrop.dataset.loadState, "error");
});

test("an expanded card reuses the enriched backdrop and logo the hero shows (#2632)", async () => {
  const { createHomeScreenMethods12 } =
    await import("./homeScreenMethods-12-sync-collection-hero-media.js");
  const expand = (item, classes = [], layoutMode = "modern") => {
    const attributes = {};
    const backdrop = {
      tagName: "IMG",
      dataset: { src: "catalog.jpg" },
      getAttribute: (name) => attributes[name] ?? null,
      setAttribute: (name, value) => (attributes[name] = value),
      removeAttribute: () => {},
      addEventListener: () => {}
    };
    const brand = { innerHTML: "" };
    const node = {
      classList: { add() {}, remove() {}, contains: (name) => classes.includes(name) },
      querySelector: (selector) =>
        selector.startsWith(".home-poster-expanded-backdrop")
          ? backdrop
          : selector === ".home-poster-expanded-brand"
            ? brand
            : null
    };
    const screen = {
      ...createHomeScreenMethods12(),
      layoutMode,
      isExpandablePosterNode: () => true,
      getNodeHeroSource: () => item
    };
    screen.hydrateFocusedPosterAssets(node);
    return { src: attributes.src, brand: brand.innerHTML };
  };
  const enriched = { heroMetaEnriched: true, background: "enriched.jpg", logo: "logo.png" };
  const expanded = expand(enriched);
  assert.equal(expanded.src, "enriched.jpg");
  assert.match(expanded.brand, /home-poster-expanded-logo" data-src="logo\.png"/);
  assert.equal(expand(enriched, ["has-landscape-artwork"]).src, "catalog.jpg");
  assert.deepEqual(expand(enriched, ["is-landscape"]), { src: "catalog.jpg", brand: "" });
  assert.equal(expand(enriched, [], "classic").src, "catalog.jpg");
  assert.equal(expand({ ...enriched, heroMetaEnriched: false }).src, "catalog.jpg");
  assert.equal(expand({ heroMetaEnriched: true }).src, "catalog.jpg");
});

test("ensureExpandedPosterLayers lazily mounts expanded card nodes in DOM order", async () => {
  const { createHomeScreenMethods12 } =
    await import("./homeScreenMethods-12-sync-collection-hero-media.js");
  const makeElement = (tagName, className = "") => {
    const attrs = {};
    const el = {
      tagName: tagName.toUpperCase(),
      className,
      dataset: {},
      children: [],
      innerHTML: "",
      setAttribute: (name, value) => {
        attrs[name] = value;
      },
      getAttribute: (name) => attrs[name] ?? null,
      get nextSibling() {
        const parent = el.parentNode;
        if (!parent) return null;
        const idx = parent.children.indexOf(el);
        return idx >= 0 && idx + 1 < parent.children.length ? parent.children[idx + 1] : null;
      },
      get firstChild() {
        return el.children[0] || null;
      },
      querySelector(selector) {
        const matchClass = selector.replace(/^\./, "");
        return el.children.find((child) => child.className.split(" ").includes(matchClass)) || null;
      },
      insertBefore(child, ref) {
        child.parentNode = el;
        const idx = ref ? el.children.indexOf(ref) : -1;
        if (idx >= 0) {
          el.children.splice(idx, 0, child);
        } else {
          el.children.push(child);
        }
        return child;
      }
    };
    return el;
  };
  const run = ({ dataset, withGradient = false, withLandscapeCopy = false }) => {
    const frame = makeElement("div", "home-poster-frame");
    frame.insertBefore(makeElement("img", "content-poster"), null);
    if (withGradient) {
      frame.insertBefore(makeElement("div", "home-poster-expanded-gradient"), null);
    }
    if (withLandscapeCopy) {
      frame.insertBefore(makeElement("div", "home-poster-landscape-copy"), null);
    }
    const node = {
      dataset,
      ownerDocument: { createElement: (tag) => makeElement(tag) },
      querySelector: (selector) => (selector === ".home-poster-frame" ? frame : null)
    };
    const screen = createHomeScreenMethods12();
    screen.ensureExpandedPosterLayers(node);
    const firstOrder = frame.children.map((child) => child.className);
    // Calling twice must be idempotent.
    screen.ensureExpandedPosterLayers(node);
    assert.deepEqual(
      frame.children.map((child) => child.className),
      firstOrder
    );
    return frame;
  };

  const portrait = run({
    dataset: {
      backdropSrc: "backdrop.jpg",
      posterSrc: "poster.jpg",
      logoSrc: "logo.png",
      itemTitle: "Show"
    }
  });
  assert.deepEqual(
    portrait.children.map((c) => c.className),
    [
      "content-poster",
      "home-poster-expanded-backdrop",
      "home-poster-trailer-layer",
      "home-poster-expanded-gradient",
      "home-poster-expanded-brand"
    ]
  );
  assert.equal(portrait.children[1].tagName, "IMG");
  assert.equal(portrait.children[1].dataset.src, "backdrop.jpg");
  assert.equal(portrait.children[1].getAttribute("decoding"), "async");
  assert.equal(portrait.children[1].getAttribute("loading"), "lazy");
  assert.match(portrait.children[4].innerHTML, /home-poster-expanded-logo" data-src="logo\.png"/);

  const landscapeFallback = run({
    dataset: { posterSrc: "poster.jpg", itemTitle: "Fallback" },
    withGradient: true,
    withLandscapeCopy: true
  });
  assert.deepEqual(
    landscapeFallback.children.map((c) => c.className),
    [
      "content-poster",
      "home-poster-expanded-backdrop",
      "home-poster-trailer-layer",
      "home-poster-expanded-gradient",
      "home-poster-expanded-brand",
      "home-poster-landscape-copy"
    ]
  );
  assert.equal(landscapeFallback.children[1].dataset.src, "poster.jpg");
  assert.match(landscapeFallback.children[4].innerHTML, /home-poster-expanded-title.*Fallback/);

  const noArtwork = run({ dataset: { itemTitle: "Empty" } });
  assert.equal(noArtwork.children[1].tagName, "DIV");
  assert.equal(noArtwork.children[1].className, "home-poster-expanded-backdrop placeholder");
});

test("slow TVs fade the expanded artwork in but never fade it while the card closes (#2633)", async () => {
  const css = await readFile(new URL("../../../../css/components-49.css", import.meta.url), "utf8");
  const fades = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(
    ([, selectors, body]) =>
      /performance-constrained/.test(selectors) &&
      /content-poster|home-poster-expanded-backdrop/.test(selectors) &&
      /transition:\s*opacity/.test(body)
  );
  assert.equal(fades.length, 1);
  const selectors = fades[0][1].replace(/\/\*[\s\S]*?\*\//g, "").split(",");
  selectors.forEach((selector) => assert.match(selector, /\.is-expanded/));
});
