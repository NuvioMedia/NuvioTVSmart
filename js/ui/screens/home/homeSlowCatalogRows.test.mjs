import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { compactHomeCatalogRows } from "../../../data/local/homeCatalogSnapshotStore.js";

const source = (
  await readFile(new URL("./homeScreenMethods-22-pick-initial-hero.js", import.meta.url), "utf8")
)
  .replace(/^import [\s\S]*?;$/gm, "")
  .replace(/^export /gm, "");

const catalog = {
  addonBaseUrl: "https://a.example",
  addonId: "a",
  catalogId: "top",
  catalogName: "Top",
  type: "movie"
};
const success = (id) => ({ status: "success", data: { items: [{ id }], hasMore: true } });
const shownRow = {
  ...catalog,
  homeCatalogKey: "a:movie:top",
  loadingItems: null,
  result: success("old")
};

function createScreen(rows, getCatalog) {
  const internals = {
    Router: { getCurrent: () => "home" },
    catalogRepository: { getCatalog },
    HomeCatalogStore: { ensureOrderKeys: (keys) => keys, get: () => ({}) },
    buildModernRowKey: () => "row",
    buildCatalogDisableKey: () => "disable",
    buildCatalogOrderKey: (addonId, type, id) => `${addonId}:${type}:${id}`,
    uniqueById: (items) => items,
    withTimeout: (promise) => promise,
    buildCatalogLoadingItems: () => [{ id: "placeholder" }]
  };
  const methods = new Function("internals", `${source}\nreturn createHomeScreenMethods22();`)(
    internals
  );
  return Object.assign(methods, {
    rows,
    homeLoadToken: 1,
    heroItem: {},
    getLoadingRowItemCount: () => 1,
    getDeferredCatalogBatchSize: () => 4,
    collectHeroCandidates: () => [],
    requestBackgroundRender() {}
  });
}

test("a failed catalog keeps the row on screen and is still retried", async () => {
  let response = { status: "error" };
  let requests = 0;
  const screen = createScreen([shownRow], async () => {
    requests += 1;
    return response;
  });
  const published = [];
  screen.rows = await screen.fetchCatalogRows([catalog], {
    allowLoading: true,
    onRow: (row) => published.push(row)
  });
  assert.equal(published[0].result, shownRow.result);
  assert.equal(screen.rows[0].result, shownRow.result);

  const [saved] = compactHomeCatalogRows(screen.rows);
  assert.equal(saved.result.data.items[0].id, "old");
  assert.equal("retryPending" in saved, false);

  response = success("new");
  screen.retryPendingCatalogRows();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(screen.rows[0].result.data.items[0].id, "new");

  screen.retryPendingCatalogRows();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests, 2, "a refreshed row is not requested again");
});

test("a failed catalog with nothing on screen, or from another add-on URL, still shows placeholders", async () => {
  for (const rows of [[], [{ ...shownRow, addonBaseUrl: "https://b.example" }]]) {
    const screen = createScreen(rows, async () => ({ status: "error" }));
    const [row] = await screen.fetchCatalogRows([catalog], { allowLoading: true });
    assert.equal(row.result.status, "loading");
    assert.equal(row.loadingItems.length, 1);
  }
});

for (const answersBeforeReturn of [true, false]) {
  test(`a retry left behind by opening a title does not block the next one (add-on answers ${answersBeforeReturn ? "before" : "after"} the return)`, async () => {
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    const loading = { ...shownRow, result: { status: "loading" } };
    let answer;
    let requests = 0;
    const response = new Promise((resolve) => {
      answer = resolve;
    });
    const screen = createScreen([loading], () => {
      requests += 1;
      return response;
    });

    screen.retryPendingCatalogRows();
    screen.homeLoadToken += 1; // cleanup when the title opens
    if (answersBeforeReturn) {
      answer(success("new"));
      await settle();
      assert.equal(screen.rows[0].result.status, "loading");
    }

    screen.homeLoadToken += 1; // mount when Home comes back
    screen.retryPendingCatalogRows();
    screen.retryPendingCatalogRows();
    assert.equal(requests, 2, "only one retry runs for the current load");
    answer(success("new"));
    await settle();
    assert.equal(screen.rows[0].result.data.items[0].id, "new");
  });
}

test("rows that fail while another retry is running are retried when it ends", async () => {
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const loadingRow = (id) => ({
    ...catalog,
    catalogId: id,
    homeCatalogKey: `a:movie:${id}`,
    result: { status: "loading" }
  });
  const requests = [];
  let answerFirst;
  const screen = createScreen([loadingRow("first")], ({ catalogId }) => {
    requests.push(catalogId);
    return catalogId === "first"
      ? new Promise((resolve) => {
          answerFirst = resolve;
        })
      : Promise.resolve({ status: "error" });
  });

  screen.retryPendingCatalogRows();
  screen.rows = [...screen.rows, loadingRow("deferred")];
  screen.retryPendingCatalogRows();
  screen.retryPendingCatalogRows();
  assert.deepEqual(requests, ["first"]);

  answerFirst(success("new"));
  await settle();
  await settle();
  assert.equal(screen.rows[0].result.data.items[0].id, "new");
  assert.deepEqual(
    requests,
    ["first", "deferred"],
    "a row that keeps failing is not requested in a loop"
  );
});

test("a retry waiting for the running one is dropped when a title opens", async () => {
  let requests = 0;
  let answer;
  const screen = createScreen([{ ...shownRow, result: { status: "loading" } }], () => {
    requests += 1;
    return new Promise((resolve) => {
      answer = resolve;
    });
  });
  screen.retryPendingCatalogRows();
  screen.retryPendingCatalogRows();
  screen.homeLoadToken += 1;
  answer(success("new"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests, 1);
});
