import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.__NUVIO_ENV__ ||= {};
const { watchedTitleStateRepository } =
  await import("../../../data/repository/watchedTitleStateRepository.js");
const { metaRepository } = await import("../../../data/repository/metaRepository.js");

const source = (await readFile(new URL("./homeScreenMethods-20-mount.js", import.meta.url), "utf8"))
  .replace(/^import .*$/gm, "")
  .replace(/^export /gm, "");

const tick = () => new Promise((resolve) => setImmediate(resolve));
const series = (index) => ({ id: `tt${index}`, type: "series", name: `Show ${index}` });
const row = (from, to) => ({
  result: {
    data: { items: Array.from({ length: to - from }, (_, index) => series(from + index)) }
  }
});

function createHome(t) {
  const requested = [];
  const waiting = [];
  t.mock.method(metaRepository, "getMetaFromAllAddons", (_type, id) => {
    requested.push(id);
    return new Promise((resolve) => {
      waiting.push(() =>
        resolve({
          status: "success",
          data: { id, videos: [{ id: `${id}:1:1`, season: 1, episode: 1, released: "2020-01-01" }] }
        })
      );
    });
  });
  const internals = {
    Router: { getCurrent: () => "home" },
    watchedTitleStateRepository,
    buildWatchedTitleIdSet: (items) =>
      new Set(items.filter((item) => item.season == null).map((item) => item.contentId))
  };
  const methods = new Function("internals", `${source}\nreturn createHomeScreenMethods20();`)(
    internals
  );
  const home = {
    refreshWatchedTitleState: methods.refreshWatchedTitleState,
    homeLoadToken: 1,
    rows: [row(0, 10)],
    watchedItems: Array.from({ length: 12 }, (_, index) => ({
      contentId: `tt${index}`,
      contentType: "series",
      season: 1,
      episode: 1
    })),
    renders: 0,
    requestBackgroundRender() {
      this.renders += 1;
    }
  };
  const answerAll = async () => {
    while (waiting.length) {
      waiting.splice(0).forEach((answer) => answer());
      await tick();
    }
  };
  return { home, requested, answerAll };
}

test("a newer badge refresh stops the one it replaces (#2701)", async (t) => {
  const { home, requested, answerAll } = createHome(t);
  const first = home.refreshWatchedTitleState();
  await tick();
  assert.deepEqual(requested, ["tt0", "tt1"]);

  home.rows = [row(0, 10), row(10, 12)];
  const second = home.refreshWatchedTitleState();
  await answerAll();
  await Promise.all([first, second]);

  // Two shows already under way in the first refresh, then the twelve of the second.
  assert.equal(requested.length, 14);
  assert.equal(home.watchedTitleIds.size, 12);
  assert.equal(home.renders, 1);
});

test("a new Home load stops the badge refresh of the previous one (#2701)", async (t) => {
  const { home, requested, answerAll } = createHome(t);
  const watchedItems = home.watchedItems;
  const refresh = home.refreshWatchedTitleState();
  await tick();
  home.homeLoadToken += 1;
  await answerAll();
  await refresh;

  assert.equal(requested.length, 2);
  assert.equal(home.watchedItems, watchedItems);
  assert.equal(home.renders, 0);
});
