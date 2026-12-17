import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const searchSource = await readFile(new URL("./searchScreen.js", import.meta.url), "utf8");
const keyContext = vm.createContext({});
const buildRowStateKey = vm.runInContext(
  `${searchSource.match(/function buildRowStateKey\(row = \{\}, rowIndex = 0\) \{[\s\S]*?\n\}/)[0]}; buildRowStateKey`,
  keyContext
);

function fakeClassList(initial = []) {
  const names = new Set(initial);
  return {
    add: (...values) => values.forEach((value) => names.add(value)),
    remove: (...values) => values.forEach((value) => names.delete(value)),
    contains: (value) => names.has(value),
    toggle(value, force) {
      if (force === undefined) {
        if (names.has(value)) names.delete(value);
        else names.add(value);
      } else if (force) {
        names.add(value);
      } else {
        names.delete(value);
      }
    }
  };
}

async function createRowsHarness() {
  const document = { activeElement: null };
  const fixtures = {
    document,
    Router: { getCurrent: () => "search" },
    ScreenUtils: { indexFocusables: () => {} },
    watchedItemsRepository: { getAll: async () => [] },
    watchedTitleStateRepository: { getTitleWatchedItems: async () => [] },
    LayoutPreferences: { get: () => ({}) },
    SearchHistoryStore: { list: () => [] },
    Platform: {},
    getSidebarProfileState: async () => null,
    renderRootSidebar: () => "",
    buildWatchedTitleIdSet: () => new Set(),
    isTitleItemWatched: () => false,
    renderTitleStatusBadge: (item, watched) =>
      watched?.has(item?.id) ? '<span class="title-watched-badge">W</span>' : "",
    renderTitleWatchedBadge: () => '<span class="title-watched-badge">W</span>',
    renderLoadingIndicator: () => "",
    escapeHtml: (value) => String(value ?? ""),
    t: (_key, _params, fallback) => fallback,
    getInputSelectionSnapshot: () => null,
    restoreInputSelection: () => {},
    buildRowStateKey
  };
  const context = vm.createContext({
    fixtures,
    setTimeout,
    clearTimeout,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Math,
    Set,
    Map,
    WeakMap,
    document
  });
  const source = await readFile(
    new URL("./searchScreenMethods-01-get-route-state-key.js", import.meta.url),
    "utf8"
  );
  vm.runInContext(
    source
      .replace(/^import \* as internals from .*;$/m, "var internals = fixtures;")
      .replace(/^import .*;$/gm, "")
      .replace("export function", "function"),
    context
  );
  const methods = vm.runInContext("createSearchScreenMethods01()", context);

  const rows = [];
  const header = { kind: "header", nextSibling: null, remove() {} };
  const content = {
    children: [header],
    querySelector(selector) {
      if (selector === ".search-header") return header;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === ".search-results-row")
        return this.children.filter((node) => node.kind === "row");
      return [];
    },
    contains(node) {
      return this.children.some((child) => child === node || child.children?.includes(node));
    },
    insertAdjacentHTML(position, html) {
      const row = parseRow(html);
      if (position === "beforeend") {
        this.children.push(row);
        row.parent = this;
      }
      return row;
    }
  };
  function parseRow(html) {
    const marker = String(html || "").replace(/^ROW:/, "");
    const parsed = JSON.parse(marker);
    return {
      kind: "row",
      dataset: { rowKey: parsed.key, resultsQuery: parsed.query },
      classList: fakeClassList(["search-results-row"]),
      isConnected: true,
      parent: content,
      children: parsed.children || [],
      remove() {
        const index = this.parent?.children.indexOf(this) ?? -1;
        if (index >= 0) this.parent.children.splice(index, 1);
        this.isConnected = false;
      },
      insertAdjacentHTML(position, rowHtml) {
        if (position !== "beforebegin") return;
        const row = parseRow(rowHtml);
        const index = this.parent.children.indexOf(this);
        this.parent.children.splice(index, 0, row);
        row.parent = this.parent;
      }
    };
  }
  function addRow(key, query, children = []) {
    const row = parseRow(`ROW:${JSON.stringify({ key, query, children })}`);
    content.children.push(row);
    row.parent = content;
    rows.push(row);
    return row;
  }

  const input = {
    focusCalls: 0,
    focus() {
      this.focusCalls += 1;
    }
  };
  const container = {
    focusedNode: null,
    rowNodes: rows,
    querySelector(selector) {
      if (selector === ".search-content") return content;
      if (selector === "#searchInput") return input;
      if (selector === ".focusable.focused") return this.focusedNode;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === ".search-results-row") return this.rowNodes;
      return [];
    },
    contains(node) {
      if (this.focusedNode === node && node.isConnected !== false) return true;
      return content.contains(node);
    }
  };
  const screen = {
    ...methods,
    container,
    rows: [],
    resultsQuery: "",
    mode: "search",
    imeDismissed: false,
    pendingAutoFocusResults: false,
    watchedBadgesDirty: false,
    fullRenders: 0,
    navBuilds: 0,
    bindCalls: 0,
    focusCalls: [],
    renderRow(row, rowIndex) {
      return `ROW:${JSON.stringify({
        key: row.stateKey || buildRowStateKey(row, rowIndex),
        query: String(this.resultsQuery || "")
      })}`;
    },
    requestRender() {
      this.fullRenders += 1;
    },
    captureLiveViewState() {},
    buildNavigationModel() {
      this.navBuilds += 1;
    },
    bindActionEvents() {
      this.bindCalls += 1;
    },
    updateSearchClearButton() {},
    focusNode(current, target) {
      this.focusCalls.push({ current, target });
      return true;
    }
  };
  return { screen, content, header, input, container, addRow, document };
}

