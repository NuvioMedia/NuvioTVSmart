import assert from "node:assert/strict";
import { test } from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(String(key)) ?? null,
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key))
};

const { Platform } = await import("../../../platform/index.js");
const { LayoutPreferences } = await import("../../../data/local/layoutPreferences.js");
const { renderCustomPosterSettings } = await import("./settingsCustomPosterSection.js");

/** Presses Clear and returns the key that gets the focus and the rows that are left. */
function clear({ tv }) {
  Platform.isTv = () => tv;
  LayoutPreferences.set({ customPosterUrlPattern: "https://posters.example/{imdb_id}.jpg" });
  const rows = [];
  const row = ({ focusKey }) => {
    rows.push(focusKey);
    return "";
  };
  const screen = {
    isMounted: true,
    activeSection: "layout",
    actionMap: new Map(),
    contentFocusKey: "layout:customPosterClear",
    renderActionRow: row,
    renderToggleRow: row
  };
  renderCustomPosterSettings.call(screen);
  assert.ok(rows.includes("layout:customPosterClear"));
  screen.actionMap.get("layout:customPosterClear")();
  rows.length = 0;
  renderCustomPosterSettings.call(screen);
  return { focusKey: screen.contentFocusKey, rows };
}

test("Clear moves the focus to the phone row, which stays when the pattern is gone", () => {
  assert.deepEqual(clear({ tv: true }), {
    focusKey: "layout:customPosterPhone",
    rows: ["layout:customPosterPhone"]
  });
});

test("Clear moves the focus to the header of the group where there is no phone row", () => {
  assert.deepEqual(clear({ tv: false }), { focusKey: "layout:toggle:customPosters", rows: [] });
});
