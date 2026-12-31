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
globalThis.HTMLImageElement = class HTMLImageElement {};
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

const { createStreamScreenMethods01 } =
  await import("./streamScreenMethods-01-cancel-scheduled-render.js");
const { createStreamScreenMethods09, patchStableStreamList } =
  await import("./streamScreenMethods-09-render.js");

const stream = (name) => ({
  name,
  title: name,
  url: `https://streams.test/${name}.mkv`,
  addonName: name
});

function createScreen(focusState) {
  const screen = {
    ...createStreamScreenMethods01(),
    ...createStreamScreenMethods09(),
    container: { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] },
    params: {},
    streams: [],
    sourceChips: [],
    focusState,
    listScrollTop: 0,
    streamUserMovedFocus: true,
    streamVirtualFocusReset: false,
    streamVirtualized: false,
    autoResumeUiActive: false,
    cancelScheduledRender() {},
    getHeaderMeta: () => ({
      isSeries: false,
      title: "Demo",
      subtitle: "",
      episodeLabel: "",
      detailLine: "",
      resumeLabel: ""
    }),
    getBackdropUrl: () => "",
    buildSourceChipMarkup: () => "",
    getFilteredStreams() {
      return this.streams;
    },
    hasPendingSourceLoads: () => false,
    shouldUseStreamVirtualization: () => false,
    areAddonLogosReady: () => true,
    renderStreamCard: (item, index) =>
      `<div class="stream-route-card-row" data-stream-row="${index}">${item.name}</div>`,
    renderStableStreamLoadingRow: () => "",
    renderStableStreamEmptyState: () => "",
    applyAddonFilterDomState() {},
    renderContinueWatchingResumeOverlay: () => "",
    restoreScrollPosition() {},
    hydrateVisibleStreamBadges() {},
    bindAddonLogoFallbacks() {},
    applyFocus() {},
    bindListScrollState() {}
  };
  return screen;
}

function renderWith(screen, streams) {
  screen.streams = streams;
  const previousWarn = console.warn;
  console.warn = () => {};
  try {
    screen.render();
  } finally {
    console.warn = previousWarn;
  }
}

test("eager Stream list keeps the focused source when a late result sorts above it", () => {
  const [a, b, c] = ["A", "B", "C"].map(stream);
  const screen = createScreen({ zone: "card", row: 0, action: "play" });
  renderWith(screen, [a, b]);
  screen.focusState = { ...screen.focusState, row: 1, index: 1 };

  renderWith(screen, [c, a, b]);

  assert.equal(screen.focusState.zone, "card");
  assert.equal(screen.focusState.row, 2, "focus must follow source B to its new row");
});

test("eager Stream list keeps the first result rule before the user moves focus", () => {
  const [a, b, c] = ["A", "B", "C"].map(stream);
  const screen = createScreen({ zone: "card", row: 0, action: "play" });
  screen.streamUserMovedFocus = false;
  renderWith(screen, [a, b]);

  renderWith(screen, [c, a, b]);

  assert.equal(
    screen.focusState.row,
    0,
    "an earlier source still replaces the initial first result"
  );
});

test("eager Stream list leaves filter focus alone when late results arrive", () => {
  const [a, b, c] = ["A", "B", "C"].map(stream);
  const screen = createScreen({ zone: "card", row: 1, action: "play" });
  renderWith(screen, [a, b]);
  screen.focusState = { zone: "filter", index: 1 };

  renderWith(screen, [c, a, b]);

  assert.deepEqual(screen.focusState, { zone: "filter", index: 1 });
});

// Only the calls of a keyed update are available: replacing the list has nothing to land on.
function createFakeList(names) {
  const list = { children: [], className: "", innerHTML: "" };
  const createRow = (name) => ({
    name,
    dataset: {},
    remove() {
      list.children.splice(list.children.indexOf(this), 1);
    },
    get nextElementSibling() {
      return list.children[list.children.indexOf(this) + 1] || null;
    },
    insertAdjacentHTML(position, html) {
      assert.equal(position, "beforebegin");
      list.insertBefore(createRow(html), this);
    }
  });
  list.insertBefore = (row, before) => {
    if (list.children.includes(row)) row.remove();
    list.children.splice(list.children.indexOf(before), 0, row);
  };
  Object.defineProperty(list, "firstElementChild", { get: () => list.children[0] });
  list.querySelectorAll = () => list.children.filter((row) => row.name !== "loading");
  list.children = [...names, "loading"].map(createRow);
  return list;
}

test("a late source only adds its own cards to the rendered list", () => {
  const list = createFakeList(["A", "C1", "C2", "D"]);
  const [a, c1, c2] = list.children;
  const container = { querySelector: () => list };
  const previous = {
    frame: "frame",
    keys: ["a", "c1", "c2", "d"],
    cards: ["A", "C1", "C2", "D"]
  };
  const cards = ["A", "B", "C1", "C2", "D updated"];
  const next = { frame: "frame", keys: ["a", "b", "c1", "c2", "d"], cards };

  assert.equal(patchStableStreamList(container, previous, next, cards), true);

  assert.deepEqual(
    list.children.map((row) => row.name),
    [...cards, "loading"]
  );
  assert.equal(list.children[0], a);
  assert.equal(list.children[2], c1, "the focused card keeps its node");
  assert.equal(list.children[3], c2);
  assert.equal(c1.dataset.streamKey, "2");
  assert.equal(
    patchStableStreamList(container, previous, { ...next, frame: "other" }, cards),
    false,
    "a different page around the list is drawn in full"
  );
});

test("add-on chips arriving before the first source do not replace the screen", () => {
  const nodes = {
    ".stream-route-shell": { className: "" },
    ".stream-route-chip-track": { innerHTML: "" }
  };
  let html = "";
  let screenWrites = 0;
  const screen = createScreen({ zone: "filter", index: 0 });
  screen.container = {
    get innerHTML() {
      return html;
    },
    set innerHTML(value) {
      html = value;
      screenWrites += 1;
    },
    querySelector: (selector) => (html && nodes[selector]) || null,
    querySelectorAll: () => []
  };
  let pending = true;
  let chips = "all";
  screen.loading = true;
  screen.hasPendingSourceLoads = () => pending;
  screen.buildSourceChipMarkup = () => chips;
  screen.renderLoadingCards = () => '<div class="loading-card"></div>';

  renderWith(screen, []);
  assert.equal(screenWrites, 1);

  chips = "all, Torrentio";
  renderWith(screen, []);
  assert.equal(screenWrites, 1, "the backdrop and loading cards stay in place");
  assert.equal(nodes[".stream-route-chip-track"].innerHTML, chips);
  assert.match(nodes[".stream-route-shell"].className, /is-loading/);
  assert.equal(screen.focusedElement, null, "focus has to move to the new chip");

  renderWith(screen, [stream("A")]);
  assert.equal(screenWrites, 2, "the first source replaces the loading cards");

  pending = false;
  screen.loading = false;
  renderWith(screen, []);
  assert.equal(screenWrites, 3, "leaving the list draws the empty state");
});
