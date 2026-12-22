import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { buildWebOsUiPlaneBootScript, buildWebOsUiPlaneCss } from "./webosUiPlaneCss.mjs";
import { formatCssVh, formatCssVw, getUiLayoutScale, scaleUiPx } from "../js/platform/uiPlane.js";

test("webOS plane stylesheet expresses 1080p design lengths in rem", async () => {
  const input = `
    .card {
      font-size: clamp(18px, 1.18vw, 24px);
      width: 100vw;
      height: calc(100vh - 96px);
      padding: 28px 3vw;
      margin-bottom: 3rem;
      background-image: url(icon10px.png);
    }
    :root {
      --tv-body-text: 22.656px;
      --tv-body-text: clamp(18px, 1.18vw, 24px);
    }
    @media (max-width: 1280px), (max-height: 760px) {
      .card { width: 876px; }
    }
    @media (min-width: 1520px) {
      .wide { width: 100px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .card { transition: none; }
    }
  `;
  const css = await buildWebOsUiPlaneCss(input);
  assert.match(css, /font-size:\s*clamp\(0\.18rem, 0\.22656rem, 0\.24rem\)/);
  assert.match(css, /width:\s*19\.2rem/);
  assert.match(css, /height:\s*calc\(10\.8rem - 0\.96rem\)/);
  assert.match(css, /padding:\s*0\.28rem 0\.576rem/);
  assert.match(css, /margin-bottom:\s*0\.67968rem/);
  assert.match(css, /--tv-body-text:\s*0\.22656rem/);
  assert.match(css, /url\(icon10px\.png\)/);
  // Size queries resolve against 1920x1080, whatever the TV's real viewport is.
  assert.doesNotMatch(css, /max-width|min-width|8\.76rem/);
  assert.match(css, /\.wide\s*\{\s*width:\s*1rem/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /html, body\s*\{[\s\S]*overflow:\s*hidden/);
  assert.match(css, /body\s*\{[\s\S]*transform:\s*translate\(0,\s*0\)/);
});

test("webOS boot script scales to the graphics plane only when it is smaller than 1080p", () => {
  const script = buildWebOsUiPlaneBootScript();
  const run = ({ innerWidth, innerHeight, screenWidth, screenHeight }) => {
    const writes = [];
    const root = { style: {} };
    const window = {
      innerWidth,
      innerHeight,
      screen: { width: screenWidth, height: screenHeight }
    };
    const sandbox = {
      window,
      document: { write: (value) => writes.push(value), documentElement: root }
    };
    vm.runInNewContext(script, sandbox);
    return { window, root, writes: writes.join("") };
  };

  const hd = run({ innerWidth: 1920, innerHeight: 1080, screenWidth: 1366, screenHeight: 768 });
  const hdScale = Math.min(1366 / 1920, 768 / 1080);
  assert.equal(hd.window.innerWidth, 1366);
  assert.equal(hd.window.innerHeight, 768);
  assert.equal(hd.window.__NUVIO_WEBOS_UI_PLANE__.width, 1366);
  assert.equal(hd.window.__NUVIO_WEBOS_UI_PLANE__.height, 768);
  assert.ok(Math.abs(hd.window.__NUVIO_WEBOS_UI_PLANE__.scale - hdScale) < 1e-12);
  assert.equal(hd.root.style.fontSize, `${hdScale * 100}px`);
  assert.equal(hd.root.style.width, "1366px");
  assert.equal(hd.root.style.height, "768px");
  assert.match(hd.writes, /css\/bundle-plane\.css/);

  const clipped = run({
    innerWidth: 1920,
    innerHeight: 1080,
    screenWidth: 1280,
    screenHeight: 720
  });
  assert.equal(clipped.window.innerWidth, 1280);
  assert.equal(clipped.window.innerHeight, 720);
  assert.deepEqual(
    { ...clipped.window.__NUVIO_WEBOS_UI_PLANE__ },
    { width: 1280, height: 720, scale: 2 / 3 }
  );
  assert.match(clipped.writes, /css\/bundle-plane\.css/);

  // The Full HD package declares 1280x720, so its viewport already is the plane.
  const fullHd = run({ innerWidth: 1280, innerHeight: 720, screenWidth: 1280, screenHeight: 720 });
  assert.deepEqual(
    { ...fullHd.window.__NUVIO_WEBOS_UI_PLANE__ },
    { width: 1280, height: 720, scale: 2 / 3 }
  );
  assert.match(fullHd.writes, /css\/bundle-plane\.css/);

  const matching = run({
    innerWidth: 1920,
    innerHeight: 1080,
    screenWidth: 1920,
    screenHeight: 1080
  });
  assert.equal(matching.window.innerWidth, 1920);
  assert.equal(matching.window.__NUVIO_WEBOS_UI_PLANE__, undefined);
  assert.match(matching.writes, /css\/bundle\.css/);

  const uhd = run({
    innerWidth: 1920,
    innerHeight: 1080,
    screenWidth: 3840,
    screenHeight: 2160
  });
  assert.equal(uhd.window.innerWidth, 1920);
  assert.equal(uhd.window.__NUVIO_WEBOS_UI_PLANE__, undefined);
  assert.match(uhd.writes, /css\/bundle\.css/);
});

test("UI plane helpers scale design pixels and bound inline viewport units", () => {
  const previous = {
    innerWidth: globalThis.innerWidth,
    innerHeight: globalThis.innerHeight,
    plane: globalThis.__NUVIO_WEBOS_UI_PLANE__
  };
  try {
    globalThis.innerWidth = 1920;
    globalThis.innerHeight = 1080;
    delete globalThis.__NUVIO_WEBOS_UI_PLANE__;
    assert.equal(getUiLayoutScale(), 1);
    assert.equal(scaleUiPx(24), 24);
    assert.equal(formatCssVw(54.2), "54.2vw");
    assert.equal(formatCssVh(8), "8.00vh");

    globalThis.innerWidth = 1366;
    globalThis.innerHeight = 768;
    const scale = Math.min(1366 / 1920, 768 / 1080);
    globalThis.__NUVIO_WEBOS_UI_PLANE__ = { width: 1366, height: 768, scale };
    assert.equal(getUiLayoutScale(), scale);
    assert.ok(Math.abs(scaleUiPx(24) - 24 * scale) < 1e-12);
    assert.equal(formatCssVw(54.2), "740.372px");
    assert.equal(formatCssVh(8), "61.44px");
    assert.equal(formatCssVh(100, 0), "768px");

    globalThis.innerWidth = 1280;
    globalThis.innerHeight = 720;
    globalThis.__NUVIO_WEBOS_UI_PLANE__ = { width: 1280, height: 720, scale: 2 / 3 };
    assert.equal(getUiLayoutScale(), 2 / 3);
    assert.equal(scaleUiPx(24), 16);
    assert.equal(formatCssVw(54.2), "693.76px");
    assert.equal(formatCssVh(8), "57.60px");
  } finally {
    if (previous.innerWidth === undefined) delete globalThis.innerWidth;
    else globalThis.innerWidth = previous.innerWidth;
    if (previous.innerHeight === undefined) delete globalThis.innerHeight;
    else globalThis.innerHeight = previous.innerHeight;
    if (previous.plane === undefined) delete globalThis.__NUVIO_WEBOS_UI_PLANE__;
    else globalThis.__NUVIO_WEBOS_UI_PLANE__ = previous.plane;
  }
});
