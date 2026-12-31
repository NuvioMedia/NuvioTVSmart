import assert from "node:assert/strict";
import test from "node:test";
import { createMetaDetailsScreenMethods01 } from "./metaDetailsScreenMethods-01-get-route-state-key.js";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

// What Detail saves once loadDetail has replaced "tmdb:603" by the IMDb id.
const saved = {
  ...createMetaDetailsScreenMethods01(),
  params: { itemId: "tt1", originalItemId: "tmdb:603", itemType: "movie" },
  meta: { id: "tt1", name: "One" },
  captureDetailFocus: () => ({ action: "openCastDetail", index: 3 })
}.captureRouteState();

test("Back restores a title that was opened by a TMDB id", () => {
  const screen = createMetaDetailsScreenMethods01();
  assert.equal(
    screen.hydrateFromRouteState(saved, { itemId: "tmdb:603", itemType: "movie" }),
    true
  );
  assert.deepEqual(screen.params, {
    itemId: "tt1",
    originalItemId: "tmdb:603",
    itemType: "movie"
  });
  assert.equal(screen.meta.name, "One");
  assert.deepEqual(screen.pendingFocusRestore, { action: "openCastDetail", index: 3 });
});

test("the saved page of another title is not restored", () => {
  for (const itemId of ["tmdb:604", "tt2", ""]) {
    const screen = createMetaDetailsScreenMethods01();
    assert.equal(screen.hydrateFromRouteState(saved, { itemId, itemType: "movie" }), false);
    assert.equal(screen.params, undefined);
  }
});
