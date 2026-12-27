import test from "node:test";
import assert from "node:assert/strict";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { posterGridArtwork, posterGridStyleFromLayout, posterShape, searchPosterStyle } =
  await import("./posterGrid.js");

const item = {
  id: "tt1",
  poster: "https://img.example/poster.jpg",
  background: "https://img.example/backdrop.jpg",
  landscapePoster: "https://img.example/wide.jpg",
  logo: "https://img.example/logo.png"
};

test("poster grids take their size from the Poster Card Style settings", () => {
  const layout = { posterCardWidthDp: 104, posterCardCornerRadiusDp: 0 };
  assert.equal(
    posterGridStyleFromLayout(layout),
    "--home-poster-width:208px;--home-poster-height:312px;--home-poster-radius:0px"
  );
  assert.equal(
    posterGridStyleFromLayout({ ...layout, modernLandscapePostersEnabled: true }),
    "--home-poster-width:312px;--home-poster-height:175px;--home-poster-radius:0px"
  );
  globalThis.__NUVIO_WEBOS_UI_PLANE__ = { width: 1280, height: 720, scale: 2 / 3 };
  try {
    assert.match(
      posterGridStyleFromLayout({ posterCardWidthDp: 126 }),
      /width:168px;.*radius:16px/
    );
  } finally {
    delete globalThis.__NUVIO_WEBOS_UI_PLANE__;
  }
});

test("poster grids pick the artwork like Android's GridContentCard", () => {
  const portrait = posterGridArtwork(item, "home", {});
  assert.deepEqual([portrait.shapeClass, portrait.image, portrait.logo], ["", item.poster, ""]);

  const native = posterGridArtwork({ ...item, posterShape: "landscape" }, "home", {});
  assert.deepEqual(
    [native.shapeClass, native.image, native.logo],
    [" is-landscape", item.poster, ""]
  );

  const square = { ...item, posterShape: "square" };
  assert.equal(posterGridArtwork(square, "home", {}).shapeClass, " is-square");

  const mode = { modernLandscapePostersEnabled: true };
  const supplied = posterGridArtwork(item, "home", mode);
  assert.deepEqual([supplied.image, supplied.logo], [item.landscapePoster, ""]);

  assert.equal(posterGridArtwork(square, "home", mode).shapeClass, " is-landscape");

  const untitled = { ...item, name: "Title", landscapePoster: null, logo: null };
  assert.equal(posterGridArtwork(untitled, "home", mode).overlayTitle, "Title");

  const backdrop = posterGridArtwork(item, "home", { ...mode, alwaysShowLandscapeClearlogo: true });
  assert.deepEqual([backdrop.image, backdrop.logo], [item.background, item.logo]);
});

test("poster shapes follow the addon unless Landscape Poster Mode is on", () => {
  assert.equal(posterShape({}), "poster");
  assert.equal(posterShape({ posterShape: "SQUARE" }), "square");
  assert.equal(posterShape({ posterShape: "landscape" }), "landscape");
  assert.equal(posterShape({ posterShape: "square" }, true), "landscape");
  assert.match(searchPosterStyle({ posterCardWidthDp: 104 }), /width:252px;.*height:378px/);
  assert.match(
    searchPosterStyle({ modernLandscapePostersEnabled: true }),
    /width:378px;.*height:212px/
  );
});
