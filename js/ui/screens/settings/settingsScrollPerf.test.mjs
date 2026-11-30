import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const helpers07Source = readFileSync(
  new URL("./settingsScreenHelpers-07-normalize-tmdb-language-code.js", import.meta.url),
  "utf8"
);
const helpers08Source = readFileSync(
  new URL("./settingsScreenHelpers-08-update-settings-scroll-indicators.js", import.meta.url),
  "utf8"
);
const helpers09Source = readFileSync(
  new URL("./settingsScreenHelpers-09-update-settings-marquee-targets.js", import.meta.url),
  "utf8"
);

function extractFunction(source, name) {
  const start = source.indexOf(`export function ${name}(`);
  assert.notEqual(start, -1, `Could not find ${name}`);
  const rest = source.slice(start);
  const nextExport = rest.slice(1).search(/\nexport\s+(?:async\s+)?function\s+/);
  const block = nextExport === -1 ? rest : rest.slice(0, nextExport + 1);
  return block.replace(/^export /, "");
}

function buildScrollHarness({ isTv = true, constrained = false } = {}) {
  let nowMs = 1000;
  let nextRafId = 1;
  const rafQueue = new Map();
  const scrollWrites = [];
  let layoutReadsDuringRaf = 0;
  let inRaf = false;

  const frameClasses = new Set();
  const frame = {
    isConnected: true,
    classList: {
      toggle(cls, force) {
        if (force) frameClasses.add(cls);
        else frameClasses.delete(cls);
      }
    }
  };

  let _scrollTop = 0;
  const container = {
    isConnected: true,
    clientWidth: 1000,
    clientHeight: 770,
    scrollWidth: 1000,
    scrollHeight: 1463,
    classList: { contains: (cls) => cls === "settings-content" },
    closest: (sel) => (sel.includes(".settings-content-frame") ? frame : null),
    get scrollTop() {
      if (inRaf) layoutReadsDuringRaf += 1;
      return _scrollTop;
    },
    set scrollTop(v) {
      _scrollTop = v;
      scrollWrites.push(v);
    }
  };
  Object.defineProperty(container, "scrollHeight", {
    get() {
      if (inRaf) layoutReadsDuringRaf += 1;
      return 1463;
    }
  });
  Object.defineProperty(container, "clientHeight", {
    get() {
      if (inRaf) layoutReadsDuringRaf += 1;
      return 770;
    }
  });

  const previousDoc = globalThis.document;
  const previousPerf = globalThis.performance;
  const previousRaf = globalThis.requestAnimationFrame;
  const previousCancelRaf = globalThis.cancelAnimationFrame;

  globalThis.document = {
    body: {
      classList: {
        contains: (cls) => (constrained ? cls === "performance-constrained" : false)
      }
    }
  };
  globalThis.performance = { now: () => nowMs };
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  const toggleFn = extractFunction(
    helpers08Source.replace(
      "function toggleIndicatorState",
      "export function toggleIndicatorState"
    ),
    "toggleIndicatorState"
  );
  const updateIndFn = extractFunction(helpers08Source, "updateSettingsScrollIndicators");
  const updateIndSoonFn = extractFunction(helpers08Source, "updateSettingsScrollIndicatorsSoon");
  const bindIndFn = extractFunction(helpers08Source, "bindSettingsScrollIndicators");
  const getMaxFn = extractFunction(helpers07Source, "getScrollMax");
  const getPosFn = extractFunction(helpers07Source, "getScrollPosition");
  const setPosFn = extractFunction(helpers07Source, "setScrollPosition");
  const animateFn = extractFunction(helpers07Source, "animateSettingsScroll");

  const { animateSettingsScroll, bindSettingsScrollIndicators } = new Function(
    "Platform",
    "SETTINGS_RAIL_SCROLL_STIFFNESS",
    "SETTINGS_RAIL_SCROLL_DAMPING_RATIO",
    `${toggleFn}\n${updateIndFn}\n${updateIndSoonFn}\n${bindIndFn}\n${getMaxFn}\n${getPosFn}\n${setPosFn}\n${animateFn}\nreturn { animateSettingsScroll, bindSettingsScrollIndicators };`
  )({ isTizen: () => isTv, isWebOS: () => false }, 180, 0.95);

  const stepFrame = (dtMs = 16.7) => {
    nowMs += dtMs;
    const entries = Array.from(rafQueue.entries());
    rafQueue.clear();
    inRaf = true;
    try {
      for (const [, cb] of entries) {
        cb(nowMs);
      }
    } finally {
      inRaf = false;
    }
  };

  const cleanup = () => {
    globalThis.document = previousDoc;
    globalThis.performance = previousPerf;
    globalThis.requestAnimationFrame = previousRaf;
    globalThis.cancelAnimationFrame = previousCancelRaf;
  };

  return {
    container,
    frameClasses,
    scrollWrites,
    getLayoutReadsDuringRaf: () => layoutReadsDuringRaf,
    getPendingRafCount: () => rafQueue.size,
    animateSettingsScroll,
    bindSettingsScrollIndicators,
    stepFrame,
    cleanup
  };
}

