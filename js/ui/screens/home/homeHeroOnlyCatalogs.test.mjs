import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { selectHeroOnlyCatalogDescriptors } from "../../../core/addons/homeCatalogs.js";

const descriptor = (catalogId, addonBaseUrl = "https://a") => ({
  addonBaseUrl,
  addonId: "a",
  type: "movie",
  catalogId
});

test("only selected catalogs missing from the Home rows are requested for the hero", () => {
  const [shown, hidden, other] = ["shown", "hidden", "other"].map((id) => descriptor(id));
  const all = [shown, hidden, other, descriptor("hidden", "https://b")];
  assert.deepEqual(
    selectHeroOnlyCatalogDescriptors(all, [shown], ["a_movie_shown", "a_movie_hidden"]),
    [hidden]
  );
  assert.deepEqual(selectHeroOnlyCatalogDescriptors(all, [shown], []), []);
});

const source = (
  await readFile(
    new URL("./homeScreenMethods-27-enrich-continue-watching.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");
let normalizedCount = 0;
const factory = source.match(/function (createHomeScreenMethods\w+)/)[1];
const methods = new Function("internals", `${source}\nreturn ${factory}();`)({
  normalizeHomeRowItem: (_row, item) => {
    normalizedCount += 1;
    return item;
  }
});
const row = (key, count = 6) => ({
  homeCatalogKey: key,
  result: {
    data: { items: Array.from({ length: count }, (_, index) => ({ id: `${key}${index}` })) }
  }
});
const candidates = (rows, heroOnlyRows, heroCatalogKeys) =>
  methods.collectHeroCandidates
    .call({ heroOnlyRows, layoutPrefs: { heroCatalogKeys } }, rows)
    .map((item) => item.id);

test("a hidden catalog feeds the hero after the visible ones", () => {
  assert.deepEqual(candidates([row("v", 2), row("x")], [row("h", 2)], ["v", "h"]), [
    "v0",
    "v1",
    "h0",
    "h1"
  ]);
  assert.deepEqual(candidates([row("v", 2)], [row("h", 2)], []), ["v0", "v1"]);
});

test("a hidden catalog keeps its share when several visible ones are selected", () => {
  const ids = candidates([row("a"), row("b"), row("c")], [row("h")], ["a", "b", "c", "h"]);
  assert.equal(ids.length, 10);
  assert.ok(ids.includes("h0"));
});

test("rows after the tenth distinct title are not read", () => {
  const first = row("a", 4);
  const mixed = {
    result: { data: { items: [{ id: "a0" }, { id: "" }, { id: "b0" }, { id: "b1" }] } }
  };
  const rows = [
    first,
    mixed,
    row("c"),
    ...Array.from({ length: 37 }, (_, index) => row(`x${index}_`))
  ];
  normalizedCount = 0;
  assert.deepEqual(candidates(rows, [], []), [
    "a0",
    "a1",
    "a2",
    "a3",
    "b0",
    "b1",
    "c0",
    "c1",
    "c2",
    "c3"
  ]);
  assert.equal(normalizedCount, 12);
});

test("no other title stands in while the selected hero catalog loads", () => {
  assert.equal(methods.pickHeroItem.call({ heroOnlyLoading: true }, [row("v")]), null);
  assert.equal(methods.pickHeroItem.call({ heroOnlyLoading: false }, [row("v")]).id, "v0");
});
