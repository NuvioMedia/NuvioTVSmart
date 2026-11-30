import test from "node:test";
import assert from "node:assert/strict";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { createPlayerScreenMethods69 } =
  await import("../js/ui/screens/player/playerScreenMethods-69-sync-pointer-focus.js");

const methods = createPlayerScreenMethods69();
const video = { id: "videoPlayer" };

function buildScreen(overrides = {}) {
  const calls = { togglePause: 0, setControlsVisible: 0 };
  const screen = {
    ...methods,
    container: { querySelector: (selector) => (selector === "#videoPlayer" ? video : null) },
    controlsVisible: false,
    isExternalFrameMode: () => false,
    isDialogOpen: () => false,
    isStartupErrorVisible: () => false,
    isPostPlayVisible: () => false,
    togglePause: () => {
      calls.togglePause += 1;
    },
    setControlsVisible: () => {
      calls.setControlsVisible += 1;
    },
    ...overrides
  };
  return { screen, calls };
}

// Android TV maps Select on the video surface to Play/Pause even while the
// controls are hidden, and the play/pause handler shows them. The Magic Remote
// click on the picture has to do the same on both control states (#1941).
test("picture click toggles pause while the controls are hidden", () => {
  const { screen, calls } = buildScreen();
  assert.equal(screen.onPointerSurfaceActivate(video), true);
  assert.equal(calls.togglePause, 1);
  assert.equal(calls.setControlsVisible, 0);
});

test("picture click toggles pause while the controls are visible", () => {
  const { screen, calls } = buildScreen({ controlsVisible: true });
  assert.equal(screen.onPointerSurfaceActivate(video), true);
  assert.equal(calls.togglePause, 1);
});

test("click on a child of the video surface toggles pause", () => {
  const { screen, calls } = buildScreen();
  assert.equal(screen.onPointerSurfaceActivate({ closest: () => video }), true);
  assert.equal(calls.togglePause, 1);
});

test("clicks outside the video surface are left to the other handlers", () => {
  const { screen, calls } = buildScreen();
  assert.equal(screen.onPointerSurfaceActivate({ closest: () => null }), false);
  assert.equal(screen.onPointerSurfaceActivate(null), false);
  assert.equal(calls.togglePause, 0);
});

for (const [name, guard] of [
  ["a dialog is open", "isDialogOpen"],
  ["the startup error is visible", "isStartupErrorVisible"],
  ["post-play is visible", "isPostPlayVisible"],
  ["the player runs in an external frame", "isExternalFrameMode"]
]) {
  test(`picture click does nothing when ${name}`, () => {
    const { screen, calls } = buildScreen({ [guard]: () => true });
    assert.equal(screen.onPointerSurfaceActivate(video), false);
    assert.equal(calls.togglePause, 0);
  });
}
