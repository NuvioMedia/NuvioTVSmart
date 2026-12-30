import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { createHomeScreenMethods04 } =
  await import("./homeScreenMethods-04-get-hero-focus-delay.js");
const { createHomeScreenMethods19 } = await import("./homeScreenMethods-19-handle-home-dpad.js");

const DOWN = 40;
const UP = 38;

// Two mounted rows, with the focus on the first one.
function createHome(t, overrides = {}) {
  let now = 10000;
  t.mock.method(Date, "now", () => now);
  const cards = ["0", "1"].map((navRow) => ({
    dataset: { navRow, navCol: "0" },
    classList: { contains: () => false }
  }));
  let focused = cards[0];
  const screen = {
    ...createHomeScreenMethods04(),
    ...createHomeScreenMethods19(),
    layoutMode: "modern",
    hasUserInteractedSinceHomePaint: true,
    navModel: { rows: cards.map((card) => [card]) },
    isPerformanceConstrained: () => true,
    getCurrentFocusedNode: () => focused,
    isMainNode: () => true,
    isSidebarNode: () => false,
    shouldSuspendModernViewportFocusSync: () => false,
    isNodeWithinMainViewport: () => true,
    startModernVerticalFastScroll: () => false,
    getDirectionalRepeatThrottleMs: () => 100,
    resolvePreferredNodeForRow: (nodes) => nodes[0],
    focusNode(_current, target) {
      focused = target;
      return true;
    },
    ...overrides
  };
  function press(elapsed, keyCode = DOWN, repeat = false) {
    now = 10000 + elapsed;
    assert.equal(screen.handleHomeDpad({ keyCode, repeat }), true);
    // Artwork and hero updates still wait for every press.
    assert.equal(screen.lastHomeInputAt, now);
  }
  return { screen, press, defers: () => screen.shouldDeferHomeRenderForInput() };
}

for (const layoutMode of ["modern", "classic", "grid"]) {
  test(`${layoutMode}: Down on the last row does not postpone the pending rows`, (t) => {
    const { press, defers } = createHome(t, { layoutMode });
    press(0);
    press(400);
    press(799);
    assert.equal(defers(), true, "the last move still gets its quiet period");
    press(800);
    assert.equal(defers(), false);
    press(900, UP);
    assert.equal(defers(), true, "a press that moves starts the quiet period again");
  });
}

test("holding Down on the last row does not postpone the pending rows", (t) => {
  const { press, defers } = createHome(t);
  press(0);
  for (let elapsed = 50; elapsed < 800; elapsed += 50) {
    press(elapsed, DOWN, true);
    assert.equal(defers(), true);
  }
  press(800, DOWN, true);
  assert.equal(defers(), false);
});

test("a held Down keeps rows waiting only while the fast scroll can move", (t) => {
  const { screen, press, defers } = createHome(t, {
    isPerformanceConstrained: () => false,
    isLegacyTvRuntime: () => true,
    startModernVerticalFastScroll: () => true
  });
  screen.modernVerticalFastScrollState = {};
  press(0, DOWN, true);
  press(700, DOWN, true);
  screen.modernVerticalFastScrollState = null;
  press(1400, DOWN, true);
  assert.equal(defers(), true);
  press(1500, DOWN, true);
  assert.equal(defers(), false);
});

test("a running scroll still holds the render back", (t) => {
  const { press, defers } = createHome(t, { shouldSuspendModernViewportFocusSync: () => true });
  press(0);
  press(900);
  assert.equal(defers(), true);
});
