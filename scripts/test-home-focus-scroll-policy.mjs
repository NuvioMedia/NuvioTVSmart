import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";

function setup({ platform = "browser", constrained = false, legacyTizen = false } = {}) {
  const frames = new Map();
  let nextFrame = 0;
  let now = 0;
  const context = vm.createContext({
    internals: {
      getTvRuntimePerformanceProfile: () => ({ platform, isPerformanceConstrained: constrained }),
      MODERN_HOME_CONSTANTS: {
        springScrollStiffness: 100,
        springScrollDampingRatio: 1,
        constrainedScrollDurationMs: 90
      }
    },
    isModernTvProfile: () => false,
    getTvRuntimePerformanceProfile: () => ({
      platform,
      isTvRuntime: true,
      isPerformanceConstrained: constrained
    }),
    document: {
      body: { classList: { contains: (name) => name === "legacy-tizen" && legacyTizen } }
    },
    performance: { now: () => now },
    requestAnimationFrame: (fn) => {
      frames.set(++nextFrame, fn);
      return nextFrame;
    },
    cancelAnimationFrame: (id) => frames.delete(id)
  });
  const screen = {};
  for (const [file, factory] of [
    ["homeScreenMethods-02-restore-modern-focus-state.js", "createHomeScreenMethods02"],
    ["homeScreenMethods-03-is-scroll-animation-active.js", "createHomeScreenMethods03"],
    ["homeScreenMethods-17-end-modern-vertical-fast-scroll.js", "createHomeScreenMethods17"]
  ]) {
    const source = readFileSync(new URL(`../js/ui/screens/home/${file}`, import.meta.url), "utf8")
      .replace(/^import .*;\r?\n/gm, "")
      .replace("export function", "function");
    Object.assign(screen, vm.runInContext(`${source}\n${factory}()`, context));
  }
  const stepFrame = (deltaMs = 16) => {
    now += deltaMs;
    const batch = Array.from(frames.entries());
    frames.clear();
    batch.forEach(([, fn]) => fn(now));
  };
  return { screen, frames, context, stepFrame };
}

for (const options of [
  { constrained: true },
  { platform: "tizen", constrained: true, legacyTizen: true }
]) {
  test(`Home constrained policy tweens and clamps both axes without snapping: ${JSON.stringify(options)}`, () => {
    const { screen, frames, context, stepFrame } = setup(options);
    const container = {
      scrollWidth: 500,
      clientWidth: 100,
      scrollHeight: 800,
      clientHeight: 200,
      scrollLeft: 20,
      scrollTop: 30
    };
    for (const method of ["animateScroll", "animateSpringScroll"]) {
      for (const [axis, property, target, expected] of [
        ["x", "scrollLeft", 999, 400],
        ["y", "scrollTop", -25, 0]
      ]) {
        container.scrollLeft = 20;
        container.scrollTop = 30;
        const tween = context.requestAnimationFrame(() => {});
        const spring = context.requestAnimationFrame(() => {});
        const otherAxis = context.requestAnimationFrame(() => {});
        const otherKey = axis === "x" ? "y" : "x";
        screen.scrollAnimations = new WeakMap([
          [container, { [axis]: tween, [otherKey]: otherAxis }]
        ]);
        screen.springScrollAnimations = new WeakMap([[container, { [axis]: { raf: spring } }]]);
        screen[method](container, axis, target);
        assert.equal(frames.has(tween), false, "prior tween on the same axis must be cancelled");
        assert.equal(frames.has(spring), false, "prior spring on the same axis must be cancelled");
        assert.equal(frames.has(otherAxis), true, "unrelated axis must not be cancelled");
        assert.equal(frames.size, 2, "constrained move must schedule a bounded tween frame");
        for (let frame = 0; frame < 12; frame += 1) {
          stepFrame(16);
        }
        assert.equal(container[property], expected, "tween must land on the clamped target");
        assert.equal(frames.size, 0, "tween must finish scheduling frames");
      }
    }
    container.scrollLeft = 0;
    screen.animateScroll(container, "x", 127.6, 200, { mode: "spring" });
    assert.equal(frames.size, 1);
    for (let frame = 0; frame < 12; frame += 1) {
      stepFrame(16);
    }
    assert.equal(container.scrollLeft, 128);
    assert.equal(frames.size, 0);
    screen.layoutMode = "modern";
    screen.container = { querySelector: () => container };
    assert.equal(screen.startModernVerticalFastScroll(1), false);
    assert.equal(frames.size, 0);
  });

  test(`Home modern and classic visibility paths animate both axes instead of snapping: ${JSON.stringify(options)}`, () => {
    const { screen, frames, stepFrame } = setup(options);
    const viewport = {
      isConnected: true,
      scrollWidth: 500,
      clientWidth: 100,
      scrollHeight: 800,
      clientHeight: 200,
      scrollLeft: 0,
      scrollTop: 0
    };
    const track = {
      isConnected: true,
      scrollWidth: 500,
      clientWidth: 100,
      scrollHeight: 800,
      clientHeight: 200,
      scrollLeft: 0,
      scrollTop: 0
    };
    screen.layoutMode = "modern";
    const target = { isConnected: true };
    screen.getModernMainAlignedScrollTarget = () => ({ container: viewport, value: 120 });
    screen.ensureMainVerticalVisibility(target, "down");
    stepFrame(16);
    assert.equal(
      viewport.scrollTop,
      0,
      "modern vertical focus move must not jump before the tween frame"
    );
    assert.equal(frames.size, 1, "modern vertical focus move must schedule a tween");
    for (let frame = 0; frame < 12; frame += 1) {
      stepFrame(16);
    }
    assert.equal(viewport.scrollTop, 120, "modern vertical tween must land on its target");
    assert.equal(frames.size, 0);

    screen.getModernTrackAlignedScrollTarget = () => ({ container: track, value: 240 });
    screen.ensureTrackHorizontalVisibility(target, "right", 0);
    assert.equal(
      track.scrollLeft,
      0,
      "modern horizontal focus move must wait for its alignment frame"
    );
    stepFrame(16);
    assert.ok(
      track.scrollLeft > 0 && track.scrollLeft < 240,
      "modern horizontal focus move must start sliding in the frame that paints the new focus"
    );
    assert.equal(frames.size, 1, "modern horizontal focus move must schedule a tween");
    for (let frame = 0; frame < 12; frame += 1) {
      stepFrame(16);
    }
    assert.equal(track.scrollLeft, 240, "modern horizontal tween must land on its target");
    assert.equal(frames.size, 0);

    screen.layoutMode = "classic";
    screen.getTrackViewportMetrics = () => ({
      visibleLeft: 0,
      visibleRight: 100,
      leftPadding: 0,
      safeRightPadding: 0
    });
    const classicTarget = {
      isConnected: true,
      offsetLeft: 300,
      offsetWidth: 50,
      closest: (selector) => (selector === ".home-track, .home-grid-track" ? track : null)
    };
    track.scrollLeft = 0;
    screen.ensureTrackHorizontalVisibility(classicTarget, "right", 0);
    stepFrame(16);
    assert.ok(
      track.scrollLeft > 0 && track.scrollLeft < 250,
      "classic horizontal focus scroll must tween"
    );
    assert.equal(frames.size, 1);
    for (let frame = 0; frame < 12; frame += 1) {
      stepFrame(16);
    }
    assert.equal(track.scrollLeft, 250, "classic horizontal tween must land on its target");
    assert.equal(frames.size, 0);
  });
}

