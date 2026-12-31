import assert from "node:assert/strict";
import test from "node:test";

if (!globalThis.localStorage) {
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
}

const { PlayerScreen } = await import("./playerScreen.js");

const UP = 38;
const DOWN = 40;
const OK = 13;

test("Up on the first chapter reaches Close, Down comes back and OK closes the panel", () => {
  const panel = { classList: { add() {}, toggle() {} }, querySelector: () => null, innerHTML: "" };
  const player = Object.assign(Object.create(PlayerScreen), {
    uiRefs: { root: { querySelector: () => panel } },
    playerChapters: [{ startMs: 0 }, { startMs: 60000 }],
    chaptersPanelVisible: true,
    chaptersFocusIndex: 1,
    getPlaybackCurrentSeconds: () => 0,
    getPlaybackDurationSeconds: () => 120,
    updateModalBackdrop() {},
    renderControlButtons() {},
    resetControlsAutoHide() {}
  });
  const press = (keyCode) => player.handleChaptersPanelKey({ keyCode });
  const focused = () =>
    [...panel.innerHTML.matchAll(/ focused[^>]*?data-chapters-(\w+)="(\w+)"/g)].map(
      ([, kind, value]) => `${kind} ${value}`
    );
  press(UP);
  assert.deepEqual(focused(), ["index 0"]);
  press(UP);
  assert.deepEqual(focused(), ["action close"]);
  press(DOWN);
  assert.deepEqual(focused(), ["index 0"]);
  press(UP);
  press(OK);
  assert.equal(player.chaptersPanelVisible, false);
});
