import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import {
  createHomeRowWindow,
  getHomeTrackScrollLeft,
  SEARCH_ROW_WINDOW_SELECTOR
} from "../home/homeRowWindow.js";

const observers = [];
class IntersectionObserver {
  constructor(callback) {
    this.callback = callback;
    observers.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    this.disconnected = true;
  }
}

const internals = {
  isHomeRowWindowSupported: () => true,
  createHomeRowWindow: (options) =>
    createHomeRowWindow({ ...options, scope: { IntersectionObserver } }),
  getHomeTrackScrollLeft,
  SEARCH_ROW_WINDOW_SELECTOR,
  ScreenUtils: { hide() {} },
  resetDpadRepeat() {},
  isRootSidebarNode: () => false,
  setLegacySidebarExpanded() {},
  focusWithoutAutoScroll: (node) => node.onFocus()
};

async function load(file, factory) {
  const source = await readFile(new URL(file, import.meta.url), "utf8");
  return vm.runInNewContext(
    `${source.replace(/^import .*;$/gm, "").replace("export function", "function")}\n${factory}()`,
    { internals }
  );
}

const methods = {
  ...(await load("searchScreenMethods-01-get-route-state-key.js", "createSearchScreenMethods01")),
  ...(await load(
    "searchScreenMethods-03-render-recent-searches.js",
    "createSearchScreenMethods03"
  )),
  ...(await load("searchScreenMethods-04-open-sidebar.js", "createSearchScreenMethods04")),
  ...(await load("searchScreenMethods-06-activate-action-node.js", "createSearchScreenMethods06"))
};

function resultRow(rowKey) {
  const classes = new Set();
  const row = { isConnected: true, dataset: { rowKey }, style: {} };
  row.classList = {
    add: (name) => classes.add(name),
    remove: (name) => classes.delete(name),
    contains: (name) => classes.has(name)
  };
  const track = { scrollLeft: 0, closest: () => (classes.size ? row : null) };
  row.track = track;
  row.querySelector = (selector) => (selector === ".search-results-track" ? track : null);
  row.querySelectorAll = (selector) => (selector.includes(".search-results-track") ? [track] : []);
  return row;
}

test("Search parks distant result rows, keeps their offset and wakes the focused one", () => {
  const rows = ["a", "b", "c"].map(resultRow);
  const content = { scrollTop: 0, querySelectorAll: () => rows };
  const screen = {
    ...methods,
    layoutPrefs: { modernSidebar: true },
    container: {
      querySelector: (selector) => (selector === ".search-content" ? content : null),
      querySelectorAll: (selector) => (selector === ".search-results-row" ? rows : [])
    },
    rememberContentFocus() {},
    cancelActiveSearchRequests() {}
  };
  const parked = () => rows.map((row) => row.classList.contains("home-row-parked"));

  screen.buildNavigationModel();
  rows[2].track.scrollLeft = 640;
  observers[0].callback(
    rows.map((target, index) => ({
      target,
      isIntersecting: index === 0,
      boundingClientRect: { height: 500 }
    }))
  );
  assert.deepEqual(parked(), [false, true, true]);
  assert.equal(rows[2].style.height, "500px");

  // Engines without content-visibility read 0 on a parked track.
  rows[2].track.scrollLeft = 0;
  screen.captureLiveViewState();
  assert.equal(screen.rowScrollLeftByKey.c, 640);

  let parkedAtFocus = null;
  screen.focusNode(null, {
    dataset: {},
    classList: { add() {}, contains: () => false },
    closest: () => rows[2],
    onFocus: () => {
      parkedAtFocus = rows[2].classList.contains("home-row-parked");
    }
  });
  assert.equal(parkedAtFocus, false, "a hidden card cannot take native focus");

  screen.cleanup();
  assert.equal(observers.at(-1).disconnected, true);
  assert.equal(screen.searchRowWindow, null);
});
