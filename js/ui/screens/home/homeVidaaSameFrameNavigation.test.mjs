import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.__NUVIO_PLATFORM__ = "vidaa";
const { createHomeScreenMethods02 } =
  await import("./homeScreenMethods-02-restore-modern-focus-state.js");
const { createHomeScreenMethods03 } =
  await import("./homeScreenMethods-03-is-scroll-animation-active.js");
const { createHomeScreenMethods17 } =
  await import("./homeScreenMethods-17-end-modern-vertical-fast-scroll.js");
const { createHomeScreenMethods19 } = await import("./homeScreenMethods-19-handle-home-dpad.js");

let now = 0;
Date.now = () => now;
let frameId = 0;
const frames = new Map();
Object.defineProperty(globalThis, "performance", { configurable: true, value: { now: () => now } });
globalThis.requestAnimationFrame = (callback) => {
  const id = ++frameId;
  frames.set(id, callback);
  return id;
};
globalThis.cancelAnimationFrame = (id) => frames.delete(id);
globalThis.matchMedia = () => ({ matches: false });

function frame(time) {
  now = time;
  const callbacks = [...frames];
  for (const [id, callback] of callbacks) {
    if (frames.delete(id)) callback(time);
  }
}

function scroller() {
  return {
    classList: { add() {}, remove() {} },
    isConnected: true,
    scrollLeft: 0,
    scrollTop: 0,
    scrollWidth: 2400,
    clientWidth: 800,
    scrollHeight: 3000,
    clientHeight: 700
  };
}

const methods02 = createHomeScreenMethods02();
const methods03 = { ...createHomeScreenMethods03(), shouldUseImmediateFocusScroll: () => true };
const methods17 = createHomeScreenMethods17();
const methods19 = createHomeScreenMethods19();

test("a horizontal key keeps a pending modern row scroll in the same frame", () => {
  now = 800;
  const viewport = scroller();
  const previousRow = {};
  const nextRow = {};
  const previous = { isConnected: true, row: previousRow };
  const target = { isConnected: true, row: nextRow };
  let verticalMeasurements = 0;
  const home = {
    ...methods02,
    ...methods03,
    ...methods17,
    layoutMode: "modern",
    getMainFocusAnchor: (node) => node.row,
    getModernMainAlignedScrollTarget() {
      verticalMeasurements++;
      return { container: viewport, value: 500 };
    }
  };
  home.ensureMainVerticalVisibility(target, "down", previous);
  const pending = home._mainVertRaf;
  home.ensureMainVerticalVisibility({ isConnected: true, row: nextRow }, "right", target);
  assert.equal(home._mainVertRaf, pending);
  frame(800);
  assert.equal(verticalMeasurements, 1);
  frame(940);
  frame(1080);
  assert.ok(viewport.scrollTop > 0, "the pending row scroll must still run");
});

test("down then right before the first frame stays on the newly focused row", () => {
  now = 1000;
  const viewport = scroller();
  const track = scroller();
  const previousRow = {};
  const nextRow = {};
  const card = (row, rowIndex, column) => ({
    isConnected: true,
    row,
    dataset: { navRow: String(rowIndex), navCol: String(column) },
    classList: { contains: () => false }
  });
  const previous = card(previousRow, 0, 0);
  const next = card(nextRow, 1, 0);
  const nextRight = card(nextRow, 1, 1);
  let focused = previous;
  const home = {
    ...methods02,
    ...methods03,
    ...methods17,
    ...methods19,
    layoutMode: "modern",
    navModel: { rows: [[previous], [next, nextRight]], sidebar: [] },
    getCurrentFocusedNode: () => focused,
    isMainNode: () => true,
    isSidebarNode: () => false,
    isNodeWithinMainViewport: (node) => node.row === previousRow,
    syncMainFocusToViewport() {
      assert.fail("A pending VIDAA camera move must keep focus on its destination row");
    },
    resolvePreferredNodeForRow: (row) => row[0],
    getMainFocusAnchor: (node) => node.row,
    getNodeRowKey: () => "catalog",
    getModernTrackAlignedScrollTarget: (node) => ({
      container: track,
      value: Number(node.dataset.navCol) * 300
    }),
    getModernMainAlignedScrollTarget: () => ({ container: viewport, value: 500 }),
    focusNode(current, target, direction) {
      if (!target || current === target) return false;
      focused = target;
      this.ensureTrackHorizontalVisibility(target, direction);
      this.ensureMainVerticalVisibility(target, direction, current);
      return true;
    }
  };
  assert.equal(home.handleHomeDpad({ keyCode: 40, preventDefault() {} }), true);
  assert.equal(focused, next);
  assert.equal(home.shouldSuspendModernViewportFocusSync(), true);
  const verticalStarter = home._mainVertRaf;
  assert.equal(home.handleHomeDpad({ keyCode: 39, preventDefault() {} }), true);
  assert.equal(focused, nextRight);
  assert.equal(home._mainVertRaf, verticalStarter);
  assert.equal(viewport.scrollTop, 0);
  frame(1000);
  frame(1140);
  frame(1280);
  assert.ok(viewport.scrollTop > 0, "the row must still scroll into view");
  assert.ok(track.scrollLeft > 0, "the next card in the row must be visible");
});

