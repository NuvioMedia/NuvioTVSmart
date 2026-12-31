import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  location: { href: "" },
  matchMedia: () => ({ matches: false, addEventListener() {} })
};
globalThis.document = {
  body: { classList: { contains: () => false, add() {}, remove() {} } },
  documentElement: { style: {}, classList: { contains: () => false, add() {}, remove() {} } },
  getElementById: () => null,
  addEventListener() {},
  removeEventListener() {}
};

const { Router } = await import("../../navigation/routerState.js");
const { SettingsScreen } = await import("./settingsScreen.js");
Router.getCurrent = () => "settings";

const OK = 13;
const LEFT = 37;
const DOWN = 40;

/** Settings with one row in the content, whose action runs until `finish` is called. */
function openSettings({ onAction = () => {} } = {}) {
  let finish;
  const row = {
    dataset: { zone: "content", focusKey: "test:slow", role: "action" },
    classList: { contains: () => false }
  };
  const screen = Object.assign(Object.create(SettingsScreen), {
    container: { querySelector: () => row, querySelectorAll: () => [] },
    layoutPrefs: {},
    model: { theme: {} },
    visibleSections: [{ id: "layout" }, { id: "playback" }],
    activeSection: "layout",
    navIndex: 0,
    focusZone: "content",
    contentFocusKey: "test:slow",
    optionDialog: null,
    textDialog: null,
    mdbReorderSession: null,
    moveContent: () => false,
    activateNavSelection: async () => {},
    applyFocus() {},
    rememberAppearanceThemeFocusKey() {},
    render: async () => {},
    actionMap: new Map([
      [
        "test:slow",
        () => {
          onAction(screen);
          return new Promise((resolve) => (finish = resolve));
        }
      ]
    ])
  });
  return { screen, finish: () => finish() };
}

function press(screen, keyCode) {
  screen.lastDpadAt = 0;
  return screen.onKeyDown({
    keyCode,
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {}
  });
}

// What applyFocus does while the content has nothing to focus.
const emptyContent = (screen) => (screen.focusZone = "nav");

test("a slow action leaves the focus in the rail when the user went there meanwhile", async () => {
  const { screen, finish } = openSettings();
  const pressed = press(screen, OK);
  await press(screen, LEFT);
  finish();
  await pressed;
  assert.equal(screen.focusZone, "nav");
});

test("a slow action leaves the focus in the sidebar when the user opened it meanwhile", async () => {
  const { screen, finish } = openSettings();
  const pressed = press(screen, OK);
  await screen.openSidebar();
  finish();
  await pressed;
  assert.equal(screen.focusZone, "sidebar");
});

test("a slow action that empties the content returns the focus to its row", async () => {
  const { screen, finish } = openSettings({ onAction: emptyContent });
  const pressed = press(screen, OK);
  finish();
  await pressed;
  assert.equal(screen.focusZone, "content");
});

test("a slow action that empties the content does not pull the user back from another section", async () => {
  const { screen, finish } = openSettings({ onAction: emptyContent });
  const pressed = press(screen, OK);
  await press(screen, DOWN);
  finish();
  await pressed;
  assert.equal(screen.focusZone, "nav");
});
