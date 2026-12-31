import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { gridPixels, renderEdge, renderGlass, renderGrid } from "./artworkPalette.js";
import { ARTWORK_PALETTE_WORKER_SOURCE } from "./artworkPaletteWorker.js";

const BACKGROUND = [13 / 255, 13 / 255, 13 / 255];

function makeSamplePicture(width = 160, height = 90) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      data[idx] = (x * 3 + y * 5) & 255;
      data[idx + 1] = (x * 7 + y * 2) & 255;
      data[idx + 2] = (x * 11 + y * 13) & 255;
      data[idx + 3] = 255;
    }
  }
  return { data, width, height };
}

function runWorker(picture, spec) {
  let posted = null;
  const self = {
    onmessage: null,
    postMessage(message) {
      posted = message;
    }
  };
  const context = vm.createContext({
    self,
    Float32Array,
    Uint8ClampedArray,
    Array,
    Map,
    Math
  });
  vm.runInContext(ARTWORK_PALETTE_WORKER_SOURCE, context);
  const copy = new Uint8ClampedArray(picture.data);
  self.onmessage({
    data: {
      id: 1,
      pixels: copy.buffer,
      width: picture.width,
      height: picture.height,
      spec
    }
  });
  return posted;
}

test("artworkPaletteWorker matches artworkPalette output across modes, RTL, and glass", () => {
  const picture = makeSamplePicture();
  const specs = [
    {
      name: "modern home cinematic",
      mode: "CINEMATIC",
      background: BACKGROUND,
      screenWidth: 1920,
      screenHeight: 1080,
      mediaLeft: 594,
      mediaWidth: 1382,
      mediaHeight: 650,
      sideFade: 0.45,
      bottomFade: 0.3,
      rtl: false,
      glass: false
    },
    {
      name: "modern home cinematic RTL",
      mode: "CINEMATIC",
      background: BACKGROUND,
      screenWidth: 1920,
      screenHeight: 1080,
      mediaLeft: -56,
      mediaWidth: 1382,
      mediaHeight: 650,
      sideFade: 0.45,
      bottomFade: 0.3,
      rtl: true,
      glass: false
    },
    {
      name: "modern home dominant color",
      mode: "DOMINANT_COLOR",
      background: BACKGROUND,
      screenWidth: 1920,
      screenHeight: 1080,
      mediaLeft: 594,
      mediaWidth: 1382,
      mediaHeight: 650,
      sideFade: 0.45,
      bottomFade: 0.3,
      rtl: false,
      glass: false
    },
    {
      name: "details cinematic with glass",
      mode: "CINEMATIC",
      background: BACKGROUND,
      screenWidth: 1920,
      screenHeight: 1080,
      mediaLeft: 0,
      mediaWidth: 1920,
      mediaHeight: 1080,
      sideFade: 0.78,
      bottomFade: 0,
      rtl: false,
      glass: true
    }
  ];

  for (const { name, ...spec } of specs) {
    const expectedGrid = renderGrid(picture, spec);
    const expectedBase = gridPixels(expectedGrid);
    const expectedEdge = renderEdge(expectedGrid, spec);
    const expectedGlass = spec.glass ? renderGlass(picture, expectedGrid, spec) : null;

    const actual = runWorker(picture, spec);
    assert.equal(actual.ok, true, name);
    assert.deepEqual(actual.grid, expectedGrid, `${name}: grid mismatch`);
    assert.deepEqual(actual.basePixels, expectedBase, `${name}: basePixels mismatch`);
    assert.deepEqual(actual.edgePixels, expectedEdge, `${name}: edgePixels mismatch`);
    if (expectedGlass) {
      assert.deepEqual(actual.glassPixels, expectedGlass, `${name}: glassPixels mismatch`);
    } else {
      assert.equal(actual.glassPixels, null, `${name}: expected no glassPixels`);
    }
  }
});