test("reversing onto an aligned card stops the previous horizontal tween", () => {
  now = 3000;
  const track = scroller();
  const home = {
    ...methods02,
    ...methods03,
    ...methods17,
    layoutMode: "modern",
    getModernTrackAlignedScrollTarget: (target) => ({ container: track, value: target.left })
  };
  // A burst of Right presses before a paint coalesces into one move to column 4.
  for (const left of [400, 800, 1200, 1600]) {
    home.ensureTrackHorizontalVisibility({ isConnected: true, left }, "right");
  }
  frame(3000);
  home.ensureTrackHorizontalVisibility({ isConnected: true, left: 1200 }, "left");
  // The pending tween runs first and lands within 1px of column 3.
  frame(3000 + 1000 / 60);
  assert.ok(Math.abs(track.scrollLeft - 1200) <= 1, String(track.scrollLeft));
  for (let i = 2; i <= 8; i++) frame(3000 + (i * 1000) / 60);
  assert.equal(track.scrollLeft, 1200);
  assert.equal(home.isScrollAnimationActive(track, "x"), false);
});

test("reversing onto an aligned row stops the previous vertical tween", () => {
  now = 4000;
  const viewport = scroller();
  const home = {
    ...methods02,
    ...methods03,
    ...methods17,
    layoutMode: "modern",
    getModernMainAlignedScrollTarget: (target) => ({ container: viewport, value: target.value })
  };
  home.ensureMainVerticalVisibility({ isConnected: true, value: 1600 }, "down");
  frame(4000);
  // The tween runs before the alignment callback, so read where it has just arrived.
  let value = null;
  const target = {
    isConnected: true,
    get value() {
      return (value ??= viewport.scrollTop);
    }
  };
  home.ensureMainVerticalVisibility(target, "up");
  for (let i = 1; i <= 8; i++) frame(4000 + (i * 1000) / 60);
  assert.ok(value > 0 && value < 1600, String(value));
  assert.equal(viewport.scrollTop, value);
  assert.equal(home.isScrollAnimationActive(viewport, "y"), false);
});

test("reversing onto an aligned card redirects a running spring", () => {
  now = 5000;
  const track = scroller();
  const home = {
    ...methods02,
    ...methods03,
    ...methods17,
    shouldUseImmediateFocusScroll: () => false,
    layoutMode: "modern",
    getModernTrackAlignedScrollTarget: (target) => ({ container: track, value: target.value })
  };
  home.ensureTrackHorizontalVisibility({ isConnected: true, value: 1600 }, "right");
  for (let i = 0; i <= 4; i++) frame(5000 + (i * 1000) / 60);
  let value = null;
  const target = {
    isConnected: true,
    get value() {
      return (value ??= track.scrollLeft);
    }
  };
  home.ensureTrackHorizontalVisibility(target, "left");
  for (let i = 5; i <= 90; i++) frame(5000 + (i * 1000) / 60);
  assert.ok(value > 0 && value < 1600, String(value));
  assert.equal(track.scrollLeft, value);
  assert.equal(home.isScrollAnimationActive(track, "x"), false);
});
