import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  getCardDepthEdgeAlphas,
  getCardDepthRing,
  getHomeCardDepthRingStyle
} from "./cardDepthRing.js";

const prefs = { cardDepthEnabled: true, cardDepthEdgeStrength: 28, cardDepthEdgeCoverage: 0 };

function installCanvas({ supports = true, dataUrl = "data:image/png;base64,AAAA" } = {}) {
  const fills = [];
  let canvases = 0;
  const context = {
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    closePath() {},
    clip() {},
    fill(rule) {
      fills.push([this.fillStyle, rule]);
    }
  };
  globalThis.CSS = { supports: () => supports };
  globalThis.document = {
    createElement() {
      canvases += 1;
      return { getContext: () => context, toDataURL: () => dataUrl };
    }
  };
  return { fills, canvasCount: () => canvases };
}

test("the ring keeps the side colours of the CSS border", () => {
  const alphas = getCardDepthEdgeAlphas({ cardDepthEdgeStrength: 40, cardDepthEdgeCoverage: 25 });
  assert.equal(alphas.top, 0.4);
  assert.ok(Math.abs(alphas.side - 0.4 * (0.33 + 0.67 * 0.25)) < 1e-9);
  assert.equal(alphas.bottom, 0.1);
});

test("engines without border-image variables keep the CSS border", () => {
  installCanvas({ supports: false });
  assert.equal(getHomeCardDepthRingStyle(prefs, 5, 7), null);
});

test("a canvas that cannot export keeps the CSS border", () => {
  installCanvas({ dataUrl: "data:," });
  assert.equal(getHomeCardDepthRingStyle(prefs, 9, 11), null);
});

test("each radius is drawn once and skips the sides that are not visible", () => {
  const canvas = installCanvas();
  const style = getHomeCardDepthRingStyle(prefs, 24, 24);
  assert.match(style, /--card-depth-ring:url\(data:image\/png;base64,AAAA\)/);
  assert.match(style, /--card-depth-ring-slice:26;--card-depth-ring-size:26px/);
  assert.equal(canvas.canvasCount(), 1);
  // Right, left and top; the bottom edge is transparent at 0 % coverage.
  assert.equal(canvas.fills.length, 3);
  assert.ok(canvas.fills.every(([, rule]) => rule === "evenodd"));
  getHomeCardDepthRingStyle(prefs, 24, 24);
  assert.equal(canvas.canvasCount(), 1);
});

test("the ring stays out of the way when card depth is off", () => {
  installCanvas();
  assert.equal(getHomeCardDepthRingStyle({ ...prefs, cardDepthEnabled: false }, 24, 24), null);
  assert.ok(getCardDepthRing(0, getCardDepthEdgeAlphas(prefs)));
});

test("the ring rules only apply once the ring exists", async () => {
  const css = await readFile(new URL("../../../css/components-29.css", import.meta.url), "utf8");
  const rules = css.match(/[^{}]*\{[^{}]*border-image-source[^{}]*\}/g) || [];
  assert.equal(rules.length, 2);
  for (const rule of rules) {
    const selectors = rule.slice(0, rule.indexOf("{")).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const selector of selectors.split(",")) {
      assert.match(selector, /\.has-depth-ring/);
    }
  }
});

test("the focused Continue Watching card keeps the border its focus ring starts from", async () => {
  const css = await readFile(new URL("../../../css/components-29.css", import.meta.url), "utf8");
  const [selectors] = css.match(
    /\.home-card-depth\.has-depth-ring[^{}]*\{[^{}]*--card-depth-card-ring\)/
  );
  const mediaSelector = selectors
    .slice(0, selectors.indexOf("{"))
    .split(",")
    .find((selector) => selector.includes(".home-continue-media"));
  assert.match(
    mediaSelector,
    /\.home-continue-card:not\(\.focused\)\s+\.home-continue-media::before/
  );
});