function makeRowData(id, name = id) {
  return {
    addonBaseUrl: "https://addon.example",
    addonId: "addon",
    addonName: "Addon",
    catalogId: id,
    catalogName: name,
    type: "movie",
    title: name,
    items: [{ id: `tt-${id}`, type: "movie", name }]
  };
}

test("renderResultsOnly keeps existing row nodes and inserts new rows in manifest order", async () => {
  const { screen, content, input, container, addRow } = await createRowsHarness();
  const rowA = makeRowData("a", "A");
  const rowB = makeRowData("b", "B");
  const rowC = makeRowData("c", "C");
  const keyA = buildRowStateKey(rowA, 0);
  const keyB = buildRowStateKey(rowB, 1);
  const keyC = buildRowStateKey(rowC, 2);
  const nodeB = addRow(keyB, "q");
  const nodeC = addRow(keyC, "q");
  const focusedCard = {
    classList: fakeClassList(["search-result-card", "focusable", "focused"]),
    isConnected: true
  };
  container.focusedNode = focusedCard;
  screen.rows = [rowA, rowB, rowC];
  screen.resultsQuery = "q";

  screen.renderResultsOnly();

  const rowNodes = content.children.filter((node) => node.kind === "row");
  assert.deepEqual(
    rowNodes.map((node) => node.dataset.rowKey),
    [keyA, keyB, keyC]
  );
  assert.equal(rowNodes[1], nodeB, "existing B row node must be preserved");
  assert.equal(rowNodes[2], nodeC, "existing C row node must be preserved");
  assert.equal(screen.fullRenders, 0, "results publish must not rebuild the whole screen");
  assert.equal(screen.focusCalls.length, 0, "focus must stay on the focused result card");
  assert.equal(input.focusCalls, 0, "focus must not jump back to the search field");
  assert.equal(screen.navBuilds, 1);
});

test("renderResultsOnly replaces rows when the query changes even with the same row key", async () => {
  const { screen, content, input, addRow } = await createRowsHarness();
  const row = makeRowData("a", "A");
  const key = buildRowStateKey(row, 0);
  const oldNode = addRow(key, "old");
  screen.rows = [row];
  screen.resultsQuery = "new";
  screen.imeDismissed = true;
  screen.container.focusedNode = input;

  screen.renderResultsOnly();

  const rowNodes = content.children.filter((node) => node.kind === "row");
  assert.equal(rowNodes.length, 1);
  assert.notEqual(rowNodes[0], oldNode);
  assert.equal(rowNodes[0].dataset.resultsQuery, "new");
  assert.equal(oldNode.isConnected, false);
  assert.equal(screen.fullRenders, 0);
  assert.equal(input.focusCalls, 0);
});

test("updateRenderedResultBadges patches only changed watched badges", async () => {
  const { screen } = await createRowsHarness();
  const row = makeRowData("a", "A");
  const wrap = {
    inserted: [],
    badge: null,
    querySelector(selector) {
      return selector === ".title-watched-badge, .title-library-badge" ? this.badge : null;
    },
    insertAdjacentHTML(position, html) {
      this.inserted.push({ position, html });
      this.badge = { outerHTML: html };
    }
  };
  const card = {
    querySelector(selector) {
      return selector === ".search-result-poster-wrap" ? wrap : null;
    }
  };
  const rowNode = {
    dataset: { rowKey: buildRowStateKey(row, 0) },
    querySelectorAll(selector) {
      return selector === ".search-result-card[data-action='openDetail']" ? [card] : [];
    }
  };
  screen.container.querySelectorAll = (selector) =>
    selector === ".search-results-row" ? [rowNode] : [];
  screen.rows = [row];
  screen.watchedTitleIds = new Set([row.items[0].id]);

  screen.updateRenderedResultBadges();
  assert.deepEqual(wrap.inserted, [
    { position: "beforeend", html: '<span class="title-watched-badge">W</span>' }
  ]);

  screen.updateRenderedResultBadges();
  assert.equal(wrap.inserted.length, 1, "unchanged badge must not be rewritten");
});

