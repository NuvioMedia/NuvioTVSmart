import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const {
  buildHeroDisplayModel,
  buildModernHeroPresentation,
  renderMetaTokens,
  renderModernHeroPrimary
} = await import("./homeScreenHelpers-11-build-hero-display-model.js");

const prefs = { homeImdbRatingsVisibility: "both", detailImdbRatingsVisibility: "both" };
const hero = {
  id: "tt1",
  type: "series",
  name: "Show",
  genres: ["Drama", "Crime"],
  releaseInfo: "2020-",
  imdbRating: "8.4",
  ageRating: "TV-MA",
  status: "Ended"
};

test("Classic hero puts badges and IMDb in one row like Android", () => {
  const display = buildHeroDisplayModel(hero, "classic", prefs);
  assert.deepEqual(display.chips, []);
  assert.ok(display.metaPrimary.every((token) => typeof token === "string"));
  assert.equal(display.metaSecondary[0].badges[0], "TV-MA");
  assert.equal(display.metaSecondary[1].imdb, "8.4");
  assert.match(renderMetaTokens(display.metaSecondary), /home-modern-hero-badge/);
});

test("without badges IMDb stays in the first row", () => {
  const display = buildHeroDisplayModel({ ...hero, ageRating: "", status: "" }, "classic", prefs);
  assert.deepEqual(display.metaSecondary, []);
  assert.equal(display.metaPrimary.at(-1).imdb, "8.4");
});

test("Modern hero has no divider before IMDb like Android", () => {
  const dots = (trailingMeta) =>
    renderModernHeroPrimary({
      leadingMeta: ["Movie", "Drama"],
      trailingMeta,
      showImdbPrimary: true,
      imdbText: "8.4"
    }).split("home-hero-dot").length - 1;
  assert.equal(dots(["58m", "2021"]), 2);
  assert.equal(dots([]), 1);
});

test("the Classic hero shows the year only, the Modern one the full movie date", () => {
  const movie = {
    ...hero,
    type: "movie",
    releaseInfo: "2024",
    released: "2024-03-01T00:00:00.000Z"
  };
  assert.ok(buildHeroDisplayModel(movie, "classic", prefs).metaPrimary.includes("2024"));
  assert.ok(!buildModernHeroPresentation(movie, prefs).trailingMeta.includes("2024"));
});
