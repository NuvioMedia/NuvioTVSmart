import assert from "node:assert/strict";
import test from "node:test";
import * as cheerio from "cheerio";

const storageMap = new Map();
globalThis.localStorage = {
  getItem: (key) => (storageMap.has(String(key)) ? storageMap.get(String(key)) : null),
  setItem: (key, value) => storageMap.set(String(key), String(value)),
  removeItem: (key) => storageMap.delete(String(key)),
  key: (index) => Array.from(storageMap.keys())[index] ?? null,
  get length() {
    return storageMap.size;
  }
};

globalThis.HTMLElement = class HTMLElement {};
globalThis.document = {
  documentElement: {
    dir: "ltr",
    lang: "en",
    dataset: {},
    style: { setProperty: () => {} },
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  body: {
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {}
};

globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  navigator: { language: "en-US", languages: ["en-US"] }
};

const { renderImdbBadge } = await import("./metaDetailsScreenHelpers-04-detect-quality.js");
const { createMetaDetailsScreenMethods07 } =
  await import("./metaDetailsScreenMethods-07-merge-stream-items.js");
const { createMetaDetailsScreenMethods08 } =
  await import("./metaDetailsScreenMethods-08-render-external-ratings-row.js");
const { createMetaDetailsScreenMethods09 } =
  await import("./metaDetailsScreenMethods-09-render-series-insight-section.js");
const { createMetaDetailsScreenMethods16 } =
  await import("./metaDetailsScreenMethods-16-render-comments-section.js");
const { createMetaDetailsScreenMethods20 } =
  await import("./metaDetailsScreenMethods-20-stop-trailer-playback.js");

const XSS = "<script>alert(1)</script>";

function createContainer() {
  return { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
}

test("renderImdbBadge escapes HTML metacharacters", () => {
  const badgeHtml = renderImdbBadge(`8.4${XSS}`);
  assert.equal(badgeHtml.includes("<script>"), false);
});

test("renderMovieLayout closes #detailCompanySectionsMount and attribute-escapes backdrop style URL", () => {
  const methods = createMetaDetailsScreenMethods08();
  const container = createContainer();
  const ctx = {
    container,
    params: {},
    renderMovieHeroMarkup: () => '<div class="hero">Hero</div>',
    renderMovieInsightSection: () => '<div class="insight">Insight</div>',
    renderStandaloneCommentsSection: () => '<div class="comments">Comments</div>',
    renderCompanySections: () => '<div class="companies">Comp</div>',
    getTrailerShellStateClasses: () => "",
    bindDetailChrome: () => {},
    pendingFocusRestore: true
  };

  methods.renderMovieLayout.call(ctx, {
    id: "tt1",
    type: "movie",
    name: "Sample Movie",
    background: 'https://img.example/bg.jpg");background:url(javascript:1)<script>'
  });

  const html = container.innerHTML;
  assert.match(
    html,
    /<div id="detailCompanySectionsMount"><div class="companies">Comp<\/div><\/div>/,
    "#detailCompanySectionsMount must have a matching closing </div>"
  );
  const openDivs = (html.match(/<div\b/g) || []).length;
  const closeDivs = (html.match(/<\/div>/g) || []).length;
  assert.equal(openDivs, closeDivs, "All rendered <div> tags must be balanced");
  assert.equal(
    html.includes("<script>"),
    false,
    "backdrop style attribute must escape HTML metacharacters"
  );
});

test("renderSeriesLayout attribute-escapes backdrop style URL", () => {
  const methods = createMetaDetailsScreenMethods07();
  const container = createContainer();
  const ctx = {
    container,
    params: {},
    episodes: [],
    selectedSeason: 1,
    pendingFocusRestore: true,
    renderSeriesHeroMarkup: () => '<div class="hero">Hero</div>',
    renderSeriesInsightSection: () => "",
    renderStandaloneCommentsSection: () => "",
    renderCompanySections: () => "",
    renderSeasonButtons: () => "",
    renderEpisodeCards: () => "",
    getSelectedSeasonEpisodes: () => [],
    getRememberedEpisodeIndex: () => 0,
    getTrailerShellStateClasses: () => "",
    scheduleEpisodeVirtualizationSync: () => {},
    bindDetailChrome: () => {}
  };

  methods.renderSeriesLayout.call(ctx, {
    id: "tt2",
    type: "series",
    name: "Sample Series",
    background: 'https://img.example/bg.jpg");background:url(javascript:1)<script>'
  });

  const html = container.innerHTML;
  assert.equal(
    html.includes("<script>"),
    false,
    "backdrop style attribute must escape HTML metacharacters"
  );
  assert.equal(html.includes('bg.jpg")'), false, "backdrop style attribute must escape quotes");
});

const ADDON_URL_PAYLOAD = 'x" onerror="alert(1)';

test("renderHeroSection keeps an addon logo URL inside the src attribute", () => {
  const methods = createMetaDetailsScreenMethods07();
  const ctx = {
    params: { itemType: "movie" },
    isSavedInLibrary: false,
    isMarkedWatched: false,
    heroCreditLine: () => "",
    renderExternalRatingsRow: () => "",
    renderResumeIndicator: () => "",
    getActiveResumeProgress: () => null,
    renderRatingButton: () => "",
    renderHeroMetaRows: () => "",
    renderLibraryGlyph: () => "",
    renderWatchedGlyph: () => "",
    renderPlayGlyph: () => "",
    renderTrailerGlyph: () => ""
  };

  const previousWarn = console.warn;
  console.warn = () => {};
  let html;
  try {
    html = methods.renderHeroSection.call(ctx, {
      meta: {
        id: "tt1",
        type: "movie",
        name: "Demo",
        description: "Demo",
        logo: ADDON_URL_PAYLOAD
      },
      playLabel: "Play"
    });
  } finally {
    console.warn = previousWarn;
  }

  const $ = cheerio.load(html);
  const logo = $(".series-detail-logo");
  assert.equal(logo.length, 1);
  assert.equal(logo.attr("src"), ADDON_URL_PAYLOAD);
  assert.equal(logo.attr("onerror"), undefined);
});

test("renderCompanyLogosSection keeps an addon company logo URL inside the src attribute", () => {
  const methods = createMetaDetailsScreenMethods16();
  const html = methods.renderCompanyLogosSection([{ name: "Acme", logo: ADDON_URL_PAYLOAD }]);
  const $ = cheerio.load(html);
  const logo = $(".detail-company-card img");
  assert.equal(logo.length, 1);
  assert.equal(logo.attr("src"), ADDON_URL_PAYLOAD);
  assert.doesNotMatch(
    String(logo.attr("onerror") || ""),
    /alert/,
    "the logo URL must not reach the error handler"
  );
});

test("renderCompanyLogosSection keeps the company name as a hidden fallback for a failed logo", () => {
  const methods = createMetaDetailsScreenMethods16();
  const html = methods.renderCompanyLogosSection([
    { name: "Acme <Studios>", logo: "https://image.tmdb.org/t/p/w500/acme.png" },
    { name: "", logo: "/nameless.png" },
    { name: "Text Only", logo: "" }
  ]);
  const $ = cheerio.load(html);
  const cards = $(".detail-company-card");
  assert.equal(cards.length, 3);

  const withLogo = cards.eq(0);
  const fallback = withLogo.find("img + span");
  assert.equal(fallback.length, 1, "a logo card must carry its name right after the image");
  assert.equal(fallback.text(), "Acme <Studios>");
  assert.equal(fallback.attr("hidden"), "hidden");

  const runErrorHandler = (image) => new Function(withLogo.find("img").attr("onerror")).call(image);
  const span = { hidden: true };
  let removed = false;
  runErrorHandler({
    nextElementSibling: span,
    remove() {
      removed = true;
    }
  });
  assert.equal(span.hidden, false, "a failed logo must reveal the company name");
  assert.equal(removed, true, "a failed logo must not stay as a blank placeholder");

  assert.equal(cards.eq(1).find("span").length, 0, "a nameless logo has no fallback text to show");
  assert.equal(cards.eq(2).find("img").length, 0);
  assert.equal(cards.eq(2).find("span").attr("hidden"), undefined);
});

const ADDON_CAST_ID_PAYLOAD = '"><img src=x onerror=alert(1)>';

test("renderSeriesCastTrack keeps an addon cast id inside the data-cast-id attribute", () => {
  const methods = createMetaDetailsScreenMethods09();
  const html = methods.renderSeriesCastTrack.call({
    castItems: [
      { name: "Valid Actor", character: "Lead", tmdbId: 12345, photo: "" },
      { name: "Payload Actor", character: "Villain", tmdbId: ADDON_CAST_ID_PAYLOAD, photo: "" }
    ]
  });

  const $ = cheerio.load(html);
  const cards = $(".movie-cast-card");
  assert.equal(cards.length, 2);
  assert.equal(cards.eq(0).attr("data-cast-id"), "12345", "valid cast ids must be preserved");
  assert.equal(cards.eq(1).attr("data-cast-id"), ADDON_CAST_ID_PAYLOAD);
  assert.equal($("img").length, 0, "cast id payload must not create an img element");
  assert.equal($("[onerror]").length, 0, "cast id payload must not create an onerror handler");
});

test("the cast row separates the leading people from the cast", () => {
  const row = (...people) =>
    cheerio.load(
      createMetaDetailsScreenMethods09().renderSeriesCastTrack.call({
        castItems: people.map(([name, character, tmdbId]) => ({ name, character, tmdbId }))
      })
    );
  const $ = row(["Ann", "Director", 1], ["Cid", "Writer", 1], ["Ann", "Herself", 1]);
  assert.equal($(".movie-cast-divider").length, 1);
  assert.equal($(".movie-cast-divider").prevAll(".movie-cast-card").length, 1);
  const keys = $(".movie-cast-card")
    .toArray()
    .map((card) => $(card).attr("data-cast-key"));
  assert.deepEqual(keys, ["Director:1", "Writer:1", "1"]);
  assert.equal($(".movie-cast-card").attr("data-cast-role"), "Director");
  assert.equal(row(["Ann", "Director", 1])(".movie-cast-divider").length, 0);
  assert.equal(row(["Bob", "Hero", 2])(".movie-cast-divider").length, 0);
});

test("stream chooser keeps an addon logo URL inside the src attribute", () => {
  const methods = createMetaDetailsScreenMethods20();
  const renderChooser = (
    renderMethod,
    pendingKey,
    pending = { streams: [], addonFilter: "all", loading: false }
  ) => {
    const mount = { innerHTML: "" };
    const ctx = {
      container: { querySelector: () => mount, querySelectorAll: () => [] },
      meta: { name: "Demo", logo: ADDON_URL_PAYLOAD, genres: [] },
      [pendingKey]: pending,
      getFilteredEpisodeStreams: () => [],
      applyStreamChooserFocus() {}
    };
    methods[renderMethod].call(ctx);
    return cheerio.load(mount.innerHTML);
  };

  const movieLogo = renderChooser("renderMovieStreamChooser", "pendingMovieSelection")
    .root()
    .find(".series-stream-logo");
  assert.equal(movieLogo.length, 1);
  assert.equal(movieLogo.attr("src"), ADDON_URL_PAYLOAD);
  assert.equal(movieLogo.attr("onerror"), undefined);

  const episodeLogo = renderChooser("renderEpisodeStreamChooser", "pendingEpisodeSelection", {
    streams: [],
    addonFilter: "all",
    loading: false,
    episode: { season: 1, episode: 1, title: "Pilot" }
  })
    .root()
    .find(".series-stream-logo");
  assert.equal(episodeLogo.length, 1);
  assert.equal(episodeLogo.attr("src"), ADDON_URL_PAYLOAD);
  assert.equal(episodeLogo.attr("onerror"), undefined);
});

test("series hero offers watched only for released regular episodes and distinguishes starting from continuing", () => {
  const screen = {
    ...createMetaDetailsScreenMethods07(),
    renderHeroSection: (props) => props,
    getActiveResumeProgress: () => null,
    nextEpisodeToWatch: { season: 1, episode: 1 },
    watchedEpisodeKeys: new Set()
  };
  const hero = (videos) => screen.renderSeriesHeroMarkup({ type: "series", videos });
  const first = { id: "tt1:1:1", season: 1, episode: 1, released: "2020-01-01" };
  assert.equal(hero([]).showWatchedButton, false);
  assert.equal(hero([{ ...first, season: 0, id: "tt1:0:1" }]).showWatchedButton, false);
  assert.equal(hero([{ ...first, released: "2999-01-01" }]).showWatchedButton, false);
  assert.equal(hero([first]).showWatchedButton, true);
  assert.match(hero([first]).playLabel, /Play S1 E1/);
  screen.watchedEpisodeKeys.add("1:1");
  screen.nextEpisodeToWatch.episode = 2;
  assert.match(hero([first]).playLabel, /Next S1E2/);
});
