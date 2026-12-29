import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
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

const { CatalogSeeAllScreen } = await import("../screens/catalog/catalogSeeAllScreen.js");
const { SearchScreen } = await import("../screens/search/searchScreen.js");
const { DiscoverScreen } = await import("../screens/search/discoverScreen.js");
const { FolderDetailScreen } = await import("../screens/collection/folderDetailScreen.js");

const screens = { CatalogSeeAllScreen, SearchScreen, DiscoverScreen, FolderDetailScreen };

for (const [name, screen] of Object.entries(screens)) {
  test(`${name} lets go of its cards on cleanup and keeps the position to restore`, () => {
    const card = {};
    const instance = Object.assign(Object.create(screen), {
      container: null,
      useHomeFollowLayout: false,
      navModel: { header: [card], rows: [[card]], recentClear: card },
      lastFocusedKey: "movie:tt91",
      savedScrollTop: 1200
    });
    instance.cleanup();
    assert.equal(
      Object.values(instance.navModel || {})
        .flat(2)
        .includes(card),
      false
    );
    assert.equal(instance.lastFocusedKey, "movie:tt91");
    assert.equal(instance.savedScrollTop, 1200);
  });
}
