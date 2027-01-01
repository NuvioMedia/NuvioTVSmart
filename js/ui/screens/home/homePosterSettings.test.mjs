import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { posterShape } = await import("../../components/posterGrid.js");

test("poster settings are read once per layout, stay fresh, and preserve card markup", async () => {
  let reads = 0;
  let pattern = "https://posters.example/a/{imdb_id}";
  let locale = "it";
  const context = vm.createContext({
    LayoutPreferences: {
      get() {
        reads++;
        return { customPosterUrlPattern: pattern, customPosterEnabledScreens: ["home"] };
      }
    },
    Router: { getCurrent: () => "home" },
    I18n: { getLocale: () => locale },
    Platform: { isTizen: () => false, isWebOS: () => false, isTv: () => false },
    isCollectionFolderItem: () => false,
    posterShape,
    normalizeCatalogItem: (item) => item,
    firstNonEmpty: (...values) => values.find(Boolean) || "",
    buildPosterSubtitle: () => "",
    cardSizedTmdbBackdropUrl: (value) => value,
    normalizeTmdbBackdropUrl: (value) => value,
    normalizeTmdbPosterUrl: (value) => value,
    isTitleItemWatched: () => false,
    escapeHtml: String,
    escapeAttribute: String,
    buildLazyImageAttributes: (src, { defer = false } = {}) =>
      defer ? `data-src="${src}"` : `src="${src}"`,
    getTvRuntimePerformanceProfile: () => ({ isTvRuntime: false }),
    isMediaServerResumeRow: () => false,
    uniqueNonEmptyValues: (values) => Array.from(new Set(values.filter(Boolean))),
    encodeHeroBackdropFallbacks: (sources) => sources.map(encodeURIComponent).join("|"),
    buildImageFallbackErrorHandler: () => ""
  });
  const poster = await readFile(
    new URL("../../../core/poster/customPoster.js", import.meta.url),
    "utf8"
  );
  const cards = await readFile(
    new URL("./homeScreenHelpers-15-create-poster-card-markup.js", import.meta.url),
    "utf8"
  );
  const layout = await readFile(new URL("./modernHomeLayout.js", import.meta.url), "utf8");
  vm.runInContext(
    [
      poster.slice(poster.indexOf("const prepared =")).replace(/^export /gm, ""),
      cards
        .slice(cards.indexOf("export function createPosterCardMarkup"))
        .replace(/^export /gm, ""),
      layout.replace(/^import [^;]+;/gm, "").replace(/^export /gm, "")
    ].join("\n"),
    context
  );
  const api = vm.runInContext("({renderModernHomeLayout, createPosterCardMarkup})", context);
  const options = {
    rows: [
      {
        type: "movie",
        catalogId: "test",
        result: {
          data: {
            items: Array.from({ length: 20 }, (_, index) => ({
              id: `tt${index}`,
              type: "movie",
              name: `Title ${index}`,
              poster: "original"
            }))
          }
        }
      }
    ],
    rowItemLimit: 20,
    createPosterCardMarkup: api.createPosterCardMarkup,
    renderContinueWatchingSection: () => "",
    formatCatalogRowTitle: () => "Test",
    escapeHtml: String,
    escapeAttribute: String
  };
  const next = api.renderModernHomeLayout(options).markup;
  assert.equal(reads, 1);
  const previous = api.renderModernHomeLayout({
    ...options,
    createPosterCardMarkup: (...args) => api.createPosterCardMarkup(...args.slice(0, 11))
  }).markup;
  assert.equal(reads, 22, "legacy card callers must retain their default settings lookup");
  assert.equal(next, previous, "batching settings must not change generated HTML");
  pattern = "https://posters.example/b/{imdb_id}";
  const refreshed = api.renderModernHomeLayout(options).markup;
  assert.equal(reads, 23);
  assert.ok(refreshed.includes("https://posters.example/b/tt0"));
  assert.ok(
    !refreshed.includes("https://posters.example/a/"),
    "a later render must read current profile settings"
  );

  // Home's row cache: an unchanged row is neither rebuilt nor sent to the parser.
  let built = 0;
  const watched = new Set();
  const cached = {
    ...options,
    rowMarkupCache: new WeakMap(),
    watchedTitleIds: watched,
    createPosterCardMarkup: (...args) => (built++, api.createPosterCardMarkup(...args))
  };
  context.unchangedHomeRowMarkup = (rowKey) => `<stub ${rowKey}>`;
  const first = api.renderModernHomeLayout(cached);
  assert.equal(built, 20);
  assert.equal(first.domMarkup, first.markup, "nothing is mounted yet");
  const second = api.renderModernHomeLayout({ ...cached, mountedRowMarkups: first.rowMarkups });
  assert.equal(built, 20, "an unchanged row must not be rebuilt");
  assert.equal(second.markup, first.markup);
  assert.ok(second.domMarkup.includes("<stub ") && !second.domMarkup.includes("Title 0"));
  api.renderModernHomeLayout({ ...cached, watchedTitleIds: new Set() });
  assert.equal(built, 40, "new watched state must rebuild the row");
  const sameWatched = new Set();
  api.renderModernHomeLayout({ ...cached, watchedTitleIds: sameWatched });
  assert.equal(built, 60);
  locale = "en";
  api.renderModernHomeLayout({ ...cached, watchedTitleIds: sameWatched });
  assert.equal(built, 80, "a language change must rebuild the row's translated labels");
  locale = "it";
  pattern = "https://posters.example/c/{imdb_id}";
  assert.ok(api.renderModernHomeLayout(cached).markup.includes("https://posters.example/c/tt0"));
  const moreItems = structuredClone(options.rows);
  assert.ok(
    api
      .renderModernHomeLayout({ ...cached, rows: moreItems, mountedRowMarkups: first.rowMarkups })
      .domMarkup.includes("Title 0"),
    "a refreshed item list is rendered and parsed again"
  );
});

