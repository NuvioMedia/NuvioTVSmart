import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const searchSource = await readFile(new URL("./searchScreen.js", import.meta.url), "utf8");
const buildRowStateKey = vm.runInContext(
  `${searchSource.match(/function buildRowStateKey\(row = \{\}, rowIndex = 0\) \{[\s\S]*?\n\}/)[0]}; buildRowStateKey`,
  vm.createContext({})
);

async function createMethods(navigations) {
  const fixtures = {
    Router: { navigate: (route, params) => navigations.push({ route, params }) },
    buildRowStateKey
  };
  const context = vm.createContext({ fixtures, Array, Number, String, Boolean, Math, Object });
  const source = await readFile(
    new URL("./searchScreenMethods-06-activate-action-node.js", import.meta.url),
    "utf8"
  );
  vm.runInContext(
    source
      .replace(/^import \* as internals from .*;$/m, "var internals = fixtures;")
      .replace(/^import .*;$/gm, "")
      .replace("export function", "function"),
    context
  );
  return vm.runInContext("createSearchScreenMethods06()", context);
}

function makeRow(addon, catalogId, count, nextSkip) {
  const items = Array.from({ length: count }, (_, index) => ({ id: `${catalogId}-${index}` }));
  return {
    title: `${catalogId} - Movie`,
    type: "movie",
    addonBaseUrl: `https://${addon}.example`,
    addonId: addon,
    addonName: addon,
    catalogId,
    catalogName: catalogId,
    nextSkip,
    hasMore: true,
    initialItems: items,
    supportsSkip: true,
    extraArgs: { search: "dune" },
    skipStep: 100,
    items: items.slice(0, 15)
  };
}

function seeAllDataset(row, rowIndex) {
  return {
    addonBaseUrl: row.addonBaseUrl,
    addonId: row.addonId,
    addonName: row.addonName,
    catalogId: row.catalogId,
    catalogName: row.catalogName,
    catalogType: row.type,
    rowIndex: String(rowIndex),
    rowKey: buildRowStateKey(row, rowIndex)
  };
}

test("See All opens its own row after an earlier row is inserted above it", async () => {
  const navigations = [];
  const methods = await createMethods(navigations);
  const rowA = makeRow("addon-a", "search-a", 20, 20);
  const rowC = makeRow("addon-c", "search-c", 30, 30);

  // Row C finished first and was rendered at index 0. Row A finished later and
  // was inserted above it, while C's existing card kept data-row-index="0".
  const node = { dataset: seeAllDataset(rowC, 0) };
  const screen = { ...methods, rows: [rowA, rowC] };

  screen.openCatalogSeeAllFromNode(node);

  assert.equal(navigations.length, 1);
  const { route, params } = navigations[0];
  assert.equal(route, "catalogSeeAll");
  assert.equal(params.catalogId, "search-c");
  assert.equal(params.initialItems, rowC.initialItems);
  assert.equal(params.initialNextSkip, 30);
});

test("See All falls back to the row index when the card has no row key", async () => {
  const navigations = [];
  const methods = await createMethods(navigations);
  const rowA = makeRow("addon-a", "search-a", 20, 20);
  const rowC = makeRow("addon-c", "search-c", 30, 30);
  const dataset = seeAllDataset(rowC, 1);
  delete dataset.rowKey;
  const screen = { ...methods, rows: [rowA, rowC] };

  screen.openCatalogSeeAllFromNode({ dataset });

  assert.equal(navigations[0].params.initialItems, rowC.initialItems);
});
