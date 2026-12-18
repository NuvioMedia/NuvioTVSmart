import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { buildWebOsUiPlaneBootScript, buildWebOsUiPlaneCss } from "./webosUiPlaneCss.mjs";
import { formatCssVh, formatCssVw, getUiLayoutScale, scaleUiPx } from "../js/platform/uiPlane.js";

test("webOS 720 stylesheet resolves design viewport units and scales design pixels", async () => {
  const input = `
    .card {
      font-size: clamp(18px, 1.18vw, 24px);
      width: 100vw;
      height: calc(100vh - 96px);
      padding: 28px 3vw;
      background-image: url(icon10px.png);
    }
    :root {
      --tv-body-text: 22.656px;
      --tv-body-text: clamp(18px, 1.18vw, 24px);
    }
    @media (max-width: 1280px), (max-height: 760px) {
      .card { width: 876px; }
    }
  `;
  const css = await buildWebOsUiPlaneCss(input);
  assert.match(
    css,
    /font-size:clamp\(12px, 15\.104px, 16px\)|font-size: clamp\(12px, 15\.104px, 16px\)/
  );
  assert.match(css, /width:1280px|width: 1280px/);
  assert.match(css, /height:calc\(720px - 64px\)|height: calc\(720px - 64px\)/);
  assert.match(css, /padding:18\.6667px 38\.4px|padding: 18\.6667px 38\.4px/);
  assert.match(css, /--tv-body-text:15\.104px|--tv-body-text: 15\.104px/);
  assert.match(css, /url\(icon10px\.png\)/);
  assert.match(css, /@media \(max-width: 1280px\), \(max-height: 760px\)/);
  assert.match(
    css,
    /@media \(max-width: 1280px\), \(max-height: 760px\) \{\s*\.card \{\s*width: 584px;/
  );
  assert.match(css, /html, body\s*\{[\s\S]*width:\s*1280px[\s\S]*height:\s*720px/);
  assert.match(css, /body\s*\{[\s\S]*transform:\s*translate\(0,\s*0\)/);
});

test("webOS boot script selects the 720 stylesheet only when the surface clips the viewport", () => {
  const script = buildWebOsUiPlaneBootScript();
  const run = ({ innerWidth, innerHeight, screenWidth, screenHeight }) => {
    const writes = [];
    const window = {
      innerWidth,
      innerHeight,
      screen: { width: screenWidth, height: screenHeight }
    };
    const sandbox = {
      window,
      document: { write: (value) => writes.push(value) }
    };
    vm.runInNewContext(script, sandbox);
    return { window, writes: writes.join("") };
  };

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
  assert.match(clipped.writes, /css\/bundle-720\.css/);

  const hd = run({ innerWidth: 1920, innerHeight: 1080, screenWidth: 1920, screenHeight: 1080 });
  assert.equal(hd.window.innerWidth, 1920);
  assert.equal(hd.window.__NUVIO_WEBOS_UI_PLANE__, undefined);
  assert.match(hd.writes, /css\/bundle\.css/);

  const uhd = run({ innerWidth: 1920, innerHeight: 1080, screenWidth: 3840, screenHeight: 2160 });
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

    globalThis.innerWidth = 1280;
    globalThis.innerHeight = 720;
    assert.equal(getUiLayoutScale(), 1);
    globalThis.__NUVIO_WEBOS_UI_PLANE__ = { width: 1280, height: 720, scale: 2 / 3 };
    assert.equal(getUiLayoutScale(), 2 / 3);
    assert.equal(scaleUiPx(24), 16);
    assert.equal(formatCssVw(54.2), "693.76px");
    assert.equal(formatCssVh(8), "57.60px");
    assert.equal(formatCssVh(100, 0), "720px");
  } finally {
    if (previous.innerWidth === undefined) delete globalThis.innerWidth;
    else globalThis.innerWidth = previous.innerWidth;
    if (previous.innerHeight === undefined) delete globalThis.innerHeight;
    else globalThis.innerHeight = previous.innerHeight;
    if (previous.plane === undefined) delete globalThis.__NUVIO_WEBOS_UI_PLANE__;
    else globalThis.__NUVIO_WEBOS_UI_PLANE__ = previous.plane;
  }
});
