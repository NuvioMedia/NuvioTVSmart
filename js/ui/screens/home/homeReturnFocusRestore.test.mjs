import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { createHomeScreenMethods01 } from "./homeScreenMethods-01-get-route-state-key.js";
import { createHomeScreenMethods02 } from "./homeScreenMethods-02-restore-modern-focus-state.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("restoreModernFocusState aligns horizontal track scrollLeft to the restored card", () => {
  const methods02 = createHomeScreenMethods02();
  const track = {
    dataset: { trackRowKey: "continue_watching" },
    scrollLeft: 0
  };
  const card = {
    dataset: { itemId: "tt9999999" },
    closest(selector) {
      return selector.includes(".home-track") ? track : null;
    }
  };
  const ctx = {
    ...methods02,
    homeHoldFocusLocked: false,
    layoutMode: "modern",
    isRestoringFocusFromBack: true,
    getHomeViewport() {
      return { scrollHeight: 1200, clientHeight: 720, scrollTop: 0 };
    },
    getNavigationTrackNodes() {
      return [track];
    },
    getNavigationRowNodes(rowKey) {
      return rowKey === "continue_watching" ? [card] : [];
    },
    setFocusedNode() {},
    syncFocusedCollectionCardState() {},
    rememberMainRowFocus() {},
    ensureMainVerticalVisibility() {},
    scheduleModernHeroUpdate() {},
    scheduleFocusedPosterFlow() {},
    getModernTrackAlignedScrollTarget(t, node) {
      assert.equal(t, track);
      assert.equal(node, card);
      return 640;
    }
  };

  const ok = ctx.restoreModernFocusState({
    layoutMode: "modern",
    focusKind: "continue",
    rowKey: "continue_watching",
    itemIndex: 0,
    mainScrollTop: 120,
    trackStates: { continue_watching: 0 }
  });

  assert.equal(ok, true);
  assert.equal(track.scrollLeft, 640);
});

test("applyReturnFocusStateNow aligns horizontal track scrollLeft and scheduleReturnFocusRestore honors explicitFocusState", () => {
  const methods01 = createHomeScreenMethods01();
  const track = {
    dataset: { trackRowKey: "row_1" },
    scrollLeft: 0
  };
  const card = {
    dataset: { itemId: "tt1234567" },
    closest(selector) {
      return selector.includes(".home-track") ? track : null;
    }
  };

  let rafQueued = 0;
  const origRaf = globalThis.requestAnimationFrame;
  const origSetTimeout = globalThis.setTimeout;
  globalThis.requestAnimationFrame = () => {
    rafQueued += 1;
    return rafQueued;
  };
  globalThis.setTimeout = () => 1;

  try {
    const ctx = {
      ...methods01,
      layoutMode: "modern",
      container: {},
      pendingBackFocusState: null,
      isRestoringFocusFromBack: false,
      hasUserInteractedSinceHomePaint: false,
      homeReturnFocusRestoreToken: 0,
      getHomeViewport() {
        return { scrollHeight: 1200, clientHeight: 720, scrollTop: 0 };
      },
      prepareHomeRowsForRestore() {},
      getNavigationTrackNodes() {
        return [track];
      },
      getNavigationRowNodes(rowKey) {
        return rowKey === "row_1" ? [card] : [];
      },
      setFocusedNode() {},
      rememberMainRowFocus() {},
      syncFocusedCollectionCardState() {},
      scheduleModernHeroUpdate() {},
      scheduleFocusedPosterFlow() {},
      getModernTrackAlignedScrollTarget() {
        return 480;
      }
    };

    const focusState = {
      layoutMode: "modern",
      focusKind: "item",
      rowKey: "row_1",
      itemIndex: 0,
      mainScrollTop: 200,
      trackStates: { row_1: 0 }
    };

    const ok = ctx.applyReturnFocusStateNow(focusState);
    assert.equal(ok, true);
    assert.equal(track.scrollLeft, 480);

    // Explicit state must still be accepted even when pendingBackFocusState was already cleared
    ctx.scheduleReturnFocusRestore(focusState);
    assert.equal(ctx.homeReturnFocusRestoreToken, 1);
    assert.equal(rafQueued, 1);
  } finally {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.setTimeout = origSetTimeout;
  }
});

test("homeScreenMethods-23 preserves continue focusKind for CW render limit without expanding CW cards as posters", () => {
  const src = readFileSync(join(__dirname, "homeScreenMethods-23-render.js"), "utf8");
  assert.match(
    src,
    /retainedFocusState\.focusKind === "item" \|\| retainedFocusState\.focusKind === "continue"/
  );
  assert.match(src, /focusState\?\.focusKind === "item"/);
  assert.match(src, /scheduleReturnFocusRestore\(postLayoutReturnFocusState\)/);
});
