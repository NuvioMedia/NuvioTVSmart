import assert from "node:assert/strict";
import test from "node:test";
import {
  createHomeRowWindow,
  getHomeTrackScrollLeft,
  restoreHomeTrackScrollLeft,
  isHomeRowWindowSupported,
  HOME_ROW_PARKED_CLASS
} from "./homeRowWindow.js";

function section({ height = 392, focused = false, rowKey = "" } = {}) {
  const classes = new Set();
  const node = {
    isConnected: true,
    offsetHeight: height,
    style: { height: "" },
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name)
    },
    dataset: { rowKey },
    querySelector: (selector) => (selector === ".focused" && focused ? {} : null),
    previousElementSibling: null,
    nextElementSibling: null
  };
  node.closest = () => node;
  return node;
}

function setup(sections, options = {}) {
  const observers = [];
  class IntersectionObserver {
    constructor(callback) {
      this.callback = callback;
      this.targets = new Set();
      this.connected = true;
      observers.push(this);
    }
    observe(target) {
      this.targets.add(target);
    }
    unobserve(target) {
      this.targets.delete(target);
    }
    disconnect() {
      this.connected = false;
    }
  }
  const rowWindow = createHomeRowWindow({ root: {}, scope: { IntersectionObserver }, ...options });
  rowWindow.observe(sections);
  const report = (visible) =>
    observers[observers.length - 1].callback(
      sections.map((target, index) => ({ target, isIntersecting: visible.includes(index) }))
    );
  return { rowWindow, observers, report };
}

const parked = (node) => node.classList.contains(HOME_ROW_PARKED_CLASS);

test("rows outside the margin keep their height and are parked", () => {
  const rows = [section(), section(), section({ height: 285 })];
  const { report } = setup(rows);
  report([0]);
  assert.equal(parked(rows[0]), false);
  assert.equal(parked(rows[2]), true);
  assert.equal(rows[2].style.height, "285px");
});

test("a row coming back inside the margin is restored", () => {
  const rows = [section(), section()];
  const { report } = setup(rows);
  report([0]);
  report([0, 1]);
  assert.equal(parked(rows[1]), false);
  assert.equal(rows[1].style.height, "");
});

test("the focused row and empty rows are never parked", () => {
  const rows = [section({ focused: true }), section({ height: 0 })];
  const { report } = setup(rows);
  report([]);
  assert.equal(parked(rows[0]), false);
  assert.equal(parked(rows[1]), false);
});

test("ensureReady restores the target row and its neighbours in the same task", () => {
  const rows = [section(), section(), section(), section()];
  rows[2].previousElementSibling = rows[1];
  rows[2].nextElementSibling = rows[3];
  const { rowWindow, observers, report } = setup(rows);
  report([]);
  assert.equal(rowWindow.ensureReady(rows[2]), true);
  assert.deepEqual(rows.map(parked), [true, false, false, false]);
  // The hand-restored rows are re-reported by a fresh observer.
  assert.equal(observers.length, 2);
  assert.equal(observers[0].connected, false);
  assert.equal(observers[1].targets.size, 4);
  assert.equal(rowWindow.ensureReady(rows[2]), false);
});

test("restoring a saved position wakes only the rows it names", () => {
  const rows = [section({ rowKey: "a" }), section({ rowKey: "b" }), section({ rowKey: "c" })];
  const { rowWindow, report } = setup(rows);
  report([]);
  assert.equal(rowWindow.ensureRowKeysReady(["b", undefined, ""]), true);
  assert.deepEqual(rows.map(parked), [true, false, true]);
  assert.equal(rowWindow.ensureRowKeysReady(["missing"]), false);
});

test("observe drops removed rows; destroy leaves rows parked for the next window", () => {
  const rows = [section(), section()];
  const { rowWindow, observers, report } = setup(rows);
  report([]);
  rowWindow.observe([rows[0]]);
  assert.equal(observers[0].targets.has(rows[1]), false);
  rowWindow.destroy();
  assert.equal(observers[0].connected, false);
  assert.equal(parked(rows[0]), true);
  // A new window over the same DOM restores the rows that come into view.
  const next = setup(rows);
  next.report([0]);
  assert.equal(parked(rows[0]), false);
});

test("the kill switch and missing IntersectionObserver disable the window", () => {
  assert.equal(isHomeRowWindowSupported({}), false);
  assert.equal(
    isHomeRowWindowSupported({ IntersectionObserver() {}, __NUVIO_HOME_ROW_WINDOW__: false }),
    false
  );
  assert.equal(isHomeRowWindowSupported({ IntersectionObserver() {} }), true);
});

test("a parked track reports the scroll offset it had when parked", () => {
  // Without content-visibility the parked track has no box and reads 0.
  const row = section();
  const track = { scrollLeft: 900, closest: () => (parked(row) ? row : null) };
  row.querySelectorAll = (selector) =>
    selector.split(", ").includes(".home-track") ? [track] : [];
  const { report } = setup([row]);
  report([]);
  track.scrollLeft = 0;
  assert.equal(getHomeTrackScrollLeft(track), 900);
  report([0]);
  track.scrollLeft = 120;
  assert.equal(getHomeTrackScrollLeft(track), 120);
});

