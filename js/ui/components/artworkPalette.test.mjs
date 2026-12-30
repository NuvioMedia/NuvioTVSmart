import assert from "node:assert/strict";
import test from "node:test";
import {
  dominantColor,
  gridPixels,
  GRID_HEIGHT,
  GRID_WIDTH,
  renderEdge,
  renderGlass,
  renderGrid
} from "./artworkPalette.js";

const BACKGROUND = [13 / 255, 13 / 255, 13 / 255];
const home = {
  mode: "CINEMATIC",
  background: BACKGROUND,
  screenWidth: 1920,
  screenHeight: 1080,
  mediaLeft: 594,
  mediaWidth: 1382,
  mediaHeight: 650,
  sideFade: 0.45,
  bottomFade: 0.3,
  rtl: false
};
const picture = (pixel, width = 160, height = 90) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    data.set([...pixel(index % width, Math.floor(index / width)), 255], index * 4);
  }
  return { data, width, height };
};
const redToBlue = picture((x) => (x < 80 ? [220, 30, 30] : [30, 30, 220]));
const luminance = (grid) => {
  const linear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  let total = 0;
  for (let cell = 0; cell < grid.length; cell += 3) {
    total +=
      linear(grid[cell]) * 0.2126 +
      linear(grid[cell + 1]) * 0.7152 +
      linear(grid[cell + 2]) * 0.0722;
  }
  return total / (grid.length / 3);
};
const cell = (grid, x, y) =>
  Array.from(grid.slice((y * GRID_WIDTH + x) * 3, (y * GRID_WIDTH + x) * 3 + 3));

test("without a picture every mode is the plain background", () => {
  for (const mode of ["CINEMATIC", "DOMINANT_COLOR"]) {
    const pixels = gridPixels(renderGrid(null, { ...home, mode }));
    assert.equal(pixels.length, GRID_WIDTH * GRID_HEIGHT * 4);
    assert.ok(pixels.every((value, index) => value === (index % 4 === 3 ? 255 : 13)));
  }
});

test("Cinematic follows the picture and stays dark enough for the labels", () => {
  const grid = renderGrid(redToBlue, home);
  const [leftRed, , leftBlue] = cell(grid, 4, 13);
  const [rightRed, , rightBlue] = cell(grid, 44, 13);
  assert.ok(leftRed > leftBlue && rightBlue > rightRed);
  const white = renderGrid(
    picture(() => [255, 255, 255]),
    home
  );
  assert.ok(luminance(white) < 0.06, `${luminance(white)}`);
  assert.ok(Math.max(...white) < 0.35);
});

test("the dominant colour ignores black, white and skin tones and is limited", () => {
  const mostlyBlack = picture((x) =>
    x < 100 ? [0, 0, 0] : x < 130 ? [20, 90, 200] : [255, 255, 255]
  );
  assert.deepEqual(
    dominantColor(mostlyBlack),
    [16, 88, 200].map((value) => value / 255)
  );
  assert.equal(dominantColor(picture(() => [0, 0, 0])), null);
  assert.equal(dominantColor(picture(() => [200, 140, 100])), null);
  const varied = picture((x, y) => (x < 110 ? [10 + (x % 40), 120 + (y % 40), 40] : [x, y, 250]));
  const [red, green, blue] = dominantColor(varied);
  assert.ok(green > red && green > blue);
  const grid = renderGrid(
    picture(() => [90, 240, 90]),
    { ...home, mode: "DOMINANT_COLOR" }
  );
  assert.deepEqual(cell(grid, 0, 0), cell(grid, 47, 26));
  assert.ok(Math.abs(luminance(grid) - 0.06) < 0.001);
});

test("the edge is opaque at the start and bottom of the picture and mirrored in RTL", () => {
  const grid = renderGrid(redToBlue, home);
  const alpha = (spec, x, y) => renderEdge(grid, spec)[(y * 192 + x) * 4 + 3];
  assert.ok(alpha(home, 0, 10) > 250);
  assert.ok(alpha(home, 100, 95) > 250);
  assert.equal(alpha(home, 191, 10), 0);
  const rtl = { ...home, rtl: true, mediaLeft: -56 };
  assert.ok(alpha(rtl, 191, 10) > 250);
  assert.equal(alpha(rtl, 0, 10), 0);
  // Details: only the side fades.
  const details = {
    ...home,
    mediaLeft: 0,
    mediaWidth: 1920,
    mediaHeight: 1080,
    sideFade: 0.78,
    bottomFade: 0
  };
  assert.equal(alpha(details, 191, 95), 0);
});

test("the glass of the buttons is opaque and never too bright", () => {
  const spec = {
    ...home,
    mediaLeft: 0,
    mediaWidth: 1920,
    mediaHeight: 1080,
    sideFade: 0.78,
    bottomFade: 0
  };
  const white = picture(() => [255, 255, 255]);
  const pixels = renderGlass(white, renderGrid(white, spec), spec);
  for (let index = 0; index < pixels.length; index += 4) {
    assert.equal(pixels[index + 3], 255);
    assert.ok(pixels[index] < 150);
  }
});