for (const options of [
  { platform: "webos" },
  { platform: "tizen" },
  // Every Samsung set carries legacy-tizen as a layout fallback; only the
  // constrained runtime profile may snap the camera.
  { platform: "tizen", legacyTizen: true },
  { platform: "browser" }
]) {
  test(`Home retains animated scrolling and held navigation on normal ${JSON.stringify(options)}`, () => {
    const { screen, frames, stepFrame } = setup(options);
    const container = {
      scrollWidth: 500,
      clientWidth: 100,
      scrollHeight: 800,
      clientHeight: 200,
      scrollLeft: 0,
      scrollTop: 0
    };
    assert.equal(Boolean(screen.shouldUseImmediateFocusScroll()), false);
    for (const method of ["animateScroll", "animateSpringScroll"]) {
      screen[method](container, "x", 200);
      assert.equal(container.scrollLeft, 0);
      assert.equal(frames.size, 1);
      screen.cancelScrollAnimation(container, "x");
      assert.equal(frames.size, 0);
    }
    screen.layoutMode = "modern";
    screen.getModernTrackAlignedScrollTarget = () => ({ container, value: 200 });
    screen.ensureTrackHorizontalVisibility({ isConnected: true }, "right", 0);
    stepFrame(16);
    assert.ok(
      container.scrollLeft > 0 && container.scrollLeft < 200,
      "modern horizontal focus move must start sliding in the frame that paints the new focus"
    );
    for (let frame = 0; frame < 40; frame += 1) {
      stepFrame(16);
    }
    assert.equal(container.scrollLeft, 200);
    assert.equal(frames.size, 0);
    Object.assign(screen, {
      layoutMode: "modern",
      container: { querySelector: () => container },
      cancelModernCameraFollow() {},
      endModernVerticalFastScroll() {},
      armModernVerticalFastScrollEndTimer() {}
    });
    assert.equal(screen.startModernVerticalFastScroll(1), true);
    assert.equal(frames.size, 1);
    assert.equal(screen.modernVerticalFastScrollState.direction, 1);
  });
}

test("VIDAA Modern Home keeps the default tween unless horizontal motion is requested", () => {
  function sample(mode, direction = "right", reduced = false) {
    const { screen, context, frames, stepFrame } = setup({ platform: "vidaa", constrained: true });
    context.document.documentElement = { dataset: { vidaaHomeMotion: mode } };
    context.matchMedia = () => ({ matches: reduced });
    const track = { isConnected: true, scrollWidth: 1200, clientWidth: 400, scrollLeft: 0 };
    screen.layoutMode = "modern";
    screen.getModernTrackAlignedScrollTarget = () => ({ container: track, value: 400 });
    screen.ensureTrackHorizontalVisibility(track, direction);
    const positions = [];
    for (let frame = 0; frame < 60 && frames.size; frame++) {
      stepFrame();
      positions.push(track.scrollLeft);
    }
    assert.equal(track.scrollLeft, 400);
    assert.equal(frames.size, 0);
    return positions;
  }

  const baseline = sample(undefined);
  assert.deepEqual(sample("off"), baseline);
  assert.deepEqual(sample("invalid"), baseline);
  assert.deepEqual(sample("full", null), baseline);
  assert.deepEqual(sample("balanced", "down"), baseline);
  for (const mode of ["balanced", "full"]) {
    assert.notDeepEqual(sample(mode), baseline);
    assert.deepEqual(sample(mode, "left", true), [400]);
  }
});
