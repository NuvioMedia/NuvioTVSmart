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
  constructor({ tagName = "DIV", classes = [], dataset = {}, rect = null } = {}) {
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
    this._rect = rect;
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
  matchesSimple(part) {
    const attributeMatch = /\[([^\]=]+)(?:="([^"]*)")?\]/.exec(part);
    if (attributeMatch) {
      const key = attributeMatch[1];
      const expected = attributeMatch[2];
      const camelKey = key.startsWith("data-")
        ? key.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())
        : key;
      const actual = this.dataset?.[camelKey];
      if (expected === undefined ? actual === undefined : String(actual) !== expected) {
        return false;
      }
      part = part.replace(attributeMatch[0], "");
    }
    if (!part) return true;
    if (part.startsWith(".")) {
      return part
        .slice(1)
        .split(".")
        .every((cls) => this.classList.contains(cls));
    }
    return this.tagName.toLowerCase() === part.toLowerCase();
  }
  matches(selector) {
    return String(selector || "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .some((part) => {
        const tokens = part.split(/\s+/).filter(Boolean);
        if (!this.matchesSimple(tokens[tokens.length - 1])) {
          return false;
        }
        let ancestor = this.parentElement;
        for (let index = tokens.length - 2; index >= 0; index -= 1) {
          while (ancestor && !ancestor.matchesSimple(tokens[index])) {
            ancestor = ancestor.parentElement;
          }
          if (!ancestor) return false;
          ancestor = ancestor.parentElement;
        }
        return true;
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
    return this._rect || { top: 0, left: 0, width: 200, height: 60, right: 200, bottom: 60 };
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

const { LibraryScreen, LayoutPreferences, groupLibraryItemsByType } =
  await import("./libraryScreen.js");
const { MediaServerRepository } =
  await import("../../../data/mediaserver/mediaServerRepository.js");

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
  const tabButtons = ["servers", "saved", "cloud"].map((viewMode, index) =>
    tabs.appendChild(
      new MockElement({
        tagName: "BUTTON",
        classes: [
          "library-view-mode-button",
          "focusable",
          ...(viewMode === "saved" ? ["selected"] : [])
        ],
        dataset: { action: "selectLibraryViewMode", viewMode },
        rect: {
          left: 100 + index * 200,
          top: 100,
          width: 150,
          height: 56,
          right: 250 + index * 200,
          bottom: 156
        }
      })
    )
  );
  const primaryRow = new MockElement({ classes: ["library-picker-row"] });
  const secondaryRow = new MockElement({ classes: ["library-picker-row"] });
  const chip = (row, picker, column, top) =>
    row.appendChild(
      new MockElement({
        classes: ["library-picker-anchor", "focusable", "library-primary"],
        dataset: { picker },
        rect: {
          left: 100 + column * 420,
          top,
          width: 400,
          height: 100,
          right: 500 + column * 420,
          bottom: top + 100
        }
      })
    );
  const listChip = chip(primaryRow, "list", 0, 220);
  const typeChip = chip(primaryRow, "type", 1, 220);
  const sortChip = chip(primaryRow, "sort", 2, 220);
  const genreChip = chip(secondaryRow, "genre", 0, 360);
  const yearChip = chip(secondaryRow, "year", 1, 360);
  const watchedChip = chip(secondaryRow, "watched", 2, 360);
  const grid = new MockElement({ classes: ["library-grid", "library-poster-grid"] });
  const cards = ["movie:tt1", "movie:tt2", "movie:tt3"].map((focusKey, index) =>
    grid.appendChild(
      new MockElement({
        classes: ["library-grid-card", "focusable"],
        dataset: { action: "openDetail", focusKey },
        rect: {
          left: 100 + index * 300,
          top: 520,
          width: 250,
          height: 380,
          right: 350 + index * 300,
          bottom: 900
        }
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

test("server library rows wrap without wrapping the view mode tabs", () => {
  const previousConnections = MediaServerRepository.connections;
  MediaServerRepository.connections = () => [
    {
      id: "jellyfin-1",
      name: "Jellyfin",
      enabled: true,
      libraries: Array.from({ length: 20 }, (_, index) => ({
        id: `library-${index}`,
        name: `Library ${index}`,
        selected: true
      }))
    }
  ];
  try {
    const markup = LibraryScreen.renderLibraryContentArea({ viewMode: "servers" });
    const rowMatch = /class="([^"]*library-server-libraries[^"]*)"/.exec(markup);
    assert.ok(rowMatch, "server library buttons must use the wrapping row class");
    assert.equal(rowMatch[1], "library-view-mode-row library-server-libraries");
    assert.equal((markup.match(/data-action="openServerLibrary"/g) || []).length, 20);
    assert.doesNotMatch(
      LibraryScreen.renderViewModeTabs({ viewMode: "servers" }),
      /library-server-libraries/,
      "view mode tabs stay on a single row"
    );
  } finally {
    MediaServerRepository.connections = previousConnections;
  }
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

test("switching view mode restores focus to the activated tab", () => {
  const { container, tabButtons } = buildScreen();
  LibraryScreen.container = container;
  LibraryScreen.layoutPrefs = {};
  LibraryScreen.focusZone = "content";
  LibraryScreen.posterOptionsController = null;
  LibraryScreen.pendingPickerRestore = null;
  LibraryScreen.pendingActionRestore = null;
  LibraryScreen.pendingCloudSearchFocus = false;
  const cloudTab = tabButtons[2];
  focusOnly(cloudTab);
  LibraryScreen.lastMainFocus = cloudTab;
  LibraryScreen.controller = {
    getState: () => ({
      listEditorState: null,
      showDeleteConfirm: false,
      showManageDialog: false,
      cloudFilePickerItem: null,
      expandedPicker: null,
      lastFocusedPosterKey: "movie:tt1"
    }),
    setFocusedPosterKey() {}
  };

  LibraryScreen.restoreFocus();

  assert.equal(cloudTab.classList.contains("focused"), true);
  assert.equal(
    tabButtons[0].classList.contains("focused"),
    false,
    "restoring a view-mode tab must not jump back to Servers"
  );
});

test("Up from the first filter row focuses the selected view-mode tab like Android", () => {
  const { container, tabButtons, listChip, genreChip } = buildScreen();
  LibraryScreen.container = container;
  LibraryScreen.layoutPrefs = {};
  const [, savedTab] = tabButtons;

  focusOnly(listChip);
  const event = keyEvent(38);
  assert.equal(LibraryScreen.handleFilterRowVerticalNavigation(event, listChip), true);
  assert.equal(savedTab.classList.contains("focused"), true);
  assert.equal(event.defaultPrevented, true);

  focusOnly(genreChip);
  assert.equal(LibraryScreen.handleFilterRowVerticalNavigation(keyEvent(38), genreChip), true);
  assert.equal(
    listChip.classList.contains("focused"),
    true,
    "the second row still moves up one row"
  );
});

test("Up from the grid and actions rows targets the closest picker row", () => {
  const { container, listChip, genreChip, cards } = buildScreen();
  LibraryScreen.container = container;
  LibraryScreen.lastMainFocus = null;

  assert.equal(
    LibraryScreen.resolvePreferredPickerRowNode(cards[0]),
    genreChip,
    "the second picker row is the nearest row above the content"
  );
  assert.equal(genreChip.classList.contains("focused"), false);
  assert.notEqual(LibraryScreen.resolvePreferredPickerRowNode(cards[0]), listChip);
});

test("Down from the actions row enters the first grid row", () => {
  const { container, cards } = buildScreen();
  LibraryScreen.container = container;
  LibraryScreen.lastMainFocus = null;
  cards[2]._rect = { left: 150, top: 1000, width: 250, height: 380, right: 400, bottom: 1380 };
  const action = new MockElement({
    rect: { left: 160, top: 850, width: 200, height: 60, right: 360, bottom: 910 }
  });

  assert.equal(LibraryScreen.resolvePreferredGridNode(action), cards[0]);
});

test("render applies sidebar layout classes before measuring poster rows", () => {
  const previousContainer = LibraryScreen.container;
  const previousController = LibraryScreen.controller;
  const previousLayoutPrefs = LibraryScreen.layoutPrefs;
  const previousRenderSidebar = LibraryScreen.renderSidebar;
  const previousRenderGrid = LibraryScreen.renderGrid;
  const previousIsModalFocusLocked = LibraryScreen.isModalFocusLocked;
  const previousRequestAnimationFrame = globalThis.requestAnimationFrame;
  const previousCancelAnimationFrame = globalThis.cancelAnimationFrame;
  const previousLayoutGet = LayoutPreferences.get;

  const root = new MockElement({ classes: ["home-shell", "library-shell"] });
  root.appendChild(new MockElement({ classes: ["modern-sidebar-shell"] }));
  const container = new MockElement();
  container.appendChild(root);
  let sawModernSidebarClass = null;

  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  LayoutPreferences.get = () => ({
    modernSidebar: true,
    posterCardWidthDp: 104,
    posterCardCornerRadiusDp: 0
  });
  LibraryScreen.container = container;
  LibraryScreen.renderSidebar = () => "";
  LibraryScreen.renderGrid = () => "";
  LibraryScreen.isModalFocusLocked = () => true;
  LibraryScreen.buildGridRows = function buildGridRowsSpy() {
    sawModernSidebarClass = root.classList.contains("has-modern-sidebar");
    this.gridRows = [];
  };
  const state = {
    viewMode: "saved",
    sourceMode: "local",
    allItems: [],
    visibleItems: [],
    listTabs: [],
    availableTypeTabs: [{ key: "__all__", label: "All (0)" }],
    availableGenres: [],
    availableYears: [],
    availableSortOptions: [],
    selectedListKey: null,
    selectedTypeKey: "__all__",
    selectedGenre: null,
    selectedYear: null,
    selectedWatchedFilter: "all",
    selectedSortKey: "added_desc",
    expandedPicker: null,
    pickerFocusIndex: 0,
    isLoading: false,
    isSyncing: false,
    transientMessage: null,
    errorMessage: null,
    showManageDialog: false,
    manageSelectedListKey: null,
    listEditorState: null,
    showDeleteConfirm: false,
    cloudFilePickerItem: null,
    pendingOperation: false,
    lastFocusedPosterKey: null,
    watchedTitleIds: new Set(),
    cloudLibrary: { isEnabled: true, providers: [], items: [], isRefreshing: false },
    visibleCloudItems: [],
    availableCloudProviders: [],
    availableCloudTypes: []
  };
  LibraryScreen.controller = {
    getState: () => state,
    getSourceLabel: () => "LOCAL",
    getPickerOptions: () => [],
    getSelectedListLabel: () => "All",
    getSelectedTypeLabel: () => "All",
    getSelectedGenreLabel: () => "All",
    getSelectedYearLabel: () => "All",
    getSelectedWatchedLabel: () => "All",
    getSelectedSortLabel: () => "Added ↓",
    getEmptyStateTitle: () => "",
    getEmptyStateSubtitle: () => "",
    setFocusedPosterKey: () => {}
  };

  try {
    LibraryScreen.render();
    assert.equal(
      sawModernSidebarClass,
      true,
      "grid rows must be measured after the modern sidebar removes the main offset"
    );
    assert.match(
      container.innerHTML,
      /--home-poster-width:208px;.*--home-poster-radius:0px/,
      "posters follow the Poster Card Style settings"
    );
  } finally {
    LibraryScreen.container = previousContainer;
    LibraryScreen.controller = previousController;
    LibraryScreen.layoutPrefs = previousLayoutPrefs;
    LibraryScreen.renderSidebar = previousRenderSidebar;
    LibraryScreen.renderGrid = previousRenderGrid;
    LibraryScreen.isModalFocusLocked = previousIsModalFocusLocked;
    LayoutPreferences.get = previousLayoutGet;
    globalThis.requestAnimationFrame = previousRequestAnimationFrame;
    globalThis.cancelAnimationFrame = previousCancelAnimationFrame;
  }
});
