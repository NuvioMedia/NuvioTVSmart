import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { buildLegacyHomeSizingStyle } =
  await import("./homeScreenHelpers-01-modern-sidebar-pill-auto-collapse-ms.js");

const vars = (prefs, layout) =>
  Object.fromEntries(
    buildLegacyHomeSizingStyle(prefs, layout)
      .split(";")
      .map((entry) => entry.split(":"))
  );

test("Classic and Grid Home follow the Poster Card Style like Android", () => {
  const classic = vars({ posterCardWidthDp: 126, posterCardCornerRadiusDp: 4 }, "classic");
  assert.equal(classic["--home-poster-width"], "340px");
  assert.equal(classic["--home-poster-height"], "510px");
  assert.equal(classic["--home-poster-radius"], "8px");
  assert.equal(classic["--home-collection-width"], "302px");
  assert.equal(classic["--home-continue-width"], "538px");
  assert.equal(classic["--home-continue-height"], "302px");

  const wide = vars({ posterCardWidthDp: 126, continueWatchingCardStyle: "wide" }, "classic");
  assert.equal(wide["--home-continue-width"], "756px");

  const landscape = vars(
    { posterCardWidthDp: 126, modernLandscapePostersEnabled: true },
    "classic"
  );
  assert.equal(landscape["--home-poster-width"], "510px");
  assert.equal(landscape["--home-poster-height"], "287px");
  assert.equal(landscape["--home-continue-width"], "510px");

  const grid = vars({ posterCardWidthDp: 104, modernLandscapePostersEnabled: true }, "grid");
  assert.equal(grid["--home-poster-width"], "312px");
  assert.equal(grid["--home-continue-poster-width"], "208px");
  assert.equal(grid["--home-continue-width"], "440px");
  assert.equal(grid["--home-continue-height"], "248px");
  assert.equal(
    vars({ continueWatchingCardStyle: "wide" }, "grid")["--home-continue-width"],
    "640px"
  );
});
