import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

storage.set(
  "libraryBadgeIndex",
  JSON.stringify({
    1: {
      version: 1,
      savedAt: Date.now(),
      ids: ["movie\u0000tt1", "series\u0000tt2", "series\u0000tmdb:55"]
    }
  })
);

const { isItemInLibrary } = await import("./libraryBadgeIndex.js");
const { LayoutPreferences } = await import("../../data/local/layoutPreferences.js");
const { renderTitleStatusBadge, buildWatchedTitleIdSet } =
  await import("../../ui/components/watchedTitleBadge.js");

test("library identities are matched per media type", () => {
  assert.equal(isItemInLibrary({ id: "tt1", type: "movie" }), true);
  assert.equal(isItemInLibrary({ id: "tt2", type: "series" }), true);
  assert.equal(isItemInLibrary({ id: "tmdb:55", type: "tv" }), true);
  assert.equal(isItemInLibrary({ id: "tt2", type: "movie" }), false);
  assert.equal(isItemInLibrary({ id: "tt3", type: "movie" }), false);
});

test("the watched check wins over the library bookmark", () => {
  const watched = buildWatchedTitleIdSet([{ id: "tt1", contentId: "tt1", type: "movie" }]);
  assert.match(
    renderTitleStatusBadge({ id: "tt1", type: "movie" }, watched),
    /title-watched-badge/
  );
  assert.match(
    renderTitleStatusBadge({ id: "tt2", type: "series" }, watched),
    /title-library-badge/
  );
  assert.equal(renderTitleStatusBadge({ id: "tt3", type: "movie" }, watched), "");
});

test("a setting passed by the caller is used without reading the preferences again", (t) => {
  const get = t.mock.method(LayoutPreferences, "get");
  const item = { id: "tt2", type: "series" };
  assert.match(renderTitleStatusBadge(item, null, true), /title-library-badge/);
  assert.equal(renderTitleStatusBadge(item, null, false), "");
  assert.equal(get.mock.callCount(), 0);
  assert.match(renderTitleStatusBadge(item), /title-library-badge/);
  assert.equal(get.mock.callCount(), 1, "other screens still read the current setting");
});
