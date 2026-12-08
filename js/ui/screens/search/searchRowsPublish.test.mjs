import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Android SearchViewModel publishes catalog rows on every response: the first
// immediately, the rest folded together while responses are still pending.
// The Smart TV worker pool must not hold every later row until the last
// catalog finishes or times out (issue #2091).

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function loadMethods02(internals) {
  const source = readFileSync(
    path.join(ROOT, "js/ui/screens/search/searchScreenMethods-02-load-discover-rows.js"),
    "utf8"
  )
    .replace(/^import .*$/gm, "")
    .replace(/^export function/m, "function");
  const timers = new Map();
  let nextTimerId = 0;
  const sandbox = {
    internals,
    console: { warn() {} },
    set: new Set(),
    Set,
    Promise,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Math,
    setTimeout(callback) {
      const id = ++nextTimerId;
      timers.set(id, callback);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    AbortController: class {
      constructor() {
        this.signal = { aborted: false };
      }

      abort() {
        this.signal.aborted = true;
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(`${source}; globalThis.__factory = createSearchScreenMethods02;`, sandbox);
  const methods = sandbox.__factory();
  return {
    methods,
    flushTimers() {
      const pending = Array.from(timers.values());
      timers.clear();
      pending.forEach((callback) => callback());
    },
    timerCount: () => timers.size
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function success(items) {
  return { status: "success", data: { items } };
}

function makeCatalog(id, name) {
  return { id, name, apiType: "movie", extra: [{ name: "search" }] };
}

function makeInternals(catalogs, requests, timers) {
  return {
    SEARCH_ROW_PUBLISH_THROTTLE_MS: 250,
    addonRepository: {
      async getInstalledAddons() {
        return [
          {
            id: "addon",
            baseUrl: "https://addon.example",
            displayName: "Addon",
            catalogs
          }
        ];
      }
    },
    catalogRepository: {
      getCatalog({ catalogId }) {
        return requests[catalogId].promise;
      }
    },
    buildSearchTargets(addons) {
      return addons.flatMap((addon) =>
        addon.catalogs.map((catalog) => ({
          addonBaseUrl: addon.baseUrl,
          addonId: addon.id,
          addonName: addon.displayName,
          catalogId: catalog.id,
          catalogName: catalog.name,
          type: catalog.apiType,
          supportsSkip: false,
          skipStep: 100
        }))
      );
    },
    buildSearchScheduleIndices(targets) {
      return targets.map((_, index) => index);
    },
    getSearchResultsPerRow() {
      return 10;
    },
    getSearchCatalogBatchSize() {
      return 3;
    },
    getSearchCatalogTimeoutMs() {
      return 6500;
    },
    withTimeout(promise) {
      return promise;
    },
    filterReleasedItems(items) {
      return items;
    },
    formatCatalogRowTitle(name) {
      return name;
    },
    timers
  };
}

async function tick() {
  await new Promise((resolve) => setImmediate(resolve));
}

test("searchRows publishes the first row immediately and later rows as they arrive", async () => {
  const catalogs = [makeCatalog("a", "A"), makeCatalog("b", "B"), makeCatalog("c", "C")];
  const requests = { a: deferred(), b: deferred(), c: deferred() };
  const harness = loadMethods02(makeInternals(catalogs, requests));
  const published = [];
  const screen = { loadToken: 1, layoutPrefs: {} };

  const resultPromise = harness.methods.searchRows.call(screen, "query", {
    token: 1,
    onRowsPublished: (rows) => published.push(rows.map((row) => row.catalogId))
  });
  await tick();

  // A slow first catalog must not hold the rows other catalogs already returned.
  requests.b.resolve(success([{ id: "b1", name: "B one" }]));
  await tick();
  assert.deepEqual(published, [["b"]]);

  requests.a.resolve(success([{ id: "a1", name: "A one" }]));
  await tick();
  assert.deepEqual(published, [["b"]], "later rows wait for the coalescing paint");
  assert.equal(harness.timerCount(), 1);
  harness.flushTimers();
  assert.deepEqual(published, [["b"], ["a", "b"]], "rows keep the addon manifest order");

  requests.c.resolve(success([{ id: "c1", name: "C one" }]));
  await tick();
  const rows = await resultPromise;
  assert.deepEqual(
    rows.map((row) => row.catalogId),
    ["a", "b", "c"]
  );
});

test("searchRows drops pending publishes when the search token is replaced", async () => {
  const catalogs = [makeCatalog("a", "A"), makeCatalog("b", "B")];
  const requests = { a: deferred(), b: deferred() };
  const harness = loadMethods02(makeInternals(catalogs, requests));
  const published = [];
  const screen = { loadToken: 1, layoutPrefs: {} };

  const resultPromise = harness.methods.searchRows.call(screen, "query", {
    token: 1,
    onRowsPublished: (rows) => published.push(rows.map((row) => row.catalogId))
  });
  await tick();

  screen.loadToken = 2;
  requests.a.resolve(success([{ id: "a1", name: "A one" }]));
  requests.b.resolve(success([{ id: "b1", name: "B one" }]));
  await tick();
  harness.flushTimers();

  assert.deepEqual(published, [], "a superseded search must not repaint the screen");
  await resultPromise;
});
