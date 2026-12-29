import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.HTMLElement = class HTMLElement {};
const classList = { add() {}, remove() {}, toggle: () => false, contains: () => false };
globalThis.document = {
  documentElement: { dataset: {}, style: { setProperty() {} }, classList },
  body: { classList },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {}
};
globalThis.window = { addEventListener() {}, removeEventListener() {} };

const { Router } = await import("../../navigation/routerState.js");
const { catalogRepository } = await import("../../../data/repository/catalogRepository.js");
const { DiscoverScreen } = await import("./discoverScreen.js");

Router.getCurrent = () => "";

function createScreen() {
  const draws = [];
  return {
    ...DiscoverScreen,
    draws,
    container: null,
    loadToken: 1,
    selectedGenre: "Drama",
    selectedCatalogKey: "top",
    catalogOptions: [{ key: "top", type: "movie" }],
    items: [{ id: "old", type: "movie" }],
    watchedTitleIds: new Set(),
    refreshWatchedTitleIds: async () => {},
    updateRenderedDiscoverResults() {
      draws.push(this.renderDiscoverCards() + this.renderDiscoverLoadingMarkup());
    }
  };
}

for (const [name, result, expected] of [
  ["fails", { status: "error" }, /No content found/],
  ["is empty", { status: "success", data: { items: [] } }, /No content found/],
  [
    "answers",
    { status: "success", data: { items: [{ id: "new", type: "movie" }] } },
    /data-item-id="new"/
  ]
]) {
  test(`changing the genre removes the old posters when the add-on ${name}`, async (t) => {
    t.mock.method(catalogRepository, "getCatalog", async () => result);
    const screen = createScreen();
    screen.setPickerValue("genre", "Comedy");
    assert.equal(screen.draws.length, 1);
    assert.match(screen.draws[0], /seeall-loading/);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(screen.draws.length, 2);
    assert.match(screen.draws[1], expected);
    assert.doesNotMatch(screen.draws.join(""), /data-item-id="old"/);
  });
}

test("a catalog is requested when none is selected", () => {
  const screen = { ...createScreen(), items: [], catalogOptions: [], loading: false };
  assert.match(screen.renderDiscoverLoadingMarkup(), /Select a catalog/);
});

test("a screen left before its first page loads it again on return", () => {
  const screen = createScreen();
  screen.hydrateFromRouteState({ items: [], hasMore: true });
  assert.equal(screen.loading, true);
  screen.hydrateFromRouteState({ items: [], hasMore: false });
  assert.equal(screen.loading, false);
});

for (const [kind, value] of [
  ["type", "series"],
  ["catalog", "new"]
]) {
  test(`changing the ${kind} goes back to the default genre`, (t) => {
    const getCatalog = t.mock.method(catalogRepository, "getCatalog", async () => ({
      status: "error"
    }));
    const extra = [{ name: "genre", options: ["Drama"] }];
    const catalogs = [
      { key: "top", type: "movie", extra },
      { key: "new", type: "movie", extra },
      { key: "shows", type: "series", extra }
    ];
    const screen = { ...createScreen(), catalogs, selectedType: "movie" };
    screen.updateCatalogOptions();
    assert.equal(screen.selectedGenre, "Drama");
    screen.setPickerValue(kind, value);
    assert.equal(screen.selectedGenre, "Default");
    assert.deepEqual(getCatalog.mock.calls[0].arguments[0].extraArgs, {});
  });
}

test("the line under the title shows add-on, type and genre", () => {
  const screen = createScreen();
  const catalog = { addonName: "Test", type: "movie" };
  assert.equal(screen.getDiscoverContextLabel(catalog), "Test • Movie • Drama");
  screen.selectedGenre = "Default";
  assert.equal(screen.getDiscoverContextLabel(catalog), "Test • Movie");
  screen.layoutPrefs = { catalogTypeSuffixEnabled: false };
  assert.equal(screen.getDiscoverContextLabel(catalog), "Test");
  assert.equal(screen.getDiscoverContextLabel(null), "");
});
