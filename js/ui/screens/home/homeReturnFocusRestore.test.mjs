import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

import { findHomeFocusIdentityMatch } from "./homeFocusPolicy.js";

// The module reaches the app through homeScreenContext, so the method is
// evaluated against stubs the way the other Home tests do it.
const restoreSource = (
  await readFile(
    new URL("./homeScreenMethods-02-restore-modern-focus-state.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?";$/m, "")
  .replace(/^import [^;]+;$/gm, "")
  .replace(/^export /gm, "");

const renderSource = await readFile(
  new URL("./homeScreenMethods-23-render.js", import.meta.url),
  "utf8"
);

function buildRestoreMethods() {
  const context = vm.createContext({
    console,
    internals: {
      MODERN_HOME_CONSTANTS: { constrainedVerticalScrollDurationMs: 150 },
      MODERN_CAMERA_PAN_EASING: () => 0,
      findHomeFocusIdentityMatch
    }
  });
  context.globalThis = context;
  vm.runInContext(`${restoreSource}\nglobalThis.api = createHomeScreenMethods02();`, context);
  return context.api;
}

function card(itemId, track) {
  return {
    dataset: { itemId },
    closest(selector) {
      return selector.includes(".home-track") ? track : null;
    }
  };
}

test("a Continue Watching return state keeps its card inside the rendered window", () => {
  // render() feeds the saved card index into the CW render limit; dropping the
  // "continue" kind there re-renders only the first batch, so the card the user
  // left on is not in the DOM when the return focus lands.
  assert.match(renderSource, /retainedFocusState\.focusKind === "continue"/);
  assert.match(renderSource, /String\(focusState\?\.rowKey \|\| ""\) === "continue_watching"/);
  assert.match(renderSource, /continueWatchingFocusIndex \+ 1/);
});

test("restoring a Continue Watching card keeps every saved row offset instead of re-aligning the track", () => {
  const api = buildRestoreMethods();
  const continueTrack = { dataset: { trackRowKey: "continue_watching" }, scrollLeft: 0 };
  const catalogTrack = { dataset: { trackRowKey: "addon_movie_catalog" }, scrollLeft: 0 };
  const continueCards = Array.from({ length: 20 }, (_, index) =>
    card(`cw_${index}`, continueTrack)
  );
  const catalogCards = Array.from({ length: 20 }, (_, index) => card(`tt_${index}`, catalogTrack));
  let focused = null;

  const screen = Object.assign(Object.create(api), {
    homeHoldFocusLocked: false,
    layoutMode: "modern",
    isRestoringFocusFromBack: true,
    getHomeViewport: () => ({ scrollHeight: 1200, clientHeight: 720, scrollTop: 0 }),
    getNavigationTrackNodes: () => [continueTrack, catalogTrack],
    getNavigationRowNodes: (rowKey) =>
      rowKey === "continue_watching"
        ? continueCards
        : rowKey === "addon_movie_catalog"
          ? catalogCards
          : [],
    setFocusedNode(node) {
      focused = node;
    },
    syncFocusedCollectionCardState() {},
    rememberMainRowFocus() {},
    scheduleModernHeroUpdate() {},
    scheduleFocusedPosterFlow() {},
    ensureMainVerticalVisibility() {},
    getModernTrackAlignedScrollTarget() {
      throw new Error("a return restore must replay the saved offsets, not align the track");
    }
  });

  const restored = screen.restoreModernFocusState({
    layoutMode: "modern",
    focusKind: "continue",
    rowKey: "continue_watching",
    itemIndex: 15,
    itemIdentity: { itemId: "cw_15", itemType: "" },
    mainScrollTop: 240,
    trackStates: { continue_watching: 1500, addon_movie_catalog: 300 }
  });

  assert.equal(restored, true);
  assert.equal(focused, continueCards[15], "the card the user left on gets the focus");
  assert.equal(continueTrack.scrollLeft, 1500, "the focused row keeps the saved offset");
  assert.equal(catalogTrack.scrollLeft, 300, "rows scrolled sideways are restored too");
});
