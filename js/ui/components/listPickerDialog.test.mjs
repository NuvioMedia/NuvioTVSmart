import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

function fakeEl() {
  const classes = new Set();
  const el = {
    dataset: {},
    style: {},
    attributes: {},
    children: [],
    listeners: {},
    parentNode: null,
    offsetTop: 0,
    offsetHeight: 80,
    clientHeight: 600,
    scrollTop: 0,
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name) => classes.has(name)
    },
    set className(value) {
      classes.clear();
      String(value).split(" ").filter(Boolean).forEach((name) => classes.add(name));
    },
    get firstChild() {
      return el.children[0] || null;
    },
    removeChild(child) {
      el.children = el.children.filter((entry) => entry !== child);
      child.parentNode = null;
      return child;
    },
    insertBefore(child, next) {
      child.parentNode?.removeChild(child);
      const at = next ? el.children.indexOf(next) : el.children.length;
      el.children.splice(at, 0, child);
      child.parentNode = el;
      return child;
    },
    appendChild: (child) => el.insertBefore(child, null),
    addEventListener: (name, run) => (el.listeners[name] = run),
    setAttribute: (name, value) => (el.attributes[name] = value),
    focus() {}
  };
  return el;
}

globalThis.document = {
  createElement: fakeEl,
  addEventListener() {},
  removeEventListener() {},
  body: fakeEl()
};
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.requestAnimationFrame = () => {};

const { I18n } = await import("../../i18n/index.js");
const { ListPickerDialog } = await import("./listPickerDialog.js");
const { getPosterListPickerOptions } = await import("./posterOptionsMenu.js");
I18n.t = (key, _params, options) => options?.fallback || key;

let rtl = false;
I18n.isRtl = () => rtl;
beforeEach(() => {
  rtl = false;
});

const localTabs = [
  { key: "local:status:watching", title: "Watching", trackingProviderId: null },
  { key: "local:status:completed", title: "Completed", trackingProviderId: null }
];
const traktTabs = [
  { key: "watchlist", title: "Watchlist" },
  { key: "personal:1", title: "Horror" },
  { key: "personal:2", title: "Comedy" }
];

function open(tabs, membership = {}) {
  const actions = [];
  const dialog = new ListPickerDialog({
    title: "Film",
    error: null,
    options: getPosterListPickerOptions({ tabs, membership }),
    onAction: (action) => actions.push(action)
  }).mount(fakeEl());
  dialog._focusIndex(dialog.initialFocusIndex);
  const press = (...keys) => {
    keys.forEach((key) => dialog._onKey({ key, preventDefault() {}, stopPropagation() {} }));
    return dialog._buttonEls[dialog._focusedIndex].dataset.key;
  };
  const shown = () => dialog._listsEl.children.map((el) => el.dataset.key);
  return { dialog, actions, press, shown };
}

const TRAKT = traktTabs.map((tab) => `toggleLibraryList:${tab.key}`);
const LOCAL = localTabs.map((tab) => `toggleLibraryList:${tab.key}`);

test("two sources are split, with the connected service highlighted first", () => {
  const { dialog, press, shown } = open([...localTabs, ...traktTabs]);
  assert.equal(press(), "source:trakt");
  assert.deepEqual(shown(), TRAKT);
  assert.equal(press("ArrowUp"), "source:local");
  assert.deepEqual(shown(), LOCAL);
  assert.equal(press("ArrowUp"), "source:local");
  assert.equal(dialog._buttonEls[0].attributes["aria-selected"], "true");
  assert.equal(press("ArrowDown", "ArrowDown"), "saveLibraryLists");
});

test("the end key goes source, list, Save and the start key back to the source", () => {
  const { press } = open([...localTabs, ...traktTabs]);
  assert.equal(press("ArrowLeft"), "source:trakt");
  assert.equal(press("ArrowRight"), TRAKT[0]);
  assert.equal(press("ArrowDown", "ArrowDown"), TRAKT[2]);
  assert.equal(press("ArrowLeft"), "source:trakt");
  assert.equal(press("ArrowRight"), TRAKT[2], "the last list is remembered");
  assert.equal(press("ArrowDown"), "saveLibraryLists");
  assert.equal(press("ArrowRight"), "saveLibraryLists");
});

test("up from Save returns to the column it was reached from", () => {
  const { press } = open([...localTabs, ...traktTabs]);
  assert.equal(press("ArrowDown"), "saveLibraryLists");
  assert.equal(press("ArrowUp"), "source:trakt");
  assert.equal(press("ArrowRight", "ArrowDown", "ArrowRight"), "saveLibraryLists");
  assert.equal(press("ArrowUp"), TRAKT[1]);
});

test("Enter opens the lists of a source and chooses a list", () => {
  const { actions, press } = open([...localTabs, ...traktTabs]);
  assert.equal(press("Enter"), TRAKT[0]);
  assert.deepEqual(actions, []);
  press("Enter");
  assert.deepEqual(actions, [TRAKT[0]]);
});

test("the chosen lists are summed up below their source", () => {
  const { dialog } = open([...localTabs, ...traktTabs], { "personal:1": true });
  const summaries = () => dialog._summaryEls.map((el) => el.textContent);
  assert.deepEqual(summaries(), ["", "Horror"]);
  dialog.setButtonSelected(TRAKT[2], true);
  dialog.setButtonSelected(LOCAL[0], true);
  assert.deepEqual(summaries(), ["Watching", "Horror, Comedy"]);
  assert.equal(dialog._buttonEls[2].attributes["aria-checked"], "true");
});

test("a single source keeps the plain list", () => {
  const { dialog, press, shown } = open(localTabs);
  assert.equal(dialog._sources.length, 0);
  assert.deepEqual(shown(), LOCAL);
  assert.equal(press("ArrowLeft"), LOCAL[0]);
  assert.equal(press("ArrowRight"), "saveLibraryLists");
  assert.equal(press("ArrowUp"), LOCAL[1]);
  assert.equal(press("ArrowDown"), "saveLibraryLists");
});

test("right-to-left languages swap the two keys", () => {
  rtl = true;
  const { dialog, press } = open([...localTabs, ...traktTabs]);
  assert.equal(dialog._panel.dir, "rtl", "the columns are mirrored too");
  assert.equal(press("ArrowRight"), "source:trakt");
  assert.equal(press("ArrowLeft"), TRAKT[0]);
  assert.equal(press("ArrowRight"), "source:trakt");
});

test("a focused list below the fold is scrolled into view", () => {
  const { dialog, press } = open(traktTabs);
  dialog._buttonEls[2].offsetTop = 1000;
  press("ArrowDown", "ArrowDown");
  assert.equal(dialog._listsEl.scrollTop, 488);
  dialog._buttonEls[1].offsetTop = 108;
  press("ArrowUp");
  assert.equal(dialog._listsEl.scrollTop, 100);
});