test("animateSettingsScroll retargets continuously, writes integers only, and performs zero layout reads in rAF", () => {
  const h = buildScrollHarness({ isTv: true, constrained: false });
  try {
    h.animateSettingsScroll(h.container, 300, "y", { maxScroll: 693 });
    assert.equal(h.getPendingRafCount(), 1);
    h.stepFrame(16.7);
    const midPos = h.container._settingsSpringStateY.position;
    const midVel = h.container._settingsSpringStateY.velocity;
    assert.ok(midPos > 0, "spring should advance");
    assert.ok(midVel > 0, "spring should have positive velocity");

    // Retarget while in flight: must preserve position and velocity
    h.animateSettingsScroll(h.container, 500, "y", { maxScroll: 693 });
    assert.equal(h.container._settingsSpringStateY.target, 500);
    assert.equal(h.container._settingsSpringStateY.position, midPos);
    assert.equal(h.container._settingsSpringStateY.velocity, midVel);

    let steps = 0;
    while (h.getPendingRafCount() > 0 && steps < 60) {
      h.stepFrame(16.7);
      steps += 1;
    }
    assert.equal(h.getPendingRafCount(), 0, "spring should settle");
    assert.equal(h.container.scrollTop, 500);
    assert.equal(h.getLayoutReadsDuringRaf(), 0, "zero layout reads inside rAF");
    assert.ok(
      h.scrollWrites.every((v) => Number.isInteger(v)),
      "all scrollTop writes must be integers"
    );
    assert.equal(h.frameClasses.has("can-scroll-backward"), true);
    assert.equal(h.frameClasses.has("can-scroll-forward"), true);
  } finally {
    h.cleanup();
  }
});

test("animateSettingsScroll snaps immediately on performance-constrained", () => {
  const h = buildScrollHarness({ isTv: true, constrained: true });
  try {
    h.animateSettingsScroll(h.container, 420, "y", { maxScroll: 693 });
    assert.equal(h.getPendingRafCount(), 0);
    assert.equal(h.container.scrollTop, 420);
  } finally {
    h.cleanup();
  }
});

test("bindSettingsScrollIndicators skips passive scroll reads while spring is active", () => {
  const h = buildScrollHarness({ isTv: true, constrained: false });
  try {
    let scrollListener = null;
    h.container.addEventListener = (type, fn) => {
      if (type === "scroll") scrollListener = fn;
    };
    h.bindSettingsScrollIndicators({
      querySelectorAll: () => [h.container]
    });
    assert.equal(typeof scrollListener, "function");

    h.container._settingsSpringActiveY = true;
    let reads = 0;
    const origClosest = h.container.closest;
    h.container.closest = (...args) => {
      reads += 1;
      return origClosest(...args);
    };
    scrollListener();
    assert.equal(reads, 0, "should skip indicator DOM reads while spring is active");

    h.container._settingsSpringActiveY = false;
    scrollListener();
    assert.ok(reads > 0, "should update indicators on manual/wheel scroll when idle");
  } finally {
    h.cleanup();
  }
});

