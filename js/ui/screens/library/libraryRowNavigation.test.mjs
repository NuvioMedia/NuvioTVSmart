import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";

const originalLocalStorage = globalThis.localStorage;
const originalDocument = globalThis.document;
const originalWindow = globalThis.window;
const originalHTMLElement = globalThis.HTMLElement;
const originalGetComputedStyle = globalThis.getComputedStyle;

function createStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(String(key)) ? store.get(String(key)) : null),
    setItem: (key, value) => store.set(String(key), String(value)),
    removeItem: (key) => store.delete(String(key)),
    clear: () => store.clear()
  };
}

class MockClassList {
  constructor(initial = []) {
    this._set = new Set(initial);
  }
  add(...names) {
    names.forEach((name) => this._set.add(name));
  }
  remove(...names) {
    names.forEach((name) => this._set.delete(name));
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this._set.has(name)) {
        this._set.delete(name);
        return false;
      }
      this._set.add(name);
      return true;
    }
    if (force) this._set.add(name);
    else this._set.delete(name);
    return Boolean(force);
  }
  contains(name) {
    return this._set.has(name);
  }
}

class MockElement {
  constructor({ tagName = "DIV", classes = [], dataset = {} } = {}) {
    this.tagName = tagName;
    this.classList = new MockClassList(classes);
    this.className = classes.join(" ");
    this.dataset = { ...dataset };
    this.style = {};
    this.parentElement = null;
    this.children = [];
    this.disabled = false;
    this.scrollTop = 0;
    this.clientHeight = 0;
    this.scrollHeight = 0;
  }
  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  contains(node) {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some((child) => child.contains(node));
  }
  matches(selector) {
    return String(selector || "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .some((part) => {
        if (part.startsWith(".")) {
          return part
            .slice(1)
            .split(".")
            .every((cls) => this.classList.contains(cls));
        }
        return this.tagName.toLowerCase() === part.toLowerCase();
      });
  }
  closest(selector) {
    let current = this;
    while (current) {
      if (current.matches(selector)) return current;
      current = current.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  getBoundingClientRect() {
    return { top: 0, left: 0, width: 200, height: 60, right: 200, bottom: 60 };
  }
  focus() {}
  scrollIntoView() {}
  setAttribute() {}
  addEventListener() {}
  removeEventListener() {}
}

globalThis.localStorage = createStorage();
globalThis.HTMLElement = MockElement;
globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.document = {
  body: new MockElement({ tagName: "BODY" }),
  documentElement: new MockElement({ tagName: "HTML" }),
  activeElement: null,
  addEventListener() {},
  removeEventListener() {}
};

const { LibraryScreen, groupLibraryItemsByType } = await import("./libraryScreen.js");

beforeEach(() => {
  globalThis.localStorage = createStorage();
});

after(() => {
  globalThis.localStorage = originalLocalStorage;
  globalThis.document = originalDocument;
  globalThis.window = originalWindow;
  globalThis.HTMLElement = originalHTMLElement;
  globalThis.getComputedStyle = originalGetComputedStyle;
});

function keyEvent(keyCode) {
  return {
    keyCode,
    preventDefault() {
      this.defaultPrevented = true;
    },
    defaultPrevented: false
  };
}

function buildScreen() {
  const container = new MockElement();
  const root = container.appendChild(new MockElement({ classes: ["home-main"] }));
  const tabs = new MockElement({ classes: ["library-view-mode-row"] });
  const tabButtons = ["servers", "saved", "cloud"].map((viewMode) =>
    tabs.appendChild(
      new MockElement({
        tagName: "BUTTON",
        classes: ["library-view-mode-button", "focusable"],
        dataset: { viewMode }
      })
    )
  );
  const primaryRow = new MockElement({ classes: ["library-picker-row"] });
  const secondaryRow = new MockElement({ classes: ["library-picker-row"] });
  const chip = (row, picker) =>
    row.appendChild(
      new MockElement({
        classes: ["library-picker-anchor", "focusable", "library-primary"],
        dataset: { picker }
      })
    );
  const listChip = chip(primaryRow, "list");
  const typeChip = chip(primaryRow, "type");
  const sortChip = chip(primaryRow, "sort");
  const genreChip = chip(secondaryRow, "genre");
  const yearChip = chip(secondaryRow, "year");
  const watchedChip = chip(secondaryRow, "watched");
  const grid = new MockElement({ classes: ["library-grid", "library-poster-grid"] });
  const cards = ["movie:tt1", "movie:tt2", "movie:tt3"].map((focusKey) =>
    grid.appendChild(
      new MockElement({
        classes: ["library-grid-card", "focusable"],
        dataset: { action: "openDetail", focusKey }
      })
    )
  );
  root.appendChild(tabs);
  root.appendChild(primaryRow);
  root.appendChild(secondaryRow);
  root.appendChild(grid);
  root.scrollTo = (options) => {
    root.lastScroll = options;
  };
  return {
    container,
    root,
    tabButtons,
    listChip,
    typeChip,
    sortChip,
    genreChip,
    yearChip,
    watchedChip,
    cards
  };
}

function focusOnly(node) {
  LibraryScreen.container
    .querySelectorAll(".focusable.focused")
    .forEach((other) => other.classList.remove("focused"));
  node.classList.add("focused");
}

test("library picker Left/Right stays inside its own filter row", () => {
  const { container, listChip, typeChip, sortChip, genreChip } = buildScreen();
  LibraryScreen.container = container;
  LibraryScreen.layoutPrefs = {};

  let event = keyEvent(39);
  assert.equal(LibraryScreen.handleFilterRowHorizontalNavigation(event, sortChip), true);
  assert.equal(sortChip.classList.contains("focused"), false);
  assert.equal(event.defaultPrevented, true);
  assert.equal(
    container.querySelector(".focusable.focused"),
    null,
    "the right edge of the first picker row must not hand focus to the second row"
  );

  focusOnly(listChip);
  LibraryScreen.handleFilterRowHorizontalNavigation(keyEvent(39), listChip);
  assert.equal(
    typeChip.classList.contains("focused"),
    true,
    "Right moves to the next chip of the same row"
  );

  focusOnly(genreChip);
  LibraryScreen.handleFilterRowHorizontalNavigation(keyEvent(37), genreChip);
  assert.equal(
    genreChip.classList.contains("focused"),
    true,
    "Left at the start of the second row stays there"
  );
  assert.equal(sortChip.classList.contains("focused"), false);
});

test("library view mode tabs keep Left/Right inside the tab row", () => {
  const { container, tabButtons } = buildScreen();
  LibraryScreen.container = container;
  LibraryScreen.layoutPrefs = {};
  const [serversTab, savedTab, cloudTab] = tabButtons;

  focusOnly(savedTab);
  LibraryScreen.handleViewModeRowNavigation(keyEvent(39), savedTab);
  assert.equal(cloudTab.classList.contains("focused"), true);

  LibraryScreen.handleViewModeRowNavigation(keyEvent(39), cloudTab);
  assert.equal(
    cloudTab.classList.contains("focused"),
    true,
    "Right at the last tab must not enter the poster grid"
  );

  focusOnly(serversTab);
  LibraryScreen.handleViewModeRowNavigation(keyEvent(37), serversTab);
  assert.equal(
    serversTab.classList.contains("focused"),
    true,
    "Left at the first tab must not enter the poster grid"
  );
});

function stubSortSelection(changedSortKey) {
  const state = {
    sourceMode: "trakt",
    availableGenres: [{ key: "Action" }],
    availableYears: [{ key: "2021" }],
    selectedSortKey: "added_desc",
    expandedPicker: "sort"
  };
  const controller = {
    state,
    getState: () => controller.state,
    setFocusedPosterKey: (key) => {
      controller.state.lastFocusedPosterKey = key;
    },
    selectOpenPickerOption() {
      controller.state = {
        ...controller.state,
        expandedPicker: null,
        selectedSortKey: changedSortKey || controller.state.selectedSortKey
      };
    }
  };
  return controller;
}

test("choosing a new sort focuses the first poster like Android", () => {
  const { container, root, sortChip, cards } = buildScreen();
  LibraryScreen.container = container;
  LibraryScreen.layoutPrefs = {};
  LibraryScreen.controller = stubSortSelection("title_asc");
  LibraryScreen.closePickerMenuInDom = () => focusOnly(sortChip);
  const option = new MockElement({
    classes: ["library-picker-option"],
    dataset: { action: "selectPickerOption", picker: "sort", optionIndex: "2" }
  });

  const result = LibraryScreen.activateNode(option);

  return Promise.resolve(result).then(() => {
    assert.equal(
      cards[0].classList.contains("focused"),
      true,
      "the first poster owns the focus after a sort change"
    );
    assert.equal(sortChip.classList.contains("focused"), false);
    assert.equal(root.lastScroll?.top, 0, "the grid returns to the start");
  });
});

test("re-picking the current sort keeps focus on the picker like Android", () => {
  const { container, root, sortChip, cards } = buildScreen();
  LibraryScreen.container = container;
  LibraryScreen.layoutPrefs = {};
  LibraryScreen.controller = stubSortSelection(null);
  LibraryScreen.closePickerMenuInDom = () => focusOnly(sortChip);
  const option = new MockElement({
    classes: ["library-picker-option"],
    dataset: { action: "selectPickerOption", picker: "sort", optionIndex: "0" }
  });

  const result = LibraryScreen.activateNode(option);

  return Promise.resolve(result).then(() => {
    assert.equal(sortChip.classList.contains("focused"), true);
    assert.equal(cards[0].classList.contains("focused"), false);
    assert.equal(root.lastScroll, undefined, "an unchanged sort does not scroll the grid");
  });
});

test("library sections split saved titles by type like Android", () => {
  const items = [
    { id: "tt1", type: "movie", name: "Movie A" },
    { id: "ch1", type: "tv", name: "Channel A" },
    { id: "tt2", type: "series", name: "Series A" },
    { id: "ch2", type: "tv", name: "Channel B" }
  ];
  const sections = groupLibraryItemsByType(items);
  assert.deepEqual(
    sections.map((section) => section.title),
    ["Movie", "Series", "Tv"]
  );
  assert.deepEqual(
    sections.find((section) => section.key === "tv").items.map((item) => item.id),
    ["ch1", "ch2"]
  );

  const previousController = LibraryScreen.controller;
  LibraryScreen.controller = { getState: () => ({ watchedTitleIds: new Set() }) };
  const markup = LibraryScreen.renderGrid(items);
  LibraryScreen.controller = previousController;

  assert.equal((markup.match(/class="library-grid library-poster-grid"/g) || []).length, 3);
  const movieSection = markup.indexOf('data-library-section="movie"');
  const seriesSection = markup.indexOf('data-library-section="series"');
  const tvSection = markup.indexOf('data-library-section="tv"');
  assert.ok(movieSection < seriesSection && seriesSection < tvSection);
  assert.ok(
    markup.indexOf('data-item-id="tt1"') < seriesSection &&
      markup.indexOf('data-item-id="tt2"') > seriesSection &&
      markup.indexOf('data-item-id="ch1"') > tvSection,
    "live TV channels stay in their own section"
  );
});
