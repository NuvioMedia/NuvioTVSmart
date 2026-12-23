import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null };
const { registerLayoutActions } = await import("./settingsLayoutActions.js");
const { SettingsScreen, I18n, LayoutPreferences } = await import("./settingsScreen.js");
const { CollectionsStore } = await import("../../../data/local/collectionsStore.js");

function openHeroCatalogs(t, { catalogs, collections = [], heroCatalogKeys = [], ...homeCatalog }) {
  t.mock.method(I18n, "t", (key) => key);
  t.mock.method(CollectionsStore, "get", () => collections);
  const screen = { ...SettingsScreen, actionMap: new Map() };
  registerLayoutActions.call(screen, {
    addons: [{ id: "demo", catalogs }],
    homeCatalog,
    layout: { heroCatalogKeys }
  });
  screen.actionMap.get("layout:heroCatalogs")();
  return screen;
}

test("Hero Catalogs keeps same-name catalogs distinct and saves their keys", async (t) => {
  const movie = "demo_movie_list.42";
  const series = "demo_series_list.42";
  const screen = openHeroCatalogs(t, {
    order: [series, movie, series, "hidden"],
    disabled: ["hidden"],
    heroCatalogKeys: [series],
    catalogs: [
      { id: "list.42", apiType: "movie", name: "Favorites" },
      { id: "list.42", apiType: "series", name: "Favorites" },
      { id: "extra", apiType: "movie", name: "Extra" }
    ]
  });
  assert.deepEqual(screen.optionDialog.options, [
    { id: series, label: "Favorites" },
    { id: movie, label: "Favorites" }
  ]);
  assert.deepEqual(screen.optionDialog.selectedIds, new Set([series]));
  const set = t.mock.method(LayoutPreferences, "set", () => {});
  screen.dialogFocusIndex = 1;
  await screen.activateFocused();
  assert.deepEqual(set.mock.calls[0].arguments, [{ heroCatalogKeys: [series, movie] }]);
});

test("Hero Catalogs respects custom titles, pinned collections and missing names", (t) => {
  const screen = openHeroCatalogs(t, {
    order: ["demo_movie_top", "collection_Shorts", "collection_b", "old::List", "demo_movie_42"],
    customTitles: { demo_movie_top: "My movies", collection_b: "My picks" },
    catalogs: [
      { id: "top", apiType: "movie", name: "Top" },
      { id: "42", apiType: "movie", name: "42" }
    ],
    collections: [
      { id: "Shorts", title: "Shorts", pinToTop: true },
      { id: "b", title: "Original" }
    ]
  });
  assert.deepEqual(screen.optionDialog.options, [
    { id: "demo_movie_top", label: "My movies" },
    { id: "collection_Shorts", label: "Shorts" },
    { id: "collection_b", label: "My picks" },
    { id: "old::List", label: "List" },
    { id: "demo_movie_42", label: "demo_movie_42" }
  ]);
});
