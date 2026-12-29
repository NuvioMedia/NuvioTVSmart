import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

let answers = {};

// Anything a test does not name is a function that does nothing.
const internals = new Proxy(
  {
    escapeHtml: String,
    t: (_key, _params, fallback) => fallback,
    contentTextDirection: () => "ltr",
    trimLeadingWhitespace: (value) => String(value).trimStart(),
    I18n: { isRtl: () => false },
    Router: { getCurrent: () => "search" },
    ScreenUtils: { indexFocusables() {} },
    addonRepository: { getInstalledAddons: async () => [] },
    buildSearchTargets: () => Object.keys(answers).map((catalogId) => ({ catalogId })),
    buildSearchScheduleIndices: (targets) => targets.map((_target, index) => index),
    getSearchCatalogBatchSize: () => 1,
    getSearchResultsPerRow: () => 15,
    withTimeout: (promise) => promise,
    catalogRepository: { getCatalog: async ({ catalogId }) => answers[catalogId] }
  },
  { get: (target, key) => (key in target ? target[key] : () => {}) }
);

async function load(file, name) {
  const source = (await readFile(new URL(file, import.meta.url), "utf8"))
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");
  return new Function(
    "internals",
    "posterGridArtwork",
    "renderPosterGridLogo",
    "posterFallbackAttributes",
    `${source}\nreturn ${name}();`
  )(
    internals,
    (item) => ({ item, shapeClass: "", image: item.poster }),
    () => "",
    () => ""
  );
}

const methods = Object.assign(
  {},
  await load("./searchScreenMethods-01-get-route-state-key.js", "createSearchScreenMethods01"),
  await load("./searchScreenMethods-02-load-discover-rows.js", "createSearchScreenMethods02"),
  await load("./searchScreenMethods-05-ensure-header-visible.js", "createSearchScreenMethods05")
);

const count = (html, text) => html.split(text).length - 1;
const row = { title: "Movies", catalogId: "a", items: [{ id: "tt1", name: "Dune" }] };

function createScreen(searchRows, state = {}) {
  let html = "";
  const header = {
    get nextSibling() {
      return html ? { remove: () => (html = "") } : null;
    }
  };
  const content = {
    querySelector: () => header,
    querySelectorAll: () =>
      Array.from({ length: count(html, "search-skeleton-row") }, () => ({
        remove: () =>
          (html = html.replace(/<section class="search-skeleton-row"[\s\S]*?<\/section>/, ""))
      })),
    insertAdjacentHTML: (_position, value) => (html += value)
  };
  const screen = {
    ...methods,
    searchRows,
    mode: "search",
    query: "abc",
    rows: [],
    loadToken: 1,
    container: { querySelector: (selector) => (selector === ".search-content" ? content : null) },
    isSearchInputEditingActive: () => true,
    buildNavigationModel() {},
    bindActionEvents() {},
    captureLiveViewState() {},
    refreshWatchedTitleIds: async () => {},
    updateResultsView() {
      html = this.renderRows();
    },
    ...state
  };
  html = screen.renderRows();
  return { screen, html: () => html, skeletons: () => count(html, "search-skeleton-row") };
}

test("a pending search shows two skeleton rows and only an answered one says No Results", async () => {
  let answer;
  const { screen, html, skeletons } = createScreen(
    () => new Promise((resolve) => (answer = resolve))
  );
  const done = screen.reloadRows();
  assert.equal(skeletons(), 2);
  assert.doesNotMatch(html(), /No Results|focusable/);
  answer([]);
  await done;
  assert.equal(skeletons(), 0);
  assert.match(html(), /No Results/);
});

test("partial results keep one skeleton row until every catalog has answered", async () => {
  let answer;
  let publish;
  const { screen, html, skeletons } = createScreen((_query, { onRowsPublished }) => {
    publish = onRowsPublished;
    return new Promise((resolve) => (answer = resolve));
  });
  const done = screen.reloadRows();
  publish([row]);
  assert.match(html(), /Dune/);
  assert.equal(skeletons(), 1);
  answer([row]);
  await done;
  assert.equal(skeletons(), 0);
});

test("a new search keeps the previous rows and appends one skeleton row", () => {
  const { screen, html, skeletons } = createScreen(() => new Promise(() => {}), { rows: [row] });
  void screen.reloadRows();
  assert.match(html(), /Dune/);
  assert.equal(skeletons(), 1);
});

test("a failed search removes the skeleton rows", async () => {
  const { screen, skeletons } = createScreen(async () => {
    throw new Error("offline");
  });
  await assert.rejects(screen.reloadRows());
  assert.equal(skeletons(), 0);
});

test("the typing debounce is pending and an undone edit clears it", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { screen, html, skeletons } = createScreen(() => assert.fail("must not search"), {
    mode: "idle",
    query: "a",
    lastSubmittedQuery: "a"
  });
  screen.scheduleSearchFromInput({ value: "ab" });
  assert.equal(skeletons(), 2);
  screen.scheduleSearchFromInput({ value: "a" });
  context.mock.timers.tick(120);
  assert.equal(skeletons(), 0);
  assert.match(html(), /Start Searching/);
});

const failed = { status: "error", message: "<html>500</html>" };
const found = (...items) => ({ status: "success", data: { items } });
const search = async (nextAnswers) => {
  answers = nextAnswers;
  const view = createScreen(methods.searchRows);
  await view.screen.reloadRows();
  return view;
};

test("a failed add-on shows the Android error with Retry, which searches again", async () => {
  const { screen, html } = await search({ a: failed, b: failed });
  assert.match(html(), /Something went wrong\.[\s\S]*data-action="retrySearch"/);
  assert.doesNotMatch(html(), /No Results|500/);

  answers = { a: found({ id: "tt1", name: "Dune" }) };
  await screen.retrySearch();
  assert.match(html(), /Dune/);
  assert.equal(screen.searchError, "");
});

test("the error follows Android: only a failure before the first answer, and never over rows", async () => {
  assert.match((await search({ a: failed, b: found() })).html(), /retrySearch/);
  assert.match((await search({ a: found(), b: failed })).html(), /No Results/);
  const { html } = await search({ a: failed, b: found({ id: "tt1", name: "Dune" }) });
  assert.match(html(), /Dune/);
  assert.doesNotMatch(html(), /retrySearch/);
});

test("without searchable catalogs the search says so", async () => {
  assert.match((await search({})).html(), /No searchable catalogs found[\s\S]*retrySearch/);
});
