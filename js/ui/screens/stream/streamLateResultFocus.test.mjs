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
const { createStreamScreenMethods04 } = await import("./streamScreenMethods-04-load-streams.js");
const { createStreamScreenMethods09, patchStableStreamList } =
  await import("./streamScreenMethods-09-render.js");
const { streamRepository } = await import("../../../data/repository/streamRepository.js");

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

/** Loads A, B and C as after playing B, with `onListed` between the first answer and the last. */
async function loadAfterPlayingB(onListed) {
  const [a, b, c] = ["A", "B", "C"].map((name) => ({ ...stream(name), id: name }));
  const group = (item) => ({ addonName: item.name, streams: [item] });
  const screen = {
    ...createScreen({ zone: "filter", index: 1 }),
    ...createStreamScreenMethods04(),
    params: { itemId: "tt1", itemType: "movie", preferredStreamId: "B" },
    applyAddonLogos: (streams) => streams,
    warmPickerImages() {},
    scheduleDebridPreparation() {},
    scheduleErrorChipCleanup() {},
    maybeAutoResumeStream() {},
    maybeAutoPlayStream() {},
    requestRender() {
      renderWith(this, this.streams);
    }
  };
  const original = streamRepository.getStreamsFromAllAddons;
  streamRepository.getStreamsFromAllAddons = async (_type, _id, { onChunk }) => {
    const first = [group(a), group(b), group(c)];
    onChunk({ status: "success", data: first });
    await new Promise((resolve) => setImmediate(resolve));
    onListed(screen);
    return { status: "success", data: first };
  };
  try {
    await screen.loadStreams();
  } finally {
    streamRepository.getStreamsFromAllAddons = original;
  }
  return screen;
}

test("the end of the search moves the focus to the source played before", async () => {
  const screen = await loadAfterPlayingB((loading) => assert.equal(loading.focusState.row, 0));

  assert.equal(screen.focusState.row, 1);
});

test("the end of the search leaves the focus where the user moved it", async () => {
  const screen = await loadAfterPlayingB((loading) => {
    loading.streamUserMovedFocus = true;
    loading.focusState = { ...loading.focusState, row: 2, index: 2 };
  });

  assert.equal(screen.focusState.row, 2);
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
