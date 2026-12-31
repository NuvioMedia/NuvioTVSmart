import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.document = {
  body: { classList: { contains: () => false } },
  addEventListener() {}
};

const { SettingsScreen } = await import("./settingsScreen.js");

// The Appearance page from top to bottom: left, top, width.
const CONTROLS = {
  "appearance:theme:WHITE": [600, 380, 190],
  "appearance:theme:OCEAN": [1020, 380, 190],
  "appearance:theme:VIOLET": [1440, 380, 190],
  "appearance:amoled": [600, 580, 1180],
  "appearance:appIcon": [600, 870, 1180],
  "appearance:font": [600, 1160, 1180]
};

function openAppearance(focusKey) {
  const nodes = Object.entries(CONTROLS).map(([key, [left, top, width]]) => {
    const classes = new Set(key === focusKey ? ["focused"] : []);
    return {
      dataset: { focusKey: key },
      classList: {
        contains: (name) => classes.has(name),
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name)
      },
      getBoundingClientRect: () => ({ left, top, width, height: 124 }),
      focus() {}
    };
  });
  return Object.assign(Object.create(SettingsScreen), {
    activeSection: "appearance",
    container: {
      querySelectorAll: (selector) =>
        selector.includes("theme-card")
          ? nodes.filter((node) => node.dataset.focusKey.startsWith("appearance:theme:"))
          : nodes,
      querySelector: (selector) =>
        nodes.find((node) =>
          selector.includes(".focused")
            ? node.classList.contains("focused")
            : selector.includes(node.dataset.focusKey)
        )
    }
  });
}

test("Up from App Font goes to the row above it", () => {
  const screen = openAppearance("appearance:font");
  screen.moveContent("up");
  assert.equal(screen.contentFocusKey, "appearance:appIcon");
});

test("Up from the row under the colors returns to the color the focus came from", () => {
  const screen = openAppearance("appearance:theme:VIOLET");
  screen.moveContent("down");
  assert.equal(screen.contentFocusKey, "appearance:amoled");
  screen.moveContent("up");
  assert.equal(screen.contentFocusKey, "appearance:theme:VIOLET");
});