test("animateSpringScroll writes integer offsets without reading back each frame", async () => {
  const frames = new Map();
  let nextFrame = 0;
  let now = 1000;
  let scrollLeft = 0;
  let reads = 0;
  const writes = [];
  const container = {
    scrollWidth: 500,
    clientWidth: 100,
    isConnected: true,
    get scrollLeft() {
      reads += 1;
      return scrollLeft;
    },
    set scrollLeft(value) {
      scrollLeft = value;
      writes.push(value);
    }
  };
  const context = vm.createContext({
    internals: {
      MODERN_HOME_CONSTANTS: { springScrollStiffness: 100, springScrollDampingRatio: 1 },
      focusWithoutAutoScroll() {},
      getRootSidebarNodes: () => [],
      getRootSidebarSelectedNode: () => null,
      isRootSidebarNode: () => false,
      isPerformanceConstrainedRuntime: () => false,
      setModernSidebarExpanded() {},
      setLegacySidebarExpanded() {},
      escapeSelectorValue: String,
      getTvRuntimePerformanceProfile: () => ({ platform: "tizen", isPerformanceConstrained: false })
    },
    document: { body: { classList: { contains: () => false } } },
    performance: { now: () => now },
    requestAnimationFrame(callback) {
      const id = ++nextFrame;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) {
      frames.delete(id);
    },
    WeakMap,
    Number,
    String,
    Boolean,
    Math
  });
  const source = await readFile(
    new URL("./searchScreenMethods-04-open-sidebar.js", import.meta.url),
    "utf8"
  );
  vm.runInContext(
    source.replace(/^import .*;\r?\n/gm, "").replace("export function", "function"),
    context
  );
  const search = vm.runInContext("createSearchScreenMethods04()", context);

  search.animateSpringScroll(container, "x", 200);
  assert.equal(frames.size, 1);
  assert.equal(reads, 1, "only the starting offset is read");
  let iterations = 0;
  while (frames.size && iterations < 500) {
    const pending = Array.from(frames.values());
    frames.clear();
    now += 16.7;
    pending.forEach((callback) => callback(now));
    iterations += 1;
  }
  assert.ok(iterations < 500, "spring must settle");
  const readsDuringAnimation = reads;
  assert.equal(container.scrollLeft, 200);
  assert.ok(writes.length > 0);
  assert.ok(
    writes.every((value) => Number.isInteger(value)),
    "all scroll writes are integers"
  );
  assert.equal(
    readsDuringAnimation,
    1,
    "the animation must not read scrollLeft back on every frame"
  );
});

test("focusNode skips row visibility work within a row and never captures live view state per key", async () => {
  const internals = {
    MODERN_HOME_CONSTANTS: {},
    focusWithoutAutoScroll() {},
    getRootSidebarNodes: () => [],
    getRootSidebarSelectedNode: () => null,
    isRootSidebarNode: () => false,
    isPerformanceConstrainedRuntime: () => false,
    setModernSidebarExpanded() {},
    setLegacySidebarExpanded() {},
    escapeSelectorValue: String,
    getTvRuntimePerformanceProfile: () => ({ platform: "tizen", isPerformanceConstrained: false })
  };
  const context = vm.createContext({
    internals,
    document: { body: { classList: { contains: () => false } } },
    Number,
    String,
    Boolean,
    Math,
    WeakMap
  });
  const source = await readFile(
    new URL("./searchScreenMethods-04-open-sidebar.js", import.meta.url),
    "utf8"
  );
  vm.runInContext(
    source.replace(/^import .*;\r?\n/gm, "").replace("export function", "function"),
    context
  );
  const search = vm.runInContext("createSearchScreenMethods04()", context);
  const row = {};
  const card = (name, navRow) => ({
    id: "",
    dataset: { navZone: "results", navRow: String(navRow), navCol: "0" },
    classList: fakeClassList(["search-result-card", "focusable"]),
    closest: (selector) => (selector === ".search-results-row" ? row : null)
  });
  const calls = { row: 0, card: 0, capture: 0 };
  Object.assign(search, {
    container: { querySelector: () => null },
    layoutPrefs: { modernSidebar: true },
    focusZone: "content",
    lastSearchInputWasVoice: false,
    rememberContentFocus() {},
    ensureHeaderVisible() {},
    ensureResultsRowVisible() {
      calls.row += 1;
    },
    ensureResultCardVisible() {
      calls.card += 1;
    },
    captureLiveViewState() {
      calls.capture += 1;
    }
  });
  const first = card("first", 0);
  const second = card("second", 0);
  search.focusNode(first, second);
  assert.deepEqual(calls, { row: 0, card: 1, capture: 0 });

  const nextRowCard = {
    ...card("next", 1),
    closest: (selector) => (selector === ".search-results-row" ? {} : null)
  };
  search.focusNode(second, nextRowCard);
  assert.deepEqual(calls, { row: 1, card: 2, capture: 0 });
});
