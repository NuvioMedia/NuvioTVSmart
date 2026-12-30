import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import {
  buildVidaaUiPlaneBootScript,
  buildVidaaUiPlaneCss,
  VIDAA_DESIGN_HEIGHT,
  VIDAA_DESIGN_WIDTH
} from "./vidaa-ui-plane.mjs";

test("VIDAA plane CSS expresses the 1920x1080 layout in rem", async () => {
  const css = await buildVidaaUiPlaneCss(`
    .card { width: 100vw; height: calc(100vh - 96px); padding: 28px 3vw; }
    @media (max-width: 1280px) { .card { width: 876px; } }
  `);
  assert.match(css, /width:\s*19\.2rem/);
  assert.match(css, /height:\s*calc\(10\.8rem - 0\.96rem\)/);
  assert.match(css, /padding:\s*0\.28rem 0\.576rem/);
  assert.doesNotMatch(css, /max-width:\s*1280px/);
});

test("VIDAA boot script scales the 1080p canvas to the 1280x720 browser surface", () => {
  const run = (innerWidth, innerHeight, screenWidth, screenHeight) => {
    const root = { style: {} };
    const window = {
      innerWidth,
      innerHeight,
      screen: { width: screenWidth, height: screenHeight }
    };
    vm.runInNewContext(buildVidaaUiPlaneBootScript(), {
      window,
      document: { documentElement: root }
    });
    return { window, root };
  };
  const hd = run(1280, 720, 1920, 1080);
  assert.deepEqual(
    { ...hd.window.__NUVIO_WEBOS_UI_PLANE__ },
    {
      width: 1280,
      height: 720,
      scale: 2 / 3
    }
  );
  assert.equal(hd.root.style.fontSize, `${(2 / 3) * 100}px`);
  assert.equal(hd.root.style.width, "1280px");
  assert.equal(hd.root.style.height, "720px");

  const full = run(VIDAA_DESIGN_WIDTH, VIDAA_DESIGN_HEIGHT, 1920, 1080);
  assert.deepEqual(
    { ...full.window.__NUVIO_WEBOS_UI_PLANE__ },
    {
      width: 1920,
      height: 1080,
      scale: 1
    }
  );
  assert.equal(full.root.style.fontSize, "100px");
});
