import assert from "node:assert/strict";
import test from "node:test";
import { createHomeScreenMethods17 } from "./homeScreenMethods-17-end-modern-vertical-fast-scroll.js";

function createClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (cls) => set.add(cls),
    remove: (cls) => set.delete(cls),
    contains: (cls) => set.has(cls)
  };
}

test("getModernVerticalFastScrollMaxScrollTop clamps fast scroll to lastRowTop - 8 instead of scrolling into bottom padding", () => {
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const originalPerfNow = globalThis.performance?.now?.bind(globalThis.performance);

  let now = 1000;
  let nextRafId = 1;
  let nextTimerId = 1;
  const rafs = new Map();
  const timers = new Map();

  globalThis.requestAnimationFrame = (fn) => {
    const id = nextRafId++;
    rafs.set(id, fn);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    rafs.delete(id);
  };
  globalThis.setTimeout = (fn) => {
    const id = nextTimerId++;
    timers.set(id, fn);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    timers.delete(id);
  };
  if (globalThis.performance) {
    globalThis.performance.now = () => now;
  }

  try {
    // 1080p viewport: height 561px (52vh), mainRect.top = 519, 6 rows of 414px each,
    // plus 561px bottom padding -> scrollHeight = 3045, rawMax = 2484.
    const mainRectTop = 519;
    const rowHeight = 414;
    const rowCount = 6;
    const main = {
      isConnected: true,
      clientHeight: 561,
      scrollHeight: rowCount * rowHeight + 561,
      scrollTop: 0,
      classList: createClassList(),
      getBoundingClientRect: () => ({ top: mainRectTop, bottom: mainRectTop + 561 })
    };

    const rows = Array.from({ length: rowCount }, (_, idx) => {
      const parked = idx >= 4;
      const section = {
        id: `row-${idx}`,
        classList: createClassList(
          parked ? ["home-modern-row", "home-row-parked"] : ["home-modern-row"]
        ),
        closest: () => section,
        getBoundingClientRect: () => ({
          top: mainRectTop + idx * rowHeight - main.scrollTop,
          bottom: mainRectTop + (idx + 1) * rowHeight - main.scrollTop
        })
      };
      return [section];
    });

    const landDirections = [];
    const screen = {
      ...createHomeScreenMethods17(),
      layoutMode: "modern",
      container: {
        querySelector: (sel) => (sel === ".home-modern-rows-viewport" ? main : null)
      },
      navModel: { rows },
      getMainFocusAnchor: (node) => node,
      shouldUseImmediateFocusScroll: () => false,
      cancelModernCameraFollow: () => {},
      cancelScrollAnimation: () => {},
      getCurrentFocusedNode: () => rows[0][0],
      scheduleHomeLazyImageHydration: () => {},
      landModernVerticalFastScroll(dir) {
        landDirections.push(dir);
        return true;
      }
    };

    const expectedMax = (rowCount - 1) * rowHeight - 8; // 2070 - 8 = 2062 (vs rawMax 2484)
    assert.equal(screen.getModernVerticalFastScrollMaxScrollTop(main), expectedMax);
    assert.equal(screen.canModernFastScroll(main, 1), true);
    assert.equal(screen.startModernVerticalFastScroll(1), true);
    assert.equal(main.classList.contains("is-camera-scrolling"), true);

    // The first frame can be timestamped before the input handler ran.
    for (const timestamp of [now - 8, now]) {
      const callbacks = Array.from(rafs.values());
      rafs.clear();
      assert.equal(callbacks.length, 1);
      callbacks[0](timestamp);
      assert.equal(main.scrollTop, 0);
      assert.deepEqual(landDirections, [], "a stale frame must not land the camera");
      assert.equal(rafs.size, 1);
    }

    // Even a positive subpixel step must keep the next frame scheduled.
    const [firstMove] = rafs.values();
    rafs.clear();
    firstMove(now + 0.01);
    assert.deepEqual(landDirections, []);
    assert.equal(rafs.size, 1);

    let steps = 0;
    while (rafs.size && steps < 100) {
      now += 32;
      const batch = Array.from(rafs.entries());
      rafs.clear();
      for (const [, fn] of batch) {
        fn(now);
      }
      steps += 1;
    }

    assert.equal(main.scrollTop, expectedMax, "fast scroll must stop at lastRowTop - 8");
    assert.equal(main.classList.contains("is-camera-scrolling"), false);
    assert.equal(screen.canModernFastScroll(main, 1), false);
    assert.deepEqual(landDirections, [1]);

    const lastRowRect = rows[rowCount - 1][0].getBoundingClientRect();
    assert.equal(lastRowRect.top, mainRectTop + 8);
    assert.equal(lastRowRect.bottom, mainRectTop + 8 + rowHeight);
  } finally {
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    if (globalThis.performance && originalPerfNow) {
      globalThis.performance.now = originalPerfNow;
    }
  }
});

