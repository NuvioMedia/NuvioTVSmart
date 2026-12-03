import assert from "node:assert/strict";
import test from "node:test";
import { OVERLAY_LAYOUT_SETTLE_MS, syncHtmlSubtitleClearance } from "./subtitleOverlayClearance.js";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { createPlayerScreenMethods29 } =
  await import("./playerScreenMethods-29-sync-post-play-player-surface.js");

function makeHiddenNode() {
  const classes = new Set(["hidden"]);
  return {
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name)
    },
    getClientRects: () => [1],
    getBoundingClientRect: () => ({ top: 400, height: 40 })
  };
}

test("syncHtmlSubtitleClearance skips layout reads when overlays are hidden and caches ASS no-overlay state", () => {
  const props = new Map();
  let rootRectCalls = 0;
  let styleWrites = 0;
  const placements = [];
  const previousGetComputedStyle = globalThis.getComputedStyle;
  const previousInnerHeight = globalThis.innerHeight;
  globalThis.getComputedStyle = () => ({ display: "block", visibility: "visible" });
  globalThis.innerHeight = 1080;

  try {
    const controlsBottom = makeHiddenNode();
    const skipIntro = makeHiddenNode();
    const nextEpisodeCard = makeHiddenNode();
    const seekOverlay = makeHiddenNode();

    const screenNoAss = {
      controlsVisible: false,
      controlsHideUntil: 0,
      seekOverlayVisible: false,
      subtitleDialogVisible: false,
      uiRefs: {
        root: {
          style: {
            getPropertyValue: (k) => props.get(k) || "",
            setProperty: (k, v) => {
              styleWrites += 1;
              props.set(k, v);
            }
          },
          getBoundingClientRect: () => {
            rootRectCalls += 1;
            return { bottom: 1080, height: 1080 };
          }
        },
        controlsBottom,
        controlsOverlay: makeHiddenNode(),
        skipIntro,
        nextEpisodeCard,
        seekOverlay
      }
    };

    syncHtmlSubtitleClearance(screenNoAss);
    syncHtmlSubtitleClearance(screenNoAss);
    syncHtmlSubtitleClearance(screenNoAss);
    assert.equal(rootRectCalls, 0, "hidden overlays without ASS must avoid getBoundingClientRect");
    assert.equal(props.get("--player-subtitle-clearance"), "0px");
    assert.equal(styleWrites, 1, "--player-subtitle-clearance must not be rewritten once 0px");

    screenNoAss.subtitleStyleSettings = { verticalOffset: 5 };
    screenNoAss.assSubtitleRenderer = {
      setPlacement: (payload) => placements.push(payload)
    };
    syncHtmlSubtitleClearance(screenNoAss);
    syncHtmlSubtitleClearance(screenNoAss);
    syncHtmlSubtitleClearance(screenNoAss);
    assert.equal(rootRectCalls, 1);
    assert.equal(placements.length, 1);
    assert.equal(placements[0].overlayTop, null);

    screenNoAss.subtitleStyleSettings.verticalOffset = 10;
    syncHtmlSubtitleClearance(screenNoAss);
    syncHtmlSubtitleClearance(screenNoAss);
    assert.equal(rootRectCalls, 2);
    assert.equal(placements.length, 2);

    screenNoAss.controlsVisible = true;
    controlsBottom.classList.remove("hidden");
    syncHtmlSubtitleClearance(screenNoAss);
    assert.equal(rootRectCalls, 3);
    assert.notEqual(placements[2].overlayTop, null);

    screenNoAss.controlsVisible = false;
    controlsBottom.classList.add("hidden");
    syncHtmlSubtitleClearance(screenNoAss);
    syncHtmlSubtitleClearance(screenNoAss);
    assert.equal(rootRectCalls, 4);
    assert.equal(placements.length, 4);
    assert.equal(placements[3].overlayTop, null);
  } finally {
    globalThis.getComputedStyle = previousGetComputedStyle;
    if (previousInnerHeight === undefined) {
      delete globalThis.innerHeight;
    } else {
      globalThis.innerHeight = previousInnerHeight;
    }
  }
});

