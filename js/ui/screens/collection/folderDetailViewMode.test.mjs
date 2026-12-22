import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { roundRobinMerge } from "./folderDetailScreenHelpers-02-build-fallback-streaming-sources.js";

const strip = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");
const source = strip(
  await readFile(
    new URL("./folderDetailScreenMethods-01-get-route-state-key.js", import.meta.url),
    "utf8"
  )
);

function createApi(known = {}) {
  const internals = new Proxy(known, { get: (target, key) => target[key] || (() => "") });
  return new Function("internals", `${source}\nreturn createFolderDetailScreenMethods01();`)(
    internals
  );
}

async function view(viewMode, homeLayout) {
  globalThis.document = { getElementById: () => ({}) };
  const screen = Object.assign(
    createApi({
      Router: { getCurrent: () => "other" },
      ScreenUtils: { show() {} },
      LayoutPreferences: { get: () => ({ homeLayout, focusedPosterBackdropExpandEnabled: true }) },
      CollectionsStore: { get: () => [{ id: "c", viewMode, folders: [{ id: "f" }] }] },
      HomeScreen: { ensureDelegatedEventsBound() {} },
      addonRepository: { getInstalledAddons: async () => [] },
      watchedItemsRepository: { getAll: async () => [] }
    }),
    { layoutMode: "", renderLoading() {} }
  );
  await screen.mount({ collectionId: "c", folderId: "f" });
  return [
    screen.useHomeFollowLayout ? screen.layoutMode : "tabs",
    screen.layoutPrefs.focusedPosterBackdropExpandEnabled
  ];
}

test("the folder page follows the collection's view, as on Android", async () => {
  for (const home of ["modern", "classic", "grid"]) {
    assert.equal((await view("TABBED_GRID", home))[0], "tabs", home);
    assert.deepEqual(await view("ROWS", home), ["classic", false], home);
  }
  assert.deepEqual(await view("FOLLOW_LAYOUT", "modern"), ["modern", true]);
  assert.deepEqual(await view("FOLLOW_LAYOUT", "classic"), ["classic", true]);
  assert.equal((await view("FOLLOW_LAYOUT", "grid"))[0], "tabs");
});

test("the All tab only adds titles, and once every source is in", () => {
  const screen = createApi({ roundRobinMerge });
  const items = (...ids) => ids.map((id) => ({ id, type: "movie" }));
  const ids = () => screen.tabs[0].items.map((item) => item.id).join();
  screen.tabs = [
    { isAllTab: true, items: [], loading: true },
    { items: [], loading: true },
    { items: items("b1", "b2"), loading: false }
  ];
  screen.rebuildAllTab();
  assert.equal(ids(), "b1,b2");
  screen.tabs.push({ items: items("c1"), loading: false });
  screen.rebuildAllTab();
  assert.equal(ids(), "b1,b2");
  screen.tabs[1] = { items: items("a1", "b2"), loading: false, hasMore: true };
  screen.rebuildAllTab();
  assert.equal(ids(), "b1,b2,a1,c1");
  assert.equal(screen.tabs[0].hasMore, true);
  assert.equal(screen.tabs[0].loading, false);
});
