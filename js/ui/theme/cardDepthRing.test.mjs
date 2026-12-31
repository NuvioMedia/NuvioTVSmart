import assert from "node:assert/strict";
import test from "node:test";
import { detailCardDepthRingProperties, homeCardDepthRingStyle } from "./cardDepthRing.js";

const prefs = { cardDepthEnabled: true, posterCardCornerRadiusDp: 12 };

function installCanvas(dataUrl = "data:image/png;base64,AAAA") {
  const fills = [];
  const gradients = [];
  const arcs = [];
  const moves = [];
  let canvases = 0;
  const gradient = {
    stops: [],
    addColorStop(offset, color) {
      this.stops.push([offset, color]);
    }
  };
  const context = new Proxy(
    {
      moveTo(x, y) {
        moves.push([x, y]);
      },
      arcTo(x1, y1, x2, y2, radius) {
        arcs.push({ x1, y1, radius });
      }
    },
    {
      get: (target, name) => {
        if (name in target) return target[name];
        if (name === "createLinearGradient") {
          return () => {
            const next = { ...gradient, stops: [] };
            gradients.push(next);
            return next;
          };
        }
        if (name === "fill") {
          return () => fills.push(target.fillStyle);
        }
        return () => {};
      },
      set: (target, name, value) => {
        target[name] = value;
        return true;
      }
    }
  );
  globalThis.document = {
    createElement() {
      canvases += 1;
      return { getContext: () => context, toDataURL: () => dataUrl };
    }
  };
  return {
    fills,
    gradients,
    arcs,
    moves,
    canvasCount: () => canvases
  };
}

test("the CSS border stays when card depth is off or the canvas cannot export", () => {
  const canvas = installCanvas("data:,");
  assert.equal(homeCardDepthRingStyle({ ...prefs, cardDepthEnabled: false }, "modern"), "");
  assert.equal(homeCardDepthRingStyle({ ...prefs, cardDepthEdgeStrength: 90 }, "modern"), "");
  assert.deepEqual(detailCardDepthRingProperties({ ...prefs, cardDepthEdgeStrength: 91 }), {});
  assert.ok(canvas.canvasCount() >= 1, "the fallback was drawn before the failed export");
});

test("the ring has Android's 1dp vertical gradient and is drawn once", () => {
  const canvas = installCanvas();
  const options = { ...prefs, cardDepthEdgeStrength: 100, cardDepthEdgeCoverage: 0 };
  const ring = "url(data:image/png;base64,AAAA) 26 / 26px";
  const expected = `--card-depth-card-ring:${ring};--card-depth-poster-ring:${ring}`;
  assert.equal(homeCardDepthRingStyle(options, "modern"), expected);
  assert.equal(homeCardDepthRingStyle(options, "modern"), expected);
  assert.equal(canvas.canvasCount(), 1);
  assert.equal(canvas.fills.length, 1);
  assert.equal(typeof canvas.fills[0], "object", "the ring is filled with the vertical gradient");
  const stops = canvas.gradients[0].stops;
  assert.equal(stops[0][1], "rgba(255, 255, 255, 1)");
  assert.equal(stops[2][1], "rgba(255, 255, 255, 0.33)");
  assert.equal(stops[4][1], "rgba(255, 255, 255, 0)");
  assert.deepEqual(
    Array.from(new Set(canvas.arcs.map((arc) => arc.radius))),
    [24, 22],
    "outer radius and the 2px (1dp) Android border inside it"
  );
  assert.deepEqual(canvas.moves, [
    [24, 0],
    [24, 2]
  ]);
});

test("Classic and Grid posters follow the frame inside its 2px border", () => {
  installCanvas();
  assert.match(homeCardDepthRingStyle(prefs, "grid"), /card-ring:.* 26 \/ 26px;.* 24 \/ 24px$/);
});

test("detail cards get rings for episodes, trailers and the circular cast avatar", () => {
  const canvas = installCanvas();
  const rings = detailCardDepthRingProperties({
    ...prefs,
    cardDepthEdgeStrength: 60,
    cardDepthEdgeCoverage: 30
  });
  assert.deepEqual(Object.keys(rings), [
    "--card-depth-card-ring",
    "--card-depth-trailer-ring",
    "--card-depth-cast-ring"
  ]);
  assert.match(rings["--card-depth-card-ring"], / 26 \/ 26px$/);
  assert.match(rings["--card-depth-trailer-ring"], / 26 \/ 26px$/);
  assert.match(rings["--card-depth-cast-ring"], / 100 \/ 100px$/);
  assert.equal(canvas.canvasCount(), 2, "one bitmap per distinct shape and radius");
});

test("a smaller webOS plane scales the radius, slice and border with the design pixels", () => {
  installCanvas();
  globalThis.__NUVIO_WEBOS_UI_PLANE__ = { width: 1280, height: 720, scale: 2 / 3 };
  try {
    const home = homeCardDepthRingStyle(prefs, "modern");
    assert.match(home, /card-ring:.* 18 \/ 18px;.* 18 \/ 18px$/);
    const rings = detailCardDepthRingProperties({
      ...prefs,
      cardDepthEdgeStrength: 50,
      cardDepthEdgeCoverage: 20
    });
    assert.match(rings["--card-depth-card-ring"], / 18 \/ 18px$/);
    assert.match(rings["--card-depth-trailer-ring"], / 18 \/ 18px$/);
    assert.match(rings["--card-depth-cast-ring"], / 67 \/ 67px$/);
  } finally {
    delete globalThis.__NUVIO_WEBOS_UI_PLANE__;
  }
});

test("the ring of the trailers follows the Corner Radius setting like the episodes", () => {
  installCanvas();
  const rings = detailCardDepthRingProperties({
    ...prefs,
    posterCardCornerRadiusDp: 0,
    cardDepthEdgeStrength: 44
  });
  assert.match(rings["--card-depth-card-ring"], / 2 \/ 2px$/);
  assert.match(rings["--card-depth-trailer-ring"], / 2 \/ 2px$/);
});
