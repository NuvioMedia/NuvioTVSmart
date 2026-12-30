import assert from "node:assert/strict";
import test from "node:test";
import { homeCardDepthRingStyle } from "./cardDepthRing.js";

const prefs = { cardDepthEnabled: true, posterCardCornerRadiusDp: 12 };

function installCanvas(dataUrl = "data:image/png;base64,AAAA") {
  const fills = [];
  let canvases = 0;
  const context = new Proxy(
    {},
    {
      get: (target, name) =>
        name === "fill" ? () => fills.push(target.fillStyle) : target[name] || (() => {})
    }
  );
  globalThis.document = {
    createElement() {
      canvases += 1;
      return { getContext: () => context, toDataURL: () => dataUrl };
    }
  };
  return { fills, canvasCount: () => canvases };
}

test("the CSS border stays when card depth is off or the canvas cannot export", () => {
  installCanvas("data:,");
  assert.equal(homeCardDepthRingStyle({ ...prefs, cardDepthEnabled: false }, "modern"), "");
  assert.equal(homeCardDepthRingStyle({ ...prefs, cardDepthEdgeStrength: 90 }, "modern"), "");
});

test("the ring has the side colours of the CSS border and is drawn once", () => {
  const canvas = installCanvas();
  const options = { ...prefs, cardDepthEdgeStrength: 100, cardDepthEdgeCoverage: 0 };
  const ring = "url(data:image/png;base64,AAAA) 26 / 26px";
  const expected = `--card-depth-card-ring:${ring};--card-depth-poster-ring:${ring}`;
  assert.equal(homeCardDepthRingStyle(options, "modern"), expected);
  assert.equal(homeCardDepthRingStyle(options, "modern"), expected);
  assert.equal(canvas.canvasCount(), 1);
  assert.deepEqual(
    canvas.fills,
    [1, 0.33, 0, 0.33].map((alpha) => `rgba(255, 255, 255, ${alpha})`)
  );
});

test("Classic and Grid posters follow the frame inside its 2px border", () => {
  installCanvas();
  assert.match(homeCardDepthRingStyle(prefs, "grid"), /card-ring:.* 26 \/ 26px;.* 24 \/ 24px$/);
});
