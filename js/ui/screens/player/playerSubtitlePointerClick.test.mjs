import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { createPlayerScreenMethods59 } =
  await import("./playerScreenMethods-59-handle-subtitle-dialog-key.js");
const { createPlayerScreenMethods70 } =
  await import("./playerScreenMethods-70-on-pointer-activate.js");
const { createPlayerScreenMethods72 } = await import("./playerScreenMethods-72-on-key-up.js");

test("a click on the selected addon subtitle is a short press, not a long press", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const option = {
    id: "addon-1",
    selected: true,
    sourceType: "addon",
    entry: { track: { url: "u" } }
  };
  const picked = [];
  let longPresses = 0;
  const row = { closest: (selector) => (selector === "[data-subtitle-rail]" ? row : null) };
  const screen = {
    ...createPlayerScreenMethods59(),
    ...createPlayerScreenMethods70(),
    ...createPlayerScreenMethods72(),
    subtitleDialogVisible: true,
    subtitleFocusedRail: "options",
    subtitleOptionRailIndex: 0,
    subtitleStyleRailIndex: 0,
    subtitleOptionHoldPending: null,
    isExternalFrameMode: () => false,
    isPostPlayVisible: () => false,
    isStartupErrorVisible: () => false,
    syncPointerFocus() {},
    getSubtitleLanguageRailItems: () => [],
    getSelectedSubtitleLanguageKey: () => "en",
    getSubtitleDisplayLanguageKey: () => "en",
    getSubtitleOptionsForLanguage: () => [option],
    getSubtitleStyleControls: () => [],
    getAutomaticSubtitleSyncSettings: () => ({ enabled: true }),
    selectSubtitleOption: (entry) => picked.push(entry.id),
    triggerSubtitleOptionLongPress: () => (longPresses += 1)
  };

  assert.equal(await screen.onPointerActivate(row, {}), true);
  context.mock.timers.tick(1000);

  assert.deepEqual(picked, ["addon-1"]);
  assert.equal(screen.subtitleOptionHoldPending, null);
  assert.equal(longPresses, 0);
});