test("landscape artwork keeps its own branding while backdrop fallbacks retain overlays", async () => {
  const context = vm.createContext({
    Router: { getCurrent: () => "home" },
    getTvRuntimePerformanceProfile: () => ({ isTvRuntime: false }),
    isCollectionFolderItem: () => false,
    posterShape,
    customPosterForItem: (item) => item,
    normalizeCatalogItem: (item) => item,
    firstNonEmpty: (...values) => values.find(Boolean) || "",
    buildPosterSubtitle: () => "2026",
    cardSizedTmdbBackdropUrl: (value) => value,
    normalizeTmdbBackdropUrl: (value) => value,
    normalizeTmdbPosterUrl: (value) => value,
    isTitleItemWatched: () => false,
    escapeHtml: String,
    escapeAttribute: String,
    buildLazyImageAttributes: (src) => `src="${src}"`,
    LayoutPreferences: { get: () => ({}) },
    uniqueNonEmptyValues: (values) => Array.from(new Set(values.filter(Boolean))),
    encodeHeroBackdropFallbacks: (sources) => sources.map(encodeURIComponent).join("|"),
    buildImageFallbackErrorHandler: () => ""
  });
  const source = await readFile(
    new URL("./homeScreenHelpers-15-create-poster-card-markup.js", import.meta.url),
    "utf8"
  );
  vm.runInContext(
    source
      .slice(source.indexOf("export function createPosterCardMarkup"))
      .replace(/^export /gm, ""),
    context
  );
  // Android "Always Backdrop with Logo for Landscape Posters": supplied
  // landscape artwork is ignored and the backdrop gets the logo/title overlay.
  const ignored = context.createPosterCardMarkup(
    {
      id: "tt1",
      name: "Title",
      poster: "poster.png",
      background: "backdrop.png",
      landscapePoster: "landscape.png"
    },
    0,
    0,
    "movie",
    { homeCatalogKey: "test" },
    true,
    "modern",
    false,
    true,
    false,
    null,
    { alwaysShowLandscapeClearlogo: true }
  );
  assert.ok(!ignored.includes("has-landscape-artwork"));
  for (const [shape, landscapeMode, expected] of [
    ["square", false, "is-shape-square"],
    ["landscape", false, "is-shape-landscape"],
    ["square", true, "is-landscape"]
  ]) {
    const [, classes] = context
      .createPosterCardMarkup(
        { id: "tt1", name: "Title", poster: "poster.png", posterShape: shape },
        0,
        0,
        "movie",
        { homeCatalogKey: "test" },
        true,
        "classic",
        false,
        landscapeMode
      )
      .match(/class="([^"]*)"/);
    assert.deepEqual(
      classes.split(" ").filter((name) => /shape|landscape/.test(name)),
      [expected]
    );
  }
  assert.ok(!ignored.includes("landscape.png"));
  assert.ok(ignored.includes('class="home-poster-landscape-copy"'));
  for (const logo of ["", "logo.png"]) {
    for (const expanded of [false, true]) {
      for (const landscape of [false, true]) {
        const render = (landscapePoster, row = {}) =>
          context.createPosterCardMarkup(
            {
              id: "tt1",
              name: "Title",
              poster: "poster.png",
              background: "backdrop.png",
              landscapePoster,
              logo
            },
            0,
            0,
            "movie",
            { homeCatalogKey: "test", ...row },
            true,
            "modern",
            expanded,
            landscape
          );
        const supplied = render("landscape.png");
        assert.ok(supplied.includes("has-landscape-artwork"));
        assert.ok(!supplied.includes('class="home-poster-landscape-copy"'));
        assert.equal(
          supplied.includes('class="home-poster-expanded-brand"'),
          expanded,
          "expanded brand mounts on expand to stay available over trailers"
        );
        assert.equal(supplied.includes('class="home-poster-expanded-backdrop"'), expanded);
        assert.equal(supplied.includes('class="home-poster-trailer-layer"'), expanded);
        assert.equal(supplied.includes('class="home-poster-expanded-gradient"'), expanded);
        if (!expanded) {
          assert.ok(supplied.includes('data-backdrop-src="landscape.png"'));
          assert.ok(supplied.includes(`data-logo-src="${logo}"`));
        }
        const fallback = render("");
        assert.ok(!fallback.includes("has-landscape-artwork"));
        assert.equal(fallback.includes('class="home-poster-landscape-copy"'), landscape);
        assert.equal(
          fallback.includes('class="home-poster-expanded-gradient"'),
          expanded || landscape,
          "modern landscape fallback keeps its gradient behind the resting title/logo overlay"
        );
        assert.ok(
          !render("landscape.png", { suppressPosterText: true }).includes(
            'class="home-poster-landscape-copy"'
          )
        );
        assert.ok(supplied.includes('aria-label="Title"'));
      }
    }
  }
});

