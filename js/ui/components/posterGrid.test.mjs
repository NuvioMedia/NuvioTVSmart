import test from "node:test";
import assert from "node:assert/strict";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { posterGridArtwork, posterGridStyleFromLayout } = await import("./posterGrid.js");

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
  assert.deepEqual([portrait.isLandscape, portrait.image, portrait.logo], [false, item.poster, ""]);

  const native = posterGridArtwork({ ...item, posterShape: "landscape" }, "home", {});
  assert.deepEqual([native.isLandscape, native.image, native.logo], [true, item.poster, ""]);

  const mode = { modernLandscapePostersEnabled: true };
  const supplied = posterGridArtwork(item, "home", mode);
  assert.deepEqual([supplied.image, supplied.logo], [item.landscapePoster, ""]);

  const backdrop = posterGridArtwork(item, "home", { ...mode, alwaysShowLandscapeClearlogo: true });
  assert.deepEqual([backdrop.image, backdrop.logo], [item.background, item.logo]);
});
