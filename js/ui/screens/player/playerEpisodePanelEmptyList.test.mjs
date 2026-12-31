import assert from "node:assert/strict";
import test from "node:test";

if (!globalThis.localStorage) {
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
}

const { PlayerScreen } = await import("./playerScreen.js");

function pressDownOnReload(episodePanelStreams) {
  const player = Object.assign(Object.create(PlayerScreen), {
    episodePanelStreams,
    episodePanelStreamFilter: "all",
    episodePanelStreamFocus: { zone: "actions", index: 1 }
  });
  player.moveEpisodeStreamFocus("down");
  return player.episodePanelStreamFocus;
}

test("Down on Reload stays there while an episode has no streams", () => {
  assert.deepEqual(pressDownOnReload([]), { zone: "actions", index: 1 });
});

test("Down on Reload goes to the filters when an episode has streams", () => {
  assert.deepEqual(pressDownOnReload([{ addonName: "Addon" }]), { zone: "filters", index: 0 });
});
