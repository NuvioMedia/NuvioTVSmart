import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const { createHomeRowCompletionMethods, selectCompactHomeRowKeys } =
  await import("./homeRowCompletion.js");

const rows = Array.from({ length: 12 }, (_, i) => ({
  homeCatalogKey: `row-${i}`,
  result: { data: { items: [{}] } }
}));

test("only rows away from the start and the focus are left compact", () => {
  assert.deepEqual(
    [...selectCompactHomeRowKeys(rows, "", new Set())],
    rows.slice(3).map((row) => row.homeCatalogKey)
  );
  const focused = selectCompactHomeRowKeys(rows, "row-7", new Set());
  assert.deepEqual([...focused], ["row-3", "row-4", "row-10", "row-11"]);
});

test("a completed row never goes back to compact", () => {
  assert.equal(selectCompactHomeRowKeys(rows, "", new Set(["row-9"])).has("row-9"), false);
});

test("empty catalogs do not use up the rows that start complete", () => {
  const list = rows.map((row, i) => (i < 2 ? { ...row, result: { data: { items: [] } } } : row));
  const compact = selectCompactHomeRowKeys(list, "", new Set());
  assert.deepEqual([...compact][0], "row-5");
});

test("rows that land in a new load are not lost with the timer of the previous one", async () => {
  const published = [];
  const screen = {
    ...createHomeRowCompletionMethods({ isHomeActive: () => true }),
    rows,
    homeLoadToken: 1
  };
  screen.queueLandedHomeRow(rows[8], () => published.push("old"));
  screen.homeLoadToken = 2;
  screen.queueLandedHomeRow(rows[9], (landed) => published.push(...landed.keys()));
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.deepEqual(published, ["row-9"]);
});