test("restoring an offset only writes to the tracks that have to move", () => {
  const row = section();
  let offset = 0;
  let writes = 0;
  const track = {
    get scrollLeft() {
      return offset;
    },
    set scrollLeft(value) {
      writes += 1;
      offset = value;
    },
    closest: () => (parked(row) ? row : null)
  };
  row.querySelectorAll = (selector) =>
    selector.split(", ").includes(".home-track") ? [track] : [];
  const { report } = setup([row]);
  report([]);

  restoreHomeTrackScrollLeft(track, 0);
  assert.equal(writes, 0, "a parked row at its saved offset is not laid out");

  restoreHomeTrackScrollLeft(track, 300);
  assert.deepEqual([writes, offset], [1, 300]);
  assert.equal(
    getHomeTrackScrollLeft(track),
    300,
    "the row is still parked and reports the new offset"
  );

  restoreHomeTrackScrollLeft(track, 0);
  assert.deepEqual([writes, offset], [2, 0]);
});

test("rows returning from parked notify the hydration pass", () => {
  const revealed = [];
  const rows = [section(), section(), section()];
  const { report } = setup(rows, { onRowsRevealed: () => revealed.push("revealed") });
  report([0]);
  assert.equal(parked(rows[1]), true);
  assert.equal(revealed.length, 0, "parking rows must not request artwork");

  report([1]);
  assert.equal(parked(rows[1]), false);
  assert.equal(revealed.length, 1, "unparking a row must request a hydration pass");

  report([1, 2]);
  assert.equal(revealed.length, 2, "each newly revealed row triggers one coalesced request");
  report([1, 2]);
  assert.equal(revealed.length, 2, "already visible rows must not request repeated passes");
});

// Chromium before 58: no isIntersecting, and no entry for a row that is
// already outside the margin when it is observed.
function legacySetup(rows, inside) {
  const observers = [];
  const frames = [];
  const timers = [];
  class IntersectionObserver {
    constructor(callback) {
      this.callback = callback;
      this.last = new Map();
      this.records = [];
      observers.push(this);
    }
    observe(target) {
      this.last.set(target, false);
    }
    unobserve(target) {
      this.last.delete(target);
    }
    disconnect() {
      this.last.clear();
      this.records = [];
    }
    takeRecords() {
      return this.records.splice(0);
    }
    compute() {
      this.last.forEach((was, target) => {
        const now = inside.has(target);
        if (was !== now) {
          this.last.set(target, now);
          this.records.push({
            target,
            intersectionRatio: now ? inside.get(target) : 0,
            intersectionRect: { width: now ? 1920 : 0, height: 0 }
          });
        }
      });
    }
  }
  const rowWindow = createHomeRowWindow({
    root: {},
    scope: {
      IntersectionObserver,
      IntersectionObserverEntry: class {},
      requestAnimationFrame: (callback) => frames.push(callback),
      setTimeout: (callback) => timers.push(callback),
      clearTimeout() {}
    }
  });
  rowWindow.observe(rows);
  const frame = ({ deliver = false } = {}) => {
    frames.splice(0).forEach((callback) => callback());
    const current = observers[observers.length - 1];
    current.compute();
    if (deliver) current.callback(current.takeRecords());
    timers.splice(0).forEach((callback) => callback());
    if (current.records.length) current.callback(current.takeRecords());
  };
  return { rowWindow, frame };
}

test("engines before Chromium 58 park the rows that start outside the margin", () => {
  for (const deliver of [true, false]) {
    const rows = [section(), section(), section()];
    const inside = new Map([[rows[0], 1]]);
    const { rowWindow, frame } = legacySetup(rows, inside);
    frame({ deliver });
    assert.deepEqual(rows.map(parked), [false, true, true]);

    // A catalog that loads later, below the visible rows.
    const late = section();
    rowWindow.observe([...rows, late]);
    frame({ deliver });
    assert.equal(parked(late), true);

    // The margin edge touches the row first: ratio 0, but it is coming in.
    inside.set(rows[1], 0);
    frame({ deliver });
    assert.deepEqual(rows.map(parked), [false, false, true]);

    // A row restored by hand outside the margin is parked again.
    rows[2].previousElementSibling = rows[1];
    assert.equal(rowWindow.ensureReady(rows[2]), true);
    assert.equal(parked(rows[2]), false);
    frame({ deliver });
    assert.deepEqual(rows.map(parked), [false, false, true]);
  }
});

test("a window destroyed before the first frame parks nothing", () => {
  const rows = [section()];
  const { rowWindow, frame } = legacySetup(rows, new Map());
  rowWindow.destroy();
  frame();
  assert.equal(parked(rows[0]), false);
});
