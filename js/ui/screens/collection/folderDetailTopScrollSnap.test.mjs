import assert from "node:assert/strict";
import test from "node:test";

const storageMap = new Map();
globalThis.localStorage = {
  getItem: (key) => (storageMap.has(String(key)) ? storageMap.get(String(key)) : null),
  setItem: (key, value) => storageMap.set(String(key), String(value)),
  removeItem: (key) => storageMap.delete(String(key)),
  key: (index) => Array.from(storageMap.keys())[index] ?? null,
  get length() {
    return storageMap.size;
  }
};

globalThis.HTMLElement = class HTMLElement {};
globalThis.document = {
  documentElement: {
    dir: "ltr",
    lang: "en",
    dataset: {},
    style: { setProperty: () => {} },
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  body: {
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {}
};

globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  navigator: { language: "en-US", languages: ["en-US"] }
};

const { createFolderDetailScreenMethods02 } =
  await import("./folderDetailScreenMethods-02-load-tab.js");

function makeCard(navRow, offsetTop) {
  return {
    dataset: { navRow: String(navRow), focusKey: `item:${navRow}` },
    offsetTop,
    offsetHeight: 220,
    classList: { add() {}, remove() {} },
    focus() {},
    matches: (selector) => selector === ".seeall-card",
    closest: () => null
  };
}

function focusCard(card, scrollTop) {
  const content = { scrollTop, clientHeight: 900 };
  const firstRow = [makeCard(1, 0)];
  const screen = Object.assign(createFolderDetailScreenMethods02(), {
    navModel: { rows: [[{ matches: () => false, dataset: { navRow: "0" } }], firstRow] },
    container: {
      querySelector: (selector) => (selector === ".folder-tab-content" ? content : null),
      querySelectorAll: () => []
    }
  });
  assert.equal(screen.focusNode(card), true);
  return content.scrollTop;
}

test("the first row of a folder grid snaps the grid to its top", () => {
  assert.equal(focusCard(makeCard(1, 32), 900), 0);
});

test("the rows below keep a 100px margin in both directions", () => {
  assert.equal(focusCard(makeCard(3, 900), 1200), 800);
  assert.equal(focusCard(makeCard(5, 1500), 0), 1500 + 220 - 900 + 100);
});
