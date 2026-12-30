import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { createHomeScreenMethods04 } =
  await import("./homeScreenMethods-04-get-hero-focus-delay.js");
const { createHomeScreenMethods19 } = await import("./homeScreenMethods-19-handle-home-dpad.js");

function row(homeCatalogKey, items = [{}]) {
  return { homeCatalogKey, result: { status: "success", data: { items } } };
}

function atLastRow(t) {
  let now = 10000;
  t.mock.method(Date, "now", () => now);
  const card = { dataset: { navRow: "0", navRowKey: "a" }, classList: { contains: () => false } };
  const screen = {
    ...createHomeScreenMethods04(),
    ...createHomeScreenMethods19(),
    layoutMode: "modern",
    hasUserInteractedSinceHomePaint: true,
    lastHomeInputAt: now,
    homeRenderTimer: setTimeout(() => {}, 1000),
    rows: [row("a"), row("b")],
    navModel: { rows: [[card]], rowNodesByRowKey: new Map([["a", [card]]]) },
    isPerformanceConstrained: () => true,
    getCurrentFocusedNode: () => card,
    getNodeRowKey: (node) => node.dataset.navRowKey,
    isMainNode: () => true,
    isSidebarNode: () => false,
    shouldSuspendModernViewportFocusSync: () => false,
    isNodeWithinMainViewport: () => true,
    startModernVerticalFastScroll: () => false,
    getDirectionalRepeatThrottleMs: () => 100
  };
  t.after(() => screen.cancelScheduledRender());
  function press(elapsed, keyCode = 40, repeat = false) {
    now = 10000 + elapsed;
    assert.equal(screen.handleHomeDpad({ keyCode, repeat }), true);
    assert.equal(screen.lastHomeInputAt, now);
  }
  return { screen, press };
}

test("blocked Down does not postpone a ready row beyond the last move's quiet period", (t) => {
  const { screen, press } = atLastRow(t);
  press(400);
  press(799);
  assert.equal(screen.shouldDeferHomeRenderForInput(), true);
  press(800);
  assert.equal(screen.shouldDeferHomeRenderForInput(), false);
  screen.shouldSuspendModernViewportFocusSync = () => true;
  assert.equal(screen.shouldDeferHomeRenderForInput(), true);
  screen.shouldSuspendModernViewportFocusSync = () => false;
  screen.cancelScheduledRender();
  assert.equal(screen.shouldDeferHomeRenderForInput(), true);
  press(1700);
  assert.equal(screen.shouldDeferHomeRenderForInput(), true);
});

test("only a nonempty, unrendered row below the current one can release a render", (t) => {
  const { screen, press } = atLastRow(t);
  screen.rows = [row("above"), row("a"), row("empty", []), row("mounted")];
  screen.navModel.rowNodesByRowKey.set("mounted", []);
  press(900);
  assert.equal(screen.shouldDeferHomeRenderForInput(), true);
  screen.rows.push(row("new"));
  press(1700);
  assert.equal(screen.shouldDeferHomeRenderForInput(), false);
  press(1800, 38);
  assert.equal(screen.shouldDeferHomeRenderForInput(), true);
});

test("held Down and other layouts still defer rendering", (t) => {
  const { screen, press } = atLastRow(t);
  press(900, 40, true);
  assert.equal(screen.shouldDeferHomeRenderForInput(), true);
  screen.layoutMode = "classic";
  press(1800);
  assert.equal(screen.shouldDeferHomeRenderForInput(), true);
});
