import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { buildClassicExpandedPosterCopy } from "./classicExpandedPosterCopy.js";

test("the expanded Classic label shows type, genre, year range and IMDb, the age rating and the description", () => {
  const copy = buildClassicExpandedPosterCopy(
    {
      type: "series",
      genres: ["Drama"],
      releaseInfo: "2019-2023",
      imdbRating: "8.44",
      ageRating: "TV-MA",
      description: "Plot"
    },
    { showImdbRatings: true }
  );
  assert.deepEqual(copy.tokens, ["Series", "Drama", "2019–2023", "8.4"]);
  assert.equal(copy.ageRating, "TV-MA");
  assert.match(copy.markup, /home-poster-expanded-description[^>]*>Plot</);
  assert.deepEqual(
    buildClassicExpandedPosterCopy(
      { type: "movie", releaseInfo: "2026", imdbRating: "7" },
      { showImdbRatings: false }
    ).tokens,
    ["Movie", "2026"]
  );
});

async function loadMethods(file, factory) {
  const source = (await readFile(new URL(file, import.meta.url), "utf8"))
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");
  const context = vm.createContext({ internals: {}, console });
  vm.runInContext(`${source}\nthis.api = ${factory}();`, context);
  return context.api;
}

test("Classic posters expand and play their trailer in the card, Grid never expands", async () => {
  const api11 = await loadMethods(
    "./homeScreenMethods-11-enrich-current-hero-async.js",
    "createHomeScreenMethods11"
  );
  const api12 = await loadMethods(
    "./homeScreenMethods-12-sync-collection-hero-media.js",
    "createHomeScreenMethods12"
  );
  const node = { classList: { contains: (name) => name === "home-poster-card" } };
  const screen = (layoutMode) =>
    Object.assign(Object.create({ ...api11, ...api12 }), {
      layoutMode,
      shouldSuppressAutomaticTrailerPlayback: () => false
    });
  assert.equal(screen("classic").isExpandablePosterNode(node), true);
  assert.equal(screen("modern").isExpandablePosterNode(node), true);
  assert.equal(screen("grid").isExpandablePosterNode(node), false);
  assert.deepEqual(
    {
      ...screen("classic").getFocusedPosterFlowConfig({
        focusedPosterBackdropExpandEnabled: true,
        focusedPosterBackdropTrailerEnabled: true
      })
    },
    { shouldExpand: true, shouldPreviewTrailer: true, trailerTarget: "expanded_card" }
  );
  assert.equal(
    screen("classic").getFocusedPosterFlowConfig({ focusedPosterBackdropExpandEnabled: false })
      .shouldExpand,
    false
  );
});
