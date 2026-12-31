import assert from "node:assert/strict";
import test from "node:test";

if (!globalThis.localStorage) {
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
}

const { PlayerScreen } = await import("./playerScreen.js");

test("Back closes the auto sync panel first and the subtitle dialog under it second", () => {
  const player = Object.assign(Object.create(PlayerScreen), {
    controlsVisible: true,
    subtitleDialogVisible: true,
    subtitleSyncPanelVisible: true,
    renderSubtitleDialog() {},
    closeSubtitleDialog() {
      this.subtitleDialogVisible = false;
      this.closeSubtitleSyncPanel();
    }
  });
  assert.equal(player.consumeBackRequest(), true);
  assert.equal(player.subtitleSyncPanelVisible, false);
  assert.equal(player.subtitleDialogVisible, true);

  assert.equal(player.consumeBackRequest(), true);
  assert.equal(player.subtitleDialogVisible, false);
});