test("getModernVerticalFastScrollMaxScrollTop falls back to rawMax when layout is missing or extra scrollable content lies below lastAnchor", () => {
  const methods = createHomeScreenMethods17();

  // No navModel -> rawMax.
  const screenNoNav = { ...methods };
  assert.equal(
    screenNoNav.getModernVerticalFastScrollMaxScrollTop({ scrollHeight: 2000, clientHeight: 600 }),
    1400
  );
  assert.equal(
    screenNoNav.getModernVerticalFastScrollMaxScrollTop({ scrollHeight: 400, clientHeight: 600 }),
    0
  );

  // Large unmounted content tail below lastAnchor (rawMax - lastRowBottom > max(clientHeight, 200)) -> rawMax.
  const main = {
    clientHeight: 560,
    scrollHeight: 6000,
    scrollTop: 0,
    getBoundingClientRect: () => ({ top: 500, bottom: 1060 })
  };
  const anchor = {
    getBoundingClientRect: () => ({ top: 800, bottom: 1200 })
  };
  const screenLargeTail = {
    ...methods,
    navModel: { rows: [[anchor]] },
    getMainFocusAnchor: (n) => n
  };
  assert.equal(screenLargeTail.getModernVerticalFastScrollMaxScrollTop(main), 5440);
});

test("landModernVerticalFastScroll falls back to parked rows, boundary rows, ensureReady, and reuses the focused row", () => {
  const methods = createHomeScreenMethods17();

  const makeRow = (id, top, bottom, parked) => {
    const section = {
      id,
      classList: createClassList(
        parked ? ["home-modern-row", "home-row-parked"] : ["home-modern-row"]
      ),
      closest: () => section,
      getBoundingClientRect: () => ({ top, bottom })
    };
    return section;
  };

  const mainViewport = {
    isConnected: true,
    clientHeight: 561,
    scrollHeight: 2000,
    scrollTop: 900,
    classList: createClassList(),
    getBoundingClientRect: () => ({ top: 519, bottom: 1080 })
  };

  // Case 1: Only a parked row overlaps viewport -> 2nd pass finds it, calls ensureReady, and focuses it.
  const row0 = makeRow("row-0", -500, -100, false);
  const row1Parked = makeRow("row-1-parked", 520, 920, true);
  const ensureReadyCalls = [];
  const focusCalls = [];
  const screenParked = {
    ...methods,
    container: {
      querySelector: (sel) => {
        if (sel === ".home-modern-rows-viewport") return mainViewport;
        if (sel === ".home-main .focusable.focused") return row0;
        return null;
      }
    },
    navModel: { rows: [[row0], [row1Parked]] },
    homeRowWindow: {
      ensureReady: (node) => ensureReadyCalls.push(node.id)
    },
    getMainFocusAnchor: (node) => node,
    resolveBestVisibleNodeForRow: (rowNodes) => rowNodes[0] || null,
    focusNode: (current, target, direction, inputMeta) => {
      focusCalls.push({
        current: current?.id,
        target: target?.id,
        direction,
        repeat: Boolean(inputMeta?.repeat)
      });
      return true;
    },
    ensureMainVerticalVisibility: () => {},
    syncMainFocusToViewport: () => {}
  };

  assert.equal(screenParked.landModernVerticalFastScroll(1), true);
  assert.deepEqual(ensureReadyCalls, ["row-1-parked"]);
  assert.deepEqual(focusCalls, [
    { current: "row-0", target: "row-1-parked", direction: "down", repeat: true }
  ]);

  // Case 2: Every row is offscreen AND current focus is already on last row ->
  // falls back to last row, calls ensureReady, and refreshes focus state without
  // scrolling the row back to the top on release (the row was there already).
  const topRow = makeRow("first-row", -900, -500, false);
  const bottomRow = makeRow("last-row", -400, 0, true);
  const snapCalls = [];
  const syncCalls = [];
  const fallbackReady = [];
  const screenOvershot = {
    ...methods,
    container: {
      querySelector: (sel) => {
        if (sel === ".home-modern-rows-viewport") return mainViewport;
        if (sel === ".home-main .focusable.focused") return bottomRow;
        return null;
      }
    },
    navModel: { rows: [[topRow], [bottomRow]] },
    homeRowWindow: {
      ensureReady: (node) => fallbackReady.push(node.id)
    },
    getMainFocusAnchor: (node) => node,
    resolveBestVisibleNodeForRow: (rowNodes) => rowNodes[0] || null,
    focusNode: () => true,
    ensureMainVerticalVisibility: (target, dir) => snapCalls.push({ id: target.id, dir }),
    syncMainFocusToViewport: (opts) => syncCalls.push(opts)
  };

  assert.equal(screenOvershot.landModernVerticalFastScroll(1), false);
  assert.deepEqual(fallbackReady, ["last-row"]);
  assert.deepEqual(snapCalls, []);
  assert.deepEqual(syncCalls, [{ suppressFlows: false }]);

  // Case 3: Upward empty-visible fallback chooses rows[0].
  const upReady = [];
  const upFocus = [];
  const screenUp = {
    ...methods,
    container: {
      querySelector: (sel) => {
        if (sel === ".home-modern-rows-viewport") return mainViewport;
        if (sel === ".home-main .focusable.focused") return bottomRow;
        return null;
      }
    },
    navModel: { rows: [[topRow], [bottomRow]] },
    homeRowWindow: {
      ensureReady: (node) => upReady.push(node.id)
    },
    getMainFocusAnchor: (node) => node,
    resolveBestVisibleNodeForRow: (rowNodes) => rowNodes[0] || null,
    focusNode: (_cur, target, dir) => {
      upFocus.push({ id: target.id, dir });
      return true;
    },
    ensureMainVerticalVisibility: () => {},
    syncMainFocusToViewport: () => {}
  };

  assert.equal(screenUp.landModernVerticalFastScroll(-1), true);
  assert.deepEqual(upReady, ["first-row"]);
  assert.deepEqual(upFocus, [{ id: "first-row", dir: "up" }]);
});