test("animateSettingsRailScroll retargets continuously, writes integers only, and performs zero layout reads in rAF", () => {
  let nowMs = 1000;
  let nextRafId = 1;
  const rafQueue = new Map();
  const scrollWrites = [];
  let layoutReadsDuringRaf = 0;
  let inRaf = false;
  let _scrollLeft = 0;

  const frameClasses = new Set();
  const frame = {
    classList: {
      toggle(cls, force) {
        if (force) frameClasses.add(cls);
        else frameClasses.delete(cls);
      }
    }
  };
  const rail = {
    isConnected: true,
    clientWidth: 800,
    clientHeight: 88,
    scrollWidth: 2000,
    scrollHeight: 88,
    closest: (sel) => (sel === ".settings-sidebar-frame" ? frame : null),
    get scrollLeft() {
      if (inRaf) layoutReadsDuringRaf += 1;
      return _scrollLeft;
    },
    set scrollLeft(v) {
      _scrollLeft = v;
      scrollWrites.push(v);
    }
  };
  Object.defineProperty(rail, "scrollWidth", {
    get() {
      if (inRaf) layoutReadsDuringRaf += 1;
      return 2000;
    }
  });

  const prevDoc = globalThis.document;
  const prevPerf = globalThis.performance;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  globalThis.document = { body: { classList: { contains: (cls) => cls === "legacy-tizen" } } };
  globalThis.performance = { now: () => nowMs };
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => rafQueue.delete(id);

  try {
    const updateRailFn = extractFunction(helpers09Source, "updateSettingsRailIndicators");
    const animateRailFn = extractFunction(helpers09Source, "animateSettingsRailScroll");
    const { animateSettingsRailScroll } = new Function(
      "SETTINGS_RAIL_SCROLL_STIFFNESS",
      "SETTINGS_RAIL_SCROLL_DAMPING_RATIO",
      `${updateRailFn}\n${animateRailFn}\nreturn { animateSettingsRailScroll };`
    )(180, 0.95);

    animateSettingsRailScroll(rail, 300, "x", { maxScroll: 1200 });
    assert.equal(rail._settingsRailSpringActiveX, true);
    assert.equal(rafQueue.size, 1);

    const step = () => {
      nowMs += 16.7;
      const entries = Array.from(rafQueue.entries());
      rafQueue.clear();
      inRaf = true;
      try {
        for (const [, cb] of entries) cb(nowMs);
      } finally {
        inRaf = false;
      }
    };

    step();
    const midPos = rail._settingsRailSpringStateX.position;
    const midVel = rail._settingsRailSpringStateX.velocity;
    assert.ok(midPos > 0 && midVel > 0);

    animateSettingsRailScroll(rail, 500, "x", { maxScroll: 1200 });
    assert.equal(rail._settingsRailSpringStateX.position, midPos);
    assert.equal(rail._settingsRailSpringStateX.velocity, midVel);

    let steps = 0;
    while (rafQueue.size > 0 && steps < 60) {
      step();
      steps += 1;
    }
    assert.equal(rafQueue.size, 0);
    assert.equal(rail._settingsRailSpringActiveX, false);
    assert.equal(rail.scrollLeft, 500);
    assert.equal(layoutReadsDuringRaf, 0);
    assert.ok(scrollWrites.every((v) => Number.isInteger(v)));
  } finally {
    globalThis.document = prevDoc;
    globalThis.performance = prevPerf;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
  }
});

test("updateSettingsMarqueeTargets leaves idle non-marquee nav labels untouched", () => {
  const fn = extractFunction(helpers09Source, "updateSettingsMarqueeTargets");
  const { updateSettingsMarqueeTargets } = new Function(
    "isContentRtl",
    "SETTINGS_MARQUEE_VELOCITY_PX_PER_SECOND",
    `${fn}\nreturn { updateSettingsMarqueeTargets };`
  )(() => false, 90);

  let textWrites = 0;
  let dirWrites = 0;
  const idleLabel = {
    dataset: { marqueeText: "Advanced" },
    style: { transform: "", removeProperty() {}, setProperty() {} },
    classList: { contains: () => false, add() {}, remove() {} },
    get textContent() {
      return "Advanced";
    },
    set textContent(_) {
      textWrites += 1;
    },
    getAttribute: (name) => (name === "dir" ? "ltr" : null),
    setAttribute: (name) => {
      if (name === "dir") dirWrites += 1;
    },
    closest: () => ({ classList: { contains: () => false } })
  };

  updateSettingsMarqueeTargets({ querySelectorAll: () => [idleLabel] });
  assert.equal(textWrites, 0);
  assert.equal(dirWrites, 0);
});

test("nested settings scrollers do not drive the outer content frame indicators", () => {
  const toggleFn = extractFunction(
    helpers08Source.replace(
      "function toggleIndicatorState",
      "export function toggleIndicatorState"
    ),
    "toggleIndicatorState"
  );
  const frameFn = extractFunction(
    helpers08Source.replace(
      "function settingsIndicatorFrame",
      "export function settingsIndicatorFrame"
    ),
    "settingsIndicatorFrame"
  );
  const updateFn = extractFunction(helpers08Source, "updateSettingsScrollIndicators");
  const { updateSettingsScrollIndicators } = new Function(
    "getScrollMax",
    "getScrollPosition",
    `${toggleFn}\n${frameFn}\n${updateFn}\nreturn { updateSettingsScrollIndicators };`
  )(
    () => 500,
    () => 0
  );

  const frameClasses = new Set();
  const frame = {
    classList: {
      toggle(cls, force) {
        if (force) frameClasses.add(cls);
        else frameClasses.delete(cls);
      }
    }
  };
  const contentFrame = (sel) => (sel === ".settings-content-frame" ? frame : null);
  const fill = {
    classList: { contains: (cls) => cls === "settings-group-card-fill" },
    closest: contentFrame
  };
  const content = {
    classList: { contains: (cls) => cls === "settings-content" },
    closest: contentFrame
  };

  // A nested fill scroller owns no indicator: its metrics must not hide the
  // content frame chevrons.
  updateSettingsScrollIndicators(fill, { position: 50, maxScroll: 500 });
  assert.equal(frameClasses.size, 0);

  updateSettingsScrollIndicators(content, { position: 50, maxScroll: 500 });
  assert.equal(frameClasses.has("can-scroll-backward"), true);
  assert.equal(frameClasses.has("can-scroll-forward"), true);
});
