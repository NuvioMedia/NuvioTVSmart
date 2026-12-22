import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = (
  await readFile(
    new URL("./homeScreenMethods-08-open-hold-menu-for-node.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");
const navigations = [];
const context = vm.createContext({
  internals: {
    Router: { navigate: (route, params) => navigations.push({ route, params }) },
    CloudLibraryPlaybackProgressStore: {},
    CloudLibraryPlaybackSessionStore: {},
    cloudLibraryRepository: {},
    watchedItemsShareIdentity: () => false,
    CW_ENTER_DELAY_MS: 100,
    CW_HOLD_DELAY_MS: 500,
    isSeriesTypeForContinueWatching: () => true,
    normalizeContinueWatchingItem: (item) => item,
    isCloudContinueWatchingItem: () => false,
    continueWatchingStreamParams: (item) => ({
      resumePositionMs: 0,
      contentLanguage: item.originalLanguage || null
    })
  }
});
context.globalThis = context;
vm.runInContext(`${source}\nglobalThis.create = createHomeScreenMethods08;`, context);
const screen = {
  ...context.create(),
  cancelPendingContinueWatchingEnter() {},
  rememberContinueWatchingReturnFocus() {},
  destroyHomeHoldDialog({ afterExit } = {}) {
    afterExit?.();
  }
};

test("opening Details from a Next Up card focuses that episode", () => {
  navigations.length = 0;
  assert.equal(
    screen.openContinueWatchingDetails({
      contentId: "tt1",
      type: "series",
      videoId: "tt1:2:3",
      season: 2,
      episode: 3,
      isNextUp: true,
      title: "Show",
      originalLanguage: "ja"
    }),
    true
  );
  assert.equal(navigations.length, 1);
  const params = navigations[0].params;
  assert.equal(params.resumeSeason, 2);
  assert.equal(params.resumeEpisode, 3);
  assert.equal(params.preferredSeason, 2);
  assert.equal(params.preferredEpisode, 3);
  assert.equal(params.contentLanguage, "ja");
});

test("opening Details from an in-progress card keeps only the resume episode", () => {
  navigations.length = 0;
  assert.equal(
    screen.openContinueWatchingDetails({
      contentId: "tt2",
      type: "series",
      videoId: "tt2:1:4",
      season: 1,
      episode: 4,
      isNextUp: false,
      title: "Show"
    }),
    true
  );
  const params = navigations[0].params;
  assert.equal(params.resumeSeason, 1);
  assert.equal(params.resumeEpisode, 4);
  assert.equal(Object.hasOwn(params, "preferredEpisode"), false);
});

test("opening a Continue Watching stream carries the original language to Detail", () => {
  navigations.length = 0;
  assert.equal(
    screen.openContinueWatchingFromItem({
      contentId: "tt3",
      type: "series",
      videoId: "tt3:1:2",
      season: 1,
      episode: 2,
      title: "Show",
      originalLanguage: "ko",
      positionMs: 1000,
      durationMs: 4000
    }),
    true
  );
  assert.equal(navigations.length, 1);
  assert.equal(navigations[0].route, "detail");
  assert.equal(navigations[0].params.contentLanguage, "ko");
  assert.equal(navigations[0].params.autoOpenContinueWatching, true);
});