test("syncHtmlSubtitleClearance reuses one measurement for repeated identical ticks", () => {
  const props = new Map();
  let rootRectCalls = 0;
  let computedStyleCalls = 0;
  const previousGetComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => {
    computedStyleCalls += 1;
    return { display: "block", visibility: "visible" };
  };
  const classes = () => ({ contains: () => false, add() {}, remove() {} });
  const node = () => ({
    classList: classes(),
    getClientRects: () => [1],
    getBoundingClientRect: () => ({ top: 400, height: 40 })
  });

  try {
    const screen = {
      controlsVisible: true,
      seekOverlayVisible: false,
      subtitleDialogVisible: false,
      renderedControlSignature: "a",
      subtitleStyleSettings: { verticalOffset: 5 },
      uiRefs: {
        root: {
          style: {
            getPropertyValue: (key) => props.get(key) || "",
            setProperty: (key, value) => props.set(key, value)
          },
          getBoundingClientRect: () => {
            rootRectCalls += 1;
            return { bottom: 1080, height: 1080 };
          }
        },
        controlsBottom: node(),
        controlsOverlay: { classList: classes() },
        skipIntro: node(),
        nextEpisodeCard: node(),
        seekOverlay: node()
      }
    };

    syncHtmlSubtitleClearance(screen);
    syncHtmlSubtitleClearance(screen);
    syncHtmlSubtitleClearance(screen);
    assert.equal(rootRectCalls, 1, "identical ticks must not re-read layout");
    assert.equal(computedStyleCalls, 3, "only the measured pass reads computed styles");

    screen.renderedControlSignature = "b";
    syncHtmlSubtitleClearance(screen);
    syncHtmlSubtitleClearance(screen);
    assert.equal(rootRectCalls, 2, "controls layout changes trigger one new measurement");
  } finally {
    globalThis.getComputedStyle = previousGetComputedStyle;
  }
});

test("syncHtmlSubtitleClearance refreshes once the overlay transition settles", () => {
  const props = new Map();
  let rootRectCalls = 0;
  let controlsTop = 700;
  const previousGetComputedStyle = globalThis.getComputedStyle;
  const previousNow = Date.now;
  let now = 1_000_000;
  globalThis.getComputedStyle = () => ({ display: "block", visibility: "visible" });
  Date.now = () => now;
  const classes = () => ({ contains: () => false, add() {}, remove() {} });
  const node = (getTop) => ({
    classList: classes(),
    getClientRects: () => [1],
    getBoundingClientRect: () => ({ top: getTop(), height: 40 })
  });

  try {
    const screen = {
      controlsVisible: true,
      seekOverlayVisible: false,
      subtitleDialogVisible: false,
      renderedControlSignature: "a",
      subtitleStyleSettings: { verticalOffset: 0 },
      uiRefs: {
        root: {
          style: {
            getPropertyValue: (key) => props.get(key) || "",
            setProperty: (key, value) => props.set(key, value)
          },
          getBoundingClientRect: () => {
            rootRectCalls += 1;
            return { bottom: 1080, height: 1080 };
          }
        },
        controlsBottom: node(() => controlsTop),
        controlsOverlay: { classList: classes() },
        skipIntro: node(() => 900),
        nextEpisodeCard: node(() => 900),
        seekOverlay: node(() => 900)
      }
    };

    syncHtmlSubtitleClearance(screen);
    const beforeTransition = props.get("--player-subtitle-clearance");
    assert.equal(rootRectCalls, 1);

    controlsTop = 600;
    syncHtmlSubtitleClearance(screen);
    assert.equal(rootRectCalls, 1, "calls during the transition reuse the first measurement");
    assert.equal(props.get("--player-subtitle-clearance"), beforeTransition);

    now += OVERLAY_LAYOUT_SETTLE_MS;
    syncHtmlSubtitleClearance(screen);
    assert.equal(rootRectCalls, 2, "the settled layout is measured once");
    assert.notEqual(props.get("--player-subtitle-clearance"), beforeTransition);

    syncHtmlSubtitleClearance(screen);
    assert.equal(rootRectCalls, 2, "the settled value is reused");
  } finally {
    globalThis.getComputedStyle = previousGetComputedStyle;
    Date.now = previousNow;
  }
});

test("a replacement ASS renderer receives placement with identical overlay state", () => {
  const props = new Map();
  const previousGetComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ display: "block", visibility: "visible" });
  const placementsA = [];
  const placementsB = [];
  const screen = {
    controlsVisible: false,
    seekOverlayVisible: false,
    subtitleDialogVisible: false,
    subtitleStyleSettings: { verticalOffset: 5 },
    assSubtitleRenderer: { setPlacement: (payload) => placementsA.push(payload) },
    uiRefs: {
      root: {
        style: {
          getPropertyValue: (key) => props.get(key) || "",
          setProperty: (key, value) => props.set(key, value)
        },
        getBoundingClientRect: () => ({ bottom: 1080, height: 1080 })
      },
      controlsBottom: makeHiddenNode(),
      controlsOverlay: makeHiddenNode(),
      skipIntro: makeHiddenNode(),
      nextEpisodeCard: makeHiddenNode(),
      seekOverlay: makeHiddenNode()
    }
  };

  try {
    syncHtmlSubtitleClearance(screen);
    syncHtmlSubtitleClearance(screen);
    assert.equal(placementsA.length, 1);

    screen.assSubtitleRenderer = { setPlacement: (payload) => placementsB.push(payload) };
    syncHtmlSubtitleClearance(screen);
    assert.equal(placementsB.length, 1, "the new renderer must receive the current placement");
    syncHtmlSubtitleClearance(screen);
    assert.equal(placementsB.length, 1);
  } finally {
    globalThis.getComputedStyle = previousGetComputedStyle;
  }
});