test("landscape artwork stays unobscured until the card trailer is revealed", async () => {
  const { load } = await import("cheerio");
  const { default: postcss } = await import("postcss");
  const rules = [];
  for (const file of ["components-14.css", "components-17.css"]) {
    const css = await readFile(new URL(`../../../../css/${file}`, import.meta.url), "utf8");
    postcss.parse(css).walkRules((rule) => {
      rule.walkDecls("display", (decl) => {
        for (const selector of rule.selectors) {
          if (
            /\.home-poster-expanded-(gradient|brand)(?![\w-])/.test(selector) &&
            !selector.includes("::")
          ) {
            rules.push({ selector, value: decl.value });
          }
        }
      });
    });
  }
  for (const artwork of [false, true]) {
    for (const expanded of [false, true]) {
      for (const trailer of [false, true]) {
        const $ = load(
          `<div class="home-screen-shell home-layout-modern"><article class="home-poster-card is-landscape ${artwork ? "has-landscape-artwork" : ""} ${expanded ? "is-expanded" : ""} ${trailer ? "is-trailer-active" : ""}"><div class="home-poster-expanded-gradient"></div><div class="home-poster-expanded-brand"></div></article></div>`
        );
        for (const part of ["gradient", "brand"]) {
          const element = $(`.home-poster-expanded-${part}`);
          let display;
          let specificity = -1;
          for (const rule of rules) {
            // These display selectors use classes only; :not contributes its argument's class.
            const weight = (rule.selector.match(/\./g) || []).length;
            if (element.is(rule.selector) && weight >= specificity) {
              display = rule.value;
              specificity = weight;
            }
          }
          assert.equal(
            display,
            artwork && !trailer ? "none" : part === "gradient" || expanded ? "block" : "none",
            `${part}: artwork=${artwork}, expanded=${expanded}, trailer=${trailer}`
          );
        }
      }
    }
  }
});

test("a fullscreen hero trailer hides the hero gradients with the rows (#2487)", async () => {
  const { load } = await import("cheerio");
  const { default: postcss } = await import("postcss");
  const css = (
    await Promise.all(
      ["components-17.css", "components-71.css"].map((file) =>
        readFile(new URL(`../../../../css/${file}`, import.meta.url), "utf8")
      )
    )
  ).join("\n");
  const hidden = [];
  postcss.parse(css).walkDecls("opacity", (decl) => {
    if (decl.value === "0") hidden.push(...decl.parent.selectors);
  });
  for (const fullscreen of [false, true]) {
    for (const playing of [false, true]) {
      const $ = load(
        `<div class="home-screen-shell home-layout-modern ${fullscreen ? "home-modern-fullscreen-backdrop" : ""}"><section class="home-modern-stage ${playing ? "is-hero-trailer-active" : ""}"><div class="home-modern-hero-media"><canvas class="artwork-edge"></canvas></div><div class="home-modern-rows-viewport"></div></section></div>`
      );
      const isHidden = (target, pseudo) =>
        hidden.some(
          (selector) =>
            (pseudo ? selector.endsWith(pseudo) : !selector.includes("::")) &&
            $(target).is(selector.slice(0, -pseudo.length || undefined))
        );
      const label = `fullscreen=${fullscreen}, playing=${playing}`;
      assert.equal(isHidden(".home-modern-hero-media", "::before"), fullscreen && playing, label);
      assert.equal(isHidden(".home-modern-hero-media", "::after"), fullscreen && playing, label);
      assert.equal(isHidden(".home-modern-rows-viewport", ""), fullscreen && playing, label);
      assert.equal(isHidden(".artwork-edge", ""), fullscreen && playing, label);
    }
  }
});

