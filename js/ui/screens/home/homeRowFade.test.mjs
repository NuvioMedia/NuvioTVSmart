import assert from "node:assert/strict";
import test from "node:test";
import {
  HOME_MODERN_ROW_FADE_DISTANCE_DP,
  HOME_MODERN_ROW_FADE_DISTANCE_PX,
  HOME_MODERN_ROW_FADE_SELECTOR,
  computeModernRowFadeAlpha,
  formatModernRowFadeOpacity
} from "./homeRowFade.js";
import { createHomeScreenMethods31 } from "./homeScreenMethods-31-modern-row-fade.js";

function createClassList(initial = []) {
  const classes = new Set(initial);
  return {
    add: (name) => classes.add(name),
    remove: (name) => classes.delete(name),
    contains: (name) => classes.has(name)
  };
}

function createStyle(initial = {}) {
  const values = new Map(Object.entries(initial));
  let writes = 0;
  return {
    get opacity() {
      return values.get("opacity") || "";
    },
    set opacity(value) {
      const next = String(value ?? "");
      if (next === this.opacity) return;
      writes += 1;
      if (next === "") values.delete("opacity");
      else values.set("opacity", next);
    },
    setProperty(name, value) {
      if (name === "opacity") this.opacity = value;
    },
    removeProperty(name) {
      if (name === "opacity") this.opacity = "";
    },
    getWrites: () => writes,
    get: (name) => values.get(name) || ""
  };
}

function createHarness({ layoutMode = "modern" } = {}) {
  const reads = { viewport: 0, rows: 0 };
  const querySelectors = [];
  const scroll = { top: 0 };
  const viewportTop = 500;
  const rows = [];
  let focusedNode = null;

  const viewport = {
    isConnected: true,
    classList: createClassList(["home-modern-rows-viewport"]),
    get scrollTop() {
      return scroll.top;
    },
    set scrollTop(value) {
      scroll.top = Number(value);
    },
    getBoundingClientRect() {
      reads.viewport += 1;
      return { top: viewportTop, bottom: viewportTop + 561 };
    },
    querySelectorAll(selector) {
      querySelectors.push(selector);
      return rows;
    }
  };

  const addRow = ({ id, bottom, height = 400, classes = [], style = {} }) => {
    const row = {
      id,
      isConnected: true,
      style: createStyle(style),
      classList: createClassList(["home-row", "home-modern-row", ...classes]),
      offsetTop: bottom - height,
      offsetHeight: height,
      getBoundingClientRect() {
        reads.rows += 1;
        return {
          top: viewportTop + row.offsetTop - scroll.top,
          bottom: viewportTop + bottom - scroll.top,
          height
        };
      }
    };
    row.closest = (selector) => (selector === HOME_MODERN_ROW_FADE_SELECTOR ? row : null);
    rows.push(row);
    return row;
  };

  const screen = {
    ...createHomeScreenMethods31(),
    layoutMode,
    container: {
      querySelector: (selector) => (selector === ".home-modern-rows-viewport" ? viewport : null)
    },
    getCurrentFocusedNode: () => focusedNode
  };

  return {
    screen,
    viewport,
    rows,
    reads,
    scroll,
    querySelectors,
    addRow,
    setFocusedNode: (node) => {
      focusedNode = node;
    },
    setFocusedRow: (row) => {
      focusedNode = {
        closest: (selector) => (selector === HOME_MODERN_ROW_FADE_SELECTOR ? row : null)
      };
    }
  };
}

test("Modern row fade uses Android's 160dp quadratic alpha curve", () => {
  assert.equal(HOME_MODERN_ROW_FADE_DISTANCE_DP, 160);
  assert.equal(HOME_MODERN_ROW_FADE_DISTANCE_PX, 320);

  assert.equal(computeModernRowFadeAlpha(-40), 0, "row above the edge is transparent");
  assert.equal(computeModernRowFadeAlpha(0), 0, "row bottom at the edge is transparent");
  assert.equal(computeModernRowFadeAlpha(80), 0.0625, "quarter-way: mostly transparent");
  assert.equal(computeModernRowFadeAlpha(160), 0.25, "half-way: mostly transparent");
  assert.ok(Math.abs(computeModernRowFadeAlpha(256) - 0.64) < 1e-12, "80%: mostly visible");
  assert.equal(computeModernRowFadeAlpha(320), 1, "full distance is fully opaque");
  assert.equal(computeModernRowFadeAlpha(640), 1, "rows below the fade band stay opaque");
  assert.equal(computeModernRowFadeAlpha(160, 0), 1, "invalid distance falls back to visible");
  assert.equal(computeModernRowFadeAlpha(Number.NaN), 1);

  assert.equal(formatModernRowFadeOpacity(1), "");
  assert.equal(formatModernRowFadeOpacity(1.2), "");
  assert.equal(formatModernRowFadeOpacity(0), "0");
  assert.equal(formatModernRowFadeOpacity(-0.2), "0");
  assert.equal(formatModernRowFadeOpacity(0.25), "0.25");
  assert.equal(formatModernRowFadeOpacity(0.015625), "0.016");
});