test("syncHtmlSubtitleClearance preserves subtitleDialogVisible parity from oct16 UI parity suite", () => {
  const properties = new Map();
  let placement = null;
  const previousGetComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ display: "block", visibility: "visible" });
  const classes = () => ({ contains: () => false, add() {}, remove() {} });
  const node = (top) => ({
    classList: classes(),
    getClientRects: () => [1],
    getBoundingClientRect: () => ({ top, height: 40 })
  });

  try {
    const player = {
      controlsVisible: true,
      seekOverlayVisible: true,
      subtitleDialogVisible: false,
      subtitleStyleSettings: { verticalOffset: 15 },
      assSubtitleRenderer: {
        setPlacement: (p) => {
          placement = p;
        }
      },
      uiRefs: {
        root: {
          style: {
            getPropertyValue: (k) => properties.get(k),
            setProperty: (k, v) => properties.set(k, v)
          },
          getBoundingClientRect: () => ({ bottom: 540, height: 540 })
        },
        controlsBottom: node(350),
        controlsOverlay: { classList: classes() },
        skipIntro: node(290),
        nextEpisodeCard: node(250),
        seekOverlay: node(280)
      }
    };

    syncHtmlSubtitleClearance(player);
    const lift = properties.get("--player-subtitle-clearance");
    const offset = placement.userOffsetPx;
    assert.notEqual(lift, "0px");

    player.subtitleDialogVisible = true;
    syncHtmlSubtitleClearance(player);
    assert.equal(properties.get("--player-subtitle-clearance"), "0px");
    assert.equal(placement.overlayTop, null);
    assert.equal(placement.userOffsetPx, offset);

    player.subtitleDialogVisible = false;
    syncHtmlSubtitleClearance(player);
    assert.equal(properties.get("--player-subtitle-clearance"), lift);
  } finally {
    globalThis.getComputedStyle = previousGetComputedStyle;
  }
});

test("player action overlay measurement is reused until controls layout changes", () => {
  let rectCalls = 0;
  const properties = new Map();
  const previousNow = Date.now;
  let now = 2_000_000;
  Date.now = () => now;
  const screen = {
    ...createPlayerScreenMethods29(),
    controlsVisible: true,
    renderedControlSignature: "a",
    params: { playerTitle: "A title" },
    postPlayVisibleForLayout: false,
    isExternalFrameMode: () => false,
    uiRefs: {
      root: {
        style: {
          removeProperty: (key) => properties.delete(key),
          setProperty: (key, value) => properties.set(key, value)
        },
        getBoundingClientRect: () => {
          rectCalls += 1;
          return { bottom: 1080, height: 1080, top: 0 };
        }
      },
      controlsBottom: {
        getBoundingClientRect: () => {
          rectCalls += 1;
          return { top: 900, height: 100 };
        }
      }
    }
  };

  try {
    screen.syncPlayerActionOverlayOffset();
    screen.syncPlayerActionOverlayOffset();
    screen.syncPlayerActionOverlayOffset();
    assert.equal(rectCalls, 2, "identical ticks must not re-measure the controls bar");
    assert.equal(properties.get("--player-action-controls-open-bottom"), "213px");

    screen.renderedControlSignature = "b";
    screen.syncPlayerActionOverlayOffset();
    screen.syncPlayerActionOverlayOffset();
    assert.equal(rectCalls, 4, "a new control set triggers one new measurement");

    now += OVERLAY_LAYOUT_SETTLE_MS;
    screen.syncPlayerActionOverlayOffset();
    assert.equal(rectCalls, 6, "the settled controls bar is measured once");
    screen.syncPlayerActionOverlayOffset();
    assert.equal(rectCalls, 6, "the settled value is reused");

    screen.controlsVisible = false;
    screen.syncPlayerActionOverlayOffset();
    assert.equal(rectCalls, 6, "hiding the controls must not measure");
    assert.equal(properties.has("--player-action-controls-open-bottom"), false);
  } finally {
    Date.now = previousNow;
  }
});
