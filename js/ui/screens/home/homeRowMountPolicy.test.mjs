import assert from "node:assert/strict";
import { test } from "node:test";

import {
  advanceHomeRowMountCap,
  clampHomeRowMountCap,
  findHomeRowIndex,
  getHomeRowMountPolicy
} from "./homeRowMountPolicy.js";

const MODERN_TV = Object.freeze({
  isTvRuntime: true,
  isLegacyTvRuntime: false,
  isPerformanceConstrained: false
});
const LEGACY_TV = Object.freeze({
  isTvRuntime: true,
  isLegacyTvRuntime: true,
  isPerformanceConstrained: true
});

test("modern TVs with content-visibility are left untouched", () => {
  assert.deepEqual(
    getHomeRowMountPolicy({
      profile: MODERN_TV,
      deviceMemory: 4,
      supportsContentVisibility: true
    }),
    { enabled: false, initialRows: 0, batchRows: 0 }
  );
});

test("webOS 6 without content-visibility stages the first mount", () => {
  assert.deepEqual(
    getHomeRowMountPolicy({
      profile: LEGACY_TV,
      deviceMemory: 1,
      supportsContentVisibility: false
    }),
    { enabled: true, initialRows: 8, batchRows: 4 }
  );
});

test("a modern 1 GB set stages too, with the constrained batch", () => {
  assert.deepEqual(
    getHomeRowMountPolicy({
      profile: MODERN_TV,
      deviceMemory: 1,
      supportsContentVisibility: true
    }),
    { enabled: true, initialRows: 12, batchRows: 6 }
  );
});

test("a non-TV runtime is never staged", () => {
  assert.equal(
    getHomeRowMountPolicy({
      profile: { isTvRuntime: false },
      deviceMemory: 1,
      supportsContentVisibility: false
    }).enabled,
    false
  );
});

test("the cap starts at the initial rows and covers a restored focus row", () => {
  const rows = Array.from({ length: 90 }, (_, index) => ({ homeCatalogKey: `row-${index}` }));
  assert.equal(clampHomeRowMountCap({ current: 0, total: 90, initialRows: 8 }), 8);
  assert.equal(
    clampHomeRowMountCap({
      current: 0,
      total: 90,
      initialRows: 8,
      focusRowIndex: findHomeRowIndex(rows, "row-40")
    }),
    43
  );
  assert.equal(
    clampHomeRowMountCap({ current: 20, total: 90, initialRows: 8, focusRowIndex: 10 }),
    20
  );
  assert.equal(clampHomeRowMountCap({ current: 0, total: 4, initialRows: 8 }), 4);
});

test("the cap advances in bounded batches and never exceeds the rows", () => {
  assert.equal(advanceHomeRowMountCap({ current: 0, total: 90, batchRows: 4 }), 4);
  assert.equal(advanceHomeRowMountCap({ current: 8, total: 90, batchRows: 4 }), 12);
  assert.equal(advanceHomeRowMountCap({ current: 88, total: 90, batchRows: 4 }), 90);
  assert.equal(advanceHomeRowMountCap({ current: 90, total: 90, batchRows: 4 }), 90);
});

test("findHomeRowIndex ignores missing keys and non-catalog rows", () => {
  assert.equal(findHomeRowIndex([], "row-1"), -1);
  assert.equal(findHomeRowIndex([{ homeCatalogKey: "row-1" }], ""), -1);
  assert.equal(findHomeRowIndex([{ homeCatalogKey: "row-1" }], "continue_watching"), -1);
});