test("Modern rows fade out under the hero edge and fade back in without per-frame layout reads", () => {
  const harness = createHarness();
  const row0 = harness.addRow({ id: "row-0", bottom: 400 });
  const row1 = harness.addRow({ id: "row-1", bottom: 848 });
  const row2 = harness.addRow({ id: "row-2", bottom: 1296 });
  harness.setFocusedRow(row1);

  assert.equal(harness.screen.refreshModernRowFadeMetrics(harness.viewport), true);
  assert.deepEqual(harness.querySelectors, [HOME_MODERN_ROW_FADE_SELECTOR]);
  assert.equal(harness.reads.viewport, 1);
  assert.equal(harness.reads.rows, 3);
  assert.equal(row0.style.opacity, "");
  assert.equal(row1.style.opacity, "");
  assert.equal(row2.style.opacity, "");

  // Scroll down: row-0's bottom moves 300px below the top edge.
  harness.reads.viewport = 0;
  harness.reads.rows = 0;
  harness.scroll.top = 100;
  assert.equal(harness.screen.onHomeViewportVerticalScrollFrame(harness.viewport, 100), undefined);
  assert.equal(harness.reads.viewport, 0, "scroll frames use cached row metrics");
  assert.equal(harness.reads.rows, 0, "scroll frames must not measure rows");
  assert.equal(row0.style.opacity, "0.879");
  assert.equal(row1.style.opacity, "");
  assert.equal(row2.style.opacity, "");

  // Scroll further: row-0's bottom reaches the edge; row-1 is still visible.
  const writesBefore = row0.style.getWrites();
  harness.screen.onHomeViewportVerticalScrollFrame(harness.viewport, 400);
  assert.equal(harness.reads.rows, 0);
  assert.equal(row0.style.opacity, "0");
  assert.ok(row0.style.getWrites() > writesBefore);

  // Writing the same scroll position again must not touch styles again.
  const writesAtEdge = row0.style.getWrites();
  harness.screen.onHomeViewportVerticalScrollFrame(harness.viewport, 400);
  assert.equal(row0.style.getWrites(), writesAtEdge);

  // Coming back down fades the row in quadratically and clears inline opacity at rest.
  harness.screen.onHomeViewportVerticalScrollFrame(harness.viewport, 248);
  assert.equal(harness.reads.rows, 0);
  assert.equal(row0.style.opacity, "0.226");
  harness.screen.onHomeViewportVerticalScrollFrame(harness.viewport, 0);
  assert.equal(row0.style.opacity, "");
  assert.equal(row0.style.get("opacity"), "");
});

test("the focused row stays fully visible at rest but fades once scrolled under the edge", () => {
  const harness = createHarness();
  const row0 = harness.addRow({ id: "row-0", bottom: 400 });
  const row1 = harness.addRow({ id: "row-1", bottom: 848 });
  harness.screen.refreshModernRowFadeMetrics(harness.viewport);

  // A focused row at rest in the fade band keeps its title and card opaque.
  const restHarness = createHarness();
  const shortRow = restHarness.addRow({ id: "short-row", bottom: 300, height: 200 });
  restHarness.setFocusedRow(shortRow);
  restHarness.screen.refreshModernRowFadeMetrics(restHarness.viewport);
  assert.equal(shortRow.style.opacity, "", "focused row is exempt while its top is in view");

  // Wheel/pointer scrolling can move the focused row above the viewport edge.
  restHarness.screen.onHomeViewportVerticalScrollFrame(restHarness.viewport, 150);
  assert.equal(shortRow.style.opacity, "0.22", "focused row fades once the edge cuts it");

  // An unfocused row fades through the band and clears at full opacity.
  harness.screen.onHomeViewportVerticalScrollFrame(harness.viewport, 240);
  assert.equal(row0.style.opacity, "0.25");
  harness.setFocusedRow(row0);
  harness.screen.onHomeViewportVerticalScrollFrame(harness.viewport, 240);
  assert.equal(row0.style.opacity, "0.25", "focused row above the edge still fades");
  assert.equal(row1.style.opacity, "");

  // Focus-driven updates without an explicit position read the viewport offset.
  harness.setFocusedRow(row1);
  harness.scroll.top = 240;
  harness.screen.applyModernRowFade();
  assert.equal(row0.style.opacity, "0.25");
  assert.equal(row1.style.opacity, "");
});

