import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const store = new Map();
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key)
};
const { SearchHistoryStore } = await import("../../../data/local/searchHistoryStore.js");

globalThis.HTMLElement = class {};
const methods = {};
for (const [number, name] of [
  ["03", "render-recent-searches"],
  ["04", "open-sidebar"],
  ["05", "ensure-header-visible"],
  ["06", "activate-action-node"]
]) {
  const source = (
    await readFile(new URL(`./searchScreenMethods-${number}-${name}.js`, import.meta.url), "utf8")
  )
    .replace(/^import .*;$/gm, "")
    .replace(/^export /gm, "");
  const create = new Function(
    "internals",
    `${source}\nreturn createSearchScreenMethods${number}();`
  );
  Object.assign(
    methods,
    create({
      SearchHistoryStore,
      Platform: { isBackEvent: () => false, isTizen: () => false },
      ScreenUtils: { handleDpadNavigation: () => false },
      allowDpadRepeat: () => true,
      resetDpadRepeat() {},
      isRootSidebarNode: () => false,
      setLegacySidebarExpanded() {},
      focusWithoutAutoScroll() {},
      escapeSelectorValue: (value) => value
    })
  );
}

function node(dataset, extra = {}) {
  const classes = new Set();
  return {
    dataset,
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name)
    },
    closest: () => null,
    focused: () => classes.has("focused"),
    ...extra
  };
}

function screen(queries) {
  SearchHistoryStore.clear();
  [...queries].reverse().forEach((query) => SearchHistoryStore.save(query));
  const input = node({ action: "searchInput" }, { id: "searchInput", blur() {} });
  const clear = node({ action: "clearSearchHistory" });
  let rows = [];
  const all = () => [input, clear, ...rows.flat()];
  const s = {
    ...methods,
    mode: "idle",
    query: "",
    focusZone: "content",
    recentSearches: SearchHistoryStore.list(),
    isSearchInputEditingActive: () => false,
    container: {
      querySelector(selector) {
        if (selector === ".focusable.focused")
          return all().find((entry) => entry.focused()) || null;
        if (selector.startsWith("#searchInput")) return input;
        if (selector.startsWith(".search-recent-clear")) return rows.length ? clear : null;
        return null;
      },
      querySelectorAll(selector) {
        if (selector === ".search-recent-item") {
          return rows.map((row) => ({ querySelectorAll: () => row }));
        }
        const key = /data-row-key="(.*)"/.exec(selector)?.[1];
        return key ? rows.flat().filter((entry) => entry.dataset.rowKey === key) : [];
      }
    },
    requestRender() {
      rows = this.recentSearches.map((query) =>
        ["runRecentSearch", "removeRecentSearch"].map((action) =>
          node({ action, query, rowKey: `recent:${query}` })
        )
      );
      this.buildNavigationModel();
      this.restoreContentFocus(false);
    }
  };
  s.requestRender();
  const at = () => {
    const { action, query } = s.container.querySelector(".focusable.focused").dataset;
    return query ? `${action === "runRecentSearch" ? "run" : "remove"} ${query}` : action;
  };
  const press = async (keyCode, repeat = false) => {
    const pressed = s.container.querySelector(".focusable.focused");
    await s.onKeyDown({ keyCode, repeat, preventDefault() {} });
    // The browser follows OK with a click on the button that had the focus.
    if (keyCode === OK && !repeat) s.activateActionNode(pressed);
    return at();
  };
  return { s, press, at };
}

const [LEFT, UP, RIGHT, DOWN, OK] = [37, 38, 39, 40, 13];

test("removing a recent search moves to the next one, then the previous, then the field", async () => {
  const { press, at } = screen(["alpha", "beta", "gamma"]);
  assert.equal(at(), "searchInput");
  await press(DOWN);
  await press(DOWN);
  assert.equal(await press(RIGHT), "remove beta");
  assert.equal(await press(OK), "remove gamma");
  assert.equal(await press(OK, true), "remove gamma", "holding OK removes one search only");
  assert.equal(await press(OK), "remove alpha");
  assert.equal(await press(OK), "searchInput");
  assert.deepEqual(SearchHistoryStore.list(), []);
});

test("the remote keeps the column of the history and reaches its button from the field", async () => {
  const { press } = screen(["alpha", "beta"]);
  assert.equal(await press(RIGHT), "clearSearchHistory");
  assert.equal(await press(DOWN), "run alpha");
  assert.equal(await press(RIGHT), "remove alpha");
  assert.equal(await press(DOWN), "remove beta");
  assert.equal(await press(LEFT), "run beta");
  assert.equal(await press(UP), "run alpha");
  assert.equal(await press(RIGHT), "remove alpha");
  assert.equal(await press(UP), "clearSearchHistory");
  assert.equal(await press(OK), "searchInput", "clearing everything returns to the field");
});