test("catalog normalization separates card and hero artwork and survives enrichment (#1999)", async () => {
  const source = await readFile(
    new URL("./homeScreenHelpers-08-partition-continue-watching-rows.js", import.meta.url),
    "utf8"
  );
  const context = vm.createContext({
    firstNonEmpty: (...values) => values.find(Boolean) || "",
    prettyId: String,
    parseRuntimeMinutes: Number,
    resolveImdbRating: () => null
  });
  vm.runInContext(
    source.slice(source.indexOf("export function normalizeCatalogItem")).replace(/^export /gm, ""),
    context
  );
  const normalize = context.normalizeCatalogItem;

  const backgroundOnly = normalize({ id: "a", poster: "poster.jpg", background: "hero.jpg" });
  assert.equal(backgroundOnly.landscapePoster, "");
  assert.equal(backgroundOnly.background, "hero.jpg");

  const landscapeOnly = normalize({ id: "a", poster: "poster.jpg", landscapePoster: "wide.jpg" });
  assert.equal(landscapeOnly.background, "wide.jpg");

  const enriched = normalize({
    ...normalize({ id: "a", poster: "poster.jpg" }),
    background: "hero.jpg"
  });
  assert.equal(enriched.background, "hero.jpg");
  assert.equal(enriched.frozenBackdropUrl, "poster.jpg");
  assert.equal(enriched.landscapePoster, "");
});

test("Home cards keep the addon raw poster and artwork alternates as error fallbacks", async () => {
  const context = vm.createContext({
    Router: { getCurrent: () => "home" },
    getTvRuntimePerformanceProfile: () => ({ isTvRuntime: true }),
    isCollectionFolderItem: () => false,
    posterShape,
    customPosterForItem: (item) => item,
    normalizeCatalogItem: (item) => item,
    firstNonEmpty: (...values) => values.find(Boolean) || "",
    buildPosterSubtitle: () => "",
    cardSizedTmdbBackdropUrl: (value) => value,
    normalizeTmdbBackdropUrl: (value) => String(value || "").replace("/original/", "/w1280/"),
    normalizeTmdbPosterUrl: (value) => String(value || "").replace("/original/", "/w500/"),
    isTitleItemWatched: () => false,
    escapeHtml: String,
    escapeAttribute: (value) =>
      String(value)
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;"),
    buildLazyImageAttributes: (src, { defer = false } = {}) =>
      defer ? `data-src="${src}" loading="lazy" decoding="async"` : `src="${src}"`,
    LayoutPreferences: { get: () => ({}) },
    uniqueNonEmptyValues: (values) => Array.from(new Set(values.filter(Boolean))),
    encodeHeroBackdropFallbacks: (sources) => sources.map(encodeURIComponent).join("|"),
    buildImageFallbackErrorHandler: () => "FALLBACK_HANDLER"
  });
  const source = await readFile(
    new URL("./homeScreenHelpers-15-create-poster-card-markup.js", import.meta.url),
    "utf8"
  );
  vm.runInContext(
    source
      .slice(source.indexOf("export function createPosterCardMarkup"))
      .replace(/^export /gm, ""),
    context
  );
  const markup = context.createPosterCardMarkup(
    {
      id: "tt1",
      name: "Title",
      poster: "https://poster.example/tt1.jpg",
      rawPosterUrl: "https://image.tmdb.org/t/p/original/fallback.jpg",
      background: "https://image.tmdb.org/t/p/original/background.jpg"
    },
    0,
    0,
    "movie",
    { homeCatalogKey: "test" },
    true,
    "modern",
    false,
    false,
    true
  );
  assert.match(
    markup,
    /<img class="content-poster" data-src="https:\/\/poster\.example\/tt1\.jpg"/
  );
  const fallbacks = [
    encodeURIComponent("https://image.tmdb.org/t/p/w500/fallback.jpg"),
    encodeURIComponent("https://image.tmdb.org/t/p/w500/background.jpg")
  ].join("|");
  assert.ok(markup.includes(`data-fallback-srcs="${fallbacks}"`));
  assert.ok(markup.includes('onerror="FALLBACK_HANDLER"'));

  const backgroundOnly = context.createPosterCardMarkup(
    {
      id: "tt2",
      name: "Background Only",
      background: "https://image.tmdb.org/t/p/original/background.jpg"
    },
    0,
    1,
    "movie",
    { homeCatalogKey: "test" },
    true,
    "modern",
    false,
    false,
    true
  );
  assert.match(
    backgroundOnly,
    /<img class="content-poster" data-src="https:\/\/image\.tmdb\.org\/t\/p\/w500\/background\.jpg"/
  );
});
