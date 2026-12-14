import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// Issue #2069: Android TV's poster style draws the title under the artwork,
// like a catalog poster, instead of overlaying it on the image.

const here = (path) => new URL(path, import.meta.url);

async function loadContinueWatchingRenderer() {
  const hero = await readFile(here("./homeScreenHelpers-12-build-hero-indicators.js"), "utf8");
  const start = hero.indexOf("export function renderContinueWatchingCard");
  assert.ok(start >= 0, "renderContinueWatchingCard not found");
  const context = vm.createContext({
    LayoutPreferences: { get: () => ({}) },
    customPosterForItem: (item) => item,
    normalizeContinueWatchingItem: (item) => item,
    continueWatchingUsesEpisodeThumbnails: (style, useEpisodeThumbnails) =>
      useEpisodeThumbnails === true && style !== "poster",
    continueWatchingImageSources: (sources, options) =>
      options.useEpisodeThumbnails ? [sources.episodeThumbnail, sources.poster] : [sources.poster],
    isWatchProgressCompleted: (item) => item.progressFraction >= 0.9,
    isSeriesTypeForContinueWatching: (type) => type === "tv",
    uniqueNonEmptyValues: (values) => values.filter(Boolean),
    encodeHeroBackdropFallbacks: () => "",
    getTvRuntimePerformanceProfile: () => ({ isTvRuntime: false }),
    buildLazyImageAttributes: (src) => `src="${src}"`,
    posterFallbackAttributes: () => "",
    buildImageFallbackErrorHandler: () => "",
    normalizeTmdbBackdropUrl: (value) => value,
    normalizeTmdbPosterUrl: (value) => value,
    getContinueWatchingRenderItems: (list) => list,
    escapeHtml: String,
    escapeAttribute: String,
    t: (_key, _params, fallback) => fallback
  });
  vm.runInContext(hero.slice(start).replace(/^export /gm, ""), context);
  return vm.runInContext("({renderContinueWatchingCard})", context);
}

const item = (overrides = {}) => ({
  contentId: "tt1",
  id: "tt1",
  title: "Show",
  type: "tv",
  season: 1,
  episode: 2,
  episodeCode: "S1 E2",
  episodeTitle: "The Episode",
  poster: "https://posters.example/tt1",
  progressStatus: "21m left",
  progressFraction: 0.4,
  isNextUp: false,
  ...overrides
});

test("poster style renders the copy under the artwork with the episode code", async () => {
  const api = await loadContinueWatchingRenderer();
  const markup = api.renderContinueWatchingCard(item(), 0, {
    cardStyle: "poster",
    rowKey: "continue_watching"
  });

  assert.match(markup, /<\/div>\n\s*<div class="home-continue-copy home-continue-copy-below">/);
  assert.ok(markup.includes('class="home-continue-progress home-continue-progress-poster"'));
  assert.ok(markup.includes("S1 E2"));
  assert.ok(!markup.includes("home-continue-subtitle"), "episode title is not drawn under posters");
  assert.ok(
    !markup.includes("home-continue-badge"),
    "in-progress posters keep only the progress bar"
  );
  assert.ok(
    markup.indexOf('class="home-continue-title"') < markup.indexOf('class="home-continue-kicker"'),
    "title comes before the episode code in the poster copy"
  );
});

test("poster style keeps the badge for next-up cards and no progress bar", async () => {
  const api = await loadContinueWatchingRenderer();
  const markup = api.renderContinueWatchingCard(
    item({ isNextUp: true, progressStatus: "Next Up", progressFraction: 0 }),
    0,
    { cardStyle: "poster", rowKey: "continue_watching" }
  );

  assert.ok(markup.includes("home-continue-badge"));
  assert.ok(!markup.includes("home-continue-progress"));
});

test("card style keeps the overlaid copy and badge", async () => {
  const api = await loadContinueWatchingRenderer();
  const markup = api.renderContinueWatchingCard(item(), 0, {
    cardStyle: "card",
    rowKey: "continue_watching"
  });

  assert.ok(!markup.includes("home-continue-copy-below"));
  assert.ok(!markup.includes("home-continue-progress-poster"));
  assert.ok(markup.includes("home-continue-badge"));
  assert.ok(markup.includes("home-continue-subtitle"));
  assert.match(markup, /<div class="home-continue-copy">/);
});

// Issue #2081: Android blurs unwatched episodes, in progress or next up, while the
// card shows the episode's own still (continueWatchingShouldBlur).
test("unwatched episode stills are blurred like Android", async () => {
  const api = await loadContinueWatchingRenderer();
  const options = { cardStyle: "card", blurNextUp: true, useEpisodeThumbnails: true };
  const still = "https://stills.example/s1e2";
  const blurred = (overrides, extra = {}) =>
    api
      .renderContinueWatchingCard(item(overrides), 0, { ...options, ...extra })
      .includes("home-continue-card-blur-next-up");

  assert.ok(blurred({ episodeThumbnail: still }), "in-progress episode still");
  assert.ok(
    blurred({ episodeThumbnail: still, isNextUp: true, progressFraction: 0 }),
    "next-up episode still"
  );
  assert.ok(!blurred({ episodeThumbnail: still, progressFraction: 0.95 }), "completed episode");
  assert.ok(!blurred({}), "no episode still, the card shows series art");
  assert.ok(!blurred({ episodeThumbnail: still }, { blurNextUp: false }), "setting off");
  assert.ok(
    !blurred({ episodeThumbnail: still }, { useEpisodeThumbnails: false }),
    "episode thumbnails off"
  );
  assert.ok(
    !blurred({ episodeThumbnail: still }, { cardStyle: "poster" }),
    "poster style shows posters"
  );
  const backdrop = "https://backdrops.example/tt1";
  assert.ok(
    !blurred({ episodeThumbnail: backdrop, backdrop }),
    "series backdrop sent as the episode still"
  );
});
