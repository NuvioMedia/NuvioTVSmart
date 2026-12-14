import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { adjacentSeason, seasonTabOrder } from "./seasonNavigation.js";

test("season tabs put specials last and the edge moves through that order", () => {
  assert.deepEqual(seasonTabOrder([2, 0, 1]), [1, 2, 0]);
  assert.equal(adjacentSeason([1, 2, 0], 2, 1), 0);
  assert.equal(adjacentSeason([1, 2, 0], 0, 1), null);
  assert.equal(adjacentSeason([1, 2, 0], 1, -1), null);
  assert.equal(adjacentSeason([1, 2, 0], 0, -1), 2);
});

async function loadMethods() {
  const source = (
    await readFile(
      new URL("./metaDetailsScreenMethods-24-handle-series-dpad.js", import.meta.url),
      "utf8"
    )
  )
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");
  const context = vm.createContext({
    internals: { isSeriesDetailMeta: () => true },
    adjacentSeason,
    console
  });
  vm.runInContext(`${source}\nthis.api = createMetaDetailsScreenMethods24();`, context);
  return context.api;
}

async function buildScreen({ selectedSeason, episodes, direction, repeat = false }) {
  const api = await loadMethods();
  const calls = [];
  const screen = Object.assign(Object.create(api), {
    meta: { id: "tt1" },
    episodes,
    selectedSeason,
    pendingEpisodeSelection: false,
    pendingMovieSelection: false,
    changed: null,
    container: {
      querySelector: (selector) =>
        selector === ".focusable.focused"
          ? episodes[direction === 39 ? episodes.length - 1 : 0]
          : null
    },
    getDetailFocusLists: () => ({
      actions: [],
      seasons: [],
      episodes,
      insightTabs: [],
      castCards: [],
      ratingSeasons: [],
      ratingChips: [],
      moreLikeCards: [],
      commentModes: [],
      commentCards: [],
      companyTracks: [],
      companyCards: []
    }),
    getRememberedRailIndex: () => 0,
    getActivePreviewRailKey: () => "",
    getAvailableSeasons: () => [1, 2],
    selectSeason: (season, options) => {
      calls.push({ season, options });
      return true;
    },
    focusEpisodeByIndex: () => true
  });
  const event = { keyCode: direction, repeat, preventDefault() {} };
  const handled = screen.handleSeriesDpad(event);
  return { handled, calls };
}

test("Right on the last episode opens the next season on its first episode", async () => {
  const episodes = [{ dataset: { episodeIndex: 0 } }, { dataset: { episodeIndex: 1 } }];
  const { handled, calls } = await buildScreen({ selectedSeason: 1, episodes, direction: 39 });
  assert.equal(handled, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].season, 2);
  assert.equal(calls[0].options.focusEpisodeEdge, 1);
});

test("Left on the first episode opens the previous season on its last episode", async () => {
  const episodes = [{ dataset: { episodeIndex: 0 } }, { dataset: { episodeIndex: 1 } }];
  const { calls } = await buildScreen({ selectedSeason: 2, episodes, direction: 37 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].season, 1);
  assert.equal(calls[0].options.focusEpisodeEdge, -1);
});

test("a held key at the edge is consumed without skipping seasons", async () => {
  const episodes = [{ dataset: { episodeIndex: 0 } }, { dataset: { episodeIndex: 1 } }];
  const { handled, calls } = await buildScreen({
    selectedSeason: 1,
    episodes,
    direction: 39,
    repeat: true
  });
  assert.equal(handled, true);
  assert.deepEqual(calls, []);
});