test("scroll frames check focus only for uncut rows inside the fade band", () => {
  const harness = createHarness();
  // At scroll 400: cut by the edge, short and uncut in the band, below the band.
  const rows = [
    harness.addRow({ id: "cut", bottom: 500, height: 400 }),
    harness.addRow({ id: "short", bottom: 700, height: 200 }),
    harness.addRow({ id: "below", bottom: 1200, height: 400 })
  ];
  harness.screen.refreshModernRowFadeMetrics(harness.viewport);
  const checked = [];
  rows.forEach((row) => {
    row.classList.contains = (name) => {
      checked.push(row.id);
      return name === "focused";
    };
  });
  harness.screen.onHomeViewportVerticalScrollFrame(harness.viewport, 400);
  assert.deepEqual(checked, ["short"]);
  assert.deepEqual(
    rows.map((row) => row.style.opacity),
    ["0.098", "", ""]
  );
});

test("fade only applies to Modern layout rows and preserves parked-row state", () => {
  const classic = createHarness({ layoutMode: "classic" });
  const classicRow = classic.addRow({ id: "classic-row", bottom: 160 });
  assert.equal(classic.screen.refreshModernRowFadeMetrics(classic.viewport), false);
  assert.equal(classic.screen.updateModernRowFade({ refreshMetrics: true }), false);
  assert.equal(classic.screen.onHomeViewportVerticalScrollFrame(classic.viewport, 0), undefined);
  assert.equal(classicRow.style.opacity, "");
  assert.equal(classic.reads.rows, 0);

  const modern = createHarness();
  const parked = modern.addRow({
    id: "parked-row",
    bottom: 160,
    classes: ["home-row-parked"],
    style: { height: "400px" }
  });
  modern.screen.refreshModernRowFadeMetrics(modern.viewport);
  assert.equal(parked.style.opacity, "0.25");
  assert.equal(parked.classList.contains("home-row-parked"), true, "parking class stays untouched");
  assert.equal(parked.style.get("height"), "400px", "parked row height stays pinned");
});

test("scheduled fade updates coalesce layout measurement into one rAF and skip reads while dirty", () => {
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;
  const queued = new Map();
  let nextId = 1;
  globalThis.requestAnimationFrame = (callback) => {
    const id = nextId++;
    queued.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    queued.delete(id);
  };

  try {
    const harness = createHarness();
    const row0 = harness.addRow({ id: "row-0", bottom: 400 });
    harness.addRow({ id: "row-1", bottom: 848 });

    harness.screen.scheduleModernRowFadeUpdate({ refreshMetrics: true });
    harness.screen.scheduleModernRowFadeUpdate();
    assert.equal(queued.size, 1, "multiple requests share one animation frame");

    // A scroll frame arriving before the measure must not read layout synchronously.
    harness.scroll.top = 100;
    harness.screen.onHomeViewportVerticalScrollFrame(harness.viewport, 100);
    assert.equal(harness.reads.viewport, 0);
    assert.equal(harness.reads.rows, 0);
    assert.equal(queued.size, 1);

    const callback = Array.from(queued.values())[0];
    queued.clear();
    callback();
    assert.equal(harness.reads.viewport, 1);
    assert.equal(harness.reads.rows, 2);
    assert.equal(row0.style.opacity, "0.879");

    // A non-viewport scroller (e.g. a horizontal track) is ignored.
    const track = {
      classList: createClassList(["home-track"]),
      getBoundingClientRect: () => {
        harness.reads.viewport += 1;
        return { top: 0, bottom: 0 };
      }
    };
    harness.screen.onHomeViewportVerticalScrollFrame(track, 123);
    assert.equal(harness.reads.rows, 2);
  } finally {
    if (originalRaf === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      globalThis.requestAnimationFrame = originalRaf;
    }
    if (originalCancelRaf === undefined) {
      delete globalThis.cancelAnimationFrame;
    } else {
      globalThis.cancelAnimationFrame = originalCancelRaf;
    }
  }
});
