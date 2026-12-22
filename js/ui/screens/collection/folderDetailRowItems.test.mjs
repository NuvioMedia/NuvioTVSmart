import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const strip = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");
const source = strip(
  await readFile(
    new URL("./folderDetailScreenMethods-04-load-more-follow-layout-row.js", import.meta.url),
    "utf8"
  )
);
const page = (start, count) =>
  Array.from({ length: count }, (_, index) => ({ id: `t${start + index}`, type: "movie" }));

function setup({ loaded, mounted, hasMore, layoutMode = "modern" }) {
  const requests = [];
  const cards = page(0, mounted).map((item) => item.id);
  const track = {
    isConnected: true,
    querySelectorAll: () => cards,
    querySelector: () => null,
    insertBefore: ({ children }) => cards.push(...children)
  };
  const known = {
    Router: { getCurrent: () => "folderDetail" },
    ScreenUtils: { indexFocusables() {} },
    HomeScreen: { buildNavigationModel() {} },
    LayoutPreferences: { get: () => ({}) },
    createPosterCardMarkup: (item, _row, index) => `${item.id}@${index} `,
    fetchSourceItems: async (_source, _page, skip) => {
      requests.push(skip);
      return { items: page(skip, 100), hasMore: false, nextSkip: skip + 100 };
    }
  };
  const document = {
    createRange: () => ({
      createContextualFragment: (markup) => ({ children: markup.trim().split(" ") })
    })
  };
  const api = new Function(
    "internals",
    "registerHomeDomNodes",
    "document",
    `${source}\nreturn createFolderDetailScreenMethods04();`
  )(known, () => {}, document);
  const items = page(0, loaded);
  const screen = Object.assign(api, {
    folderLoadToken: 1,
    layoutMode,
    tabs: [{ items, hasMore, nextSkip: loaded, page: 1 }],
    rows: [{ homeCatalogKey: "row", folderTabIndex: 0, result: { data: { items } } }],
    getRowItemLimit: () => 15,
    rebuildAllTab() {}
  });
  return { screen, track, cards, requests };
}

test("titles already loaded are shown before the next page is requested", async () => {
  const { screen, track, cards, requests } = setup({ loaded: 60, mounted: 50, hasMore: true });
  await screen.loadMoreFollowLayoutRow("row", track);
  assert.deepEqual(requests, []);
  assert.deepEqual([cards.length, cards[50], cards[59]], [60, "t50@50", "t59@59"]);
  assert.equal(screen.tabs[0].visibleItemCount, 60);

  await screen.loadMoreFollowLayoutRow("row", track);
  assert.deepEqual(requests, [60]);
  assert.deepEqual([cards.length, cards[60]], [75, "t60@60"]);
  assert.equal(screen.tabs[0].items.length, 160);
});

test("a source without more pages still shows all its titles", async () => {
  const { screen, track, cards, requests } = setup({ loaded: 100, mounted: 50, hasMore: false });
  for (let index = 0; index < 6; index += 1) {
    await screen.loadMoreFollowLayoutRow("row", track);
  }
  assert.equal(cards.length, 100);
  assert.deepEqual(requests, []);
});

test("a classic row asks for the next page only from its Load More card", async () => {
  const { screen, track, requests } = setup({
    loaded: 50,
    mounted: 50,
    hasMore: true,
    layoutMode: "classic"
  });
  await screen.loadMoreFollowLayoutRow("row", track);
  assert.deepEqual(requests, []);
  await screen.loadMoreFollowLayoutRow("row", track, { requested: true });
  assert.deepEqual(requests, [50]);
});
