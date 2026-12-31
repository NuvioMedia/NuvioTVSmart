import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.HTMLElement ||= class {};
const classList = { add() {}, remove() {}, contains: () => false };
const node = () => ({ dataset: {}, style: { setProperty() {} }, classList });
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };
globalThis.document ||= {
  documentElement: node(),
  body: node(),
  addEventListener() {},
  createElement: node,
  querySelector: () => null,
  getElementById: () => null
};
const { MetaDetailsScreen, ScreenUtils } = await import("./metaDetailsScreen.js");
const { watchedItemsRepository } =
  await import("../../../data/repository/watchedItemsRepository.js");
const { watchProgressRepository } =
  await import("../../../data/repository/watchProgressRepository.js");
const { watchedSeriesReconciliationService } =
  await import("../../../data/repository/watchedSeriesReconciliationService.js");

const WATCHED = '.series-detail-actions [data-action="toggleWatched"]';
const EPISODE = '.series-episode-card[data-video-id="tt1:1:3"]';

/** Presses the Watched button; the tracking service answers when the test calls `answer`. */
function pressWatched(t, type, accepted) {
  let resolveMark = null;
  const mark = () => new Promise((resolve) => (resolveMark = () => resolve(accepted)));
  t.mock.method(watchedItemsRepository, "mark", mark);
  t.mock.method(watchProgressRepository, "saveProgress", async () => null);
  t.mock.method(watchedSeriesReconciliationService, "markSeriesWatched", mark);
  t.mock.method(ScreenUtils, "handleDpadNavigation", () => false);
  const button = { dataset: { action: "toggleWatched" }, matches: () => false, classList };
  const draw = function (_meta, focusRestore) {
    this.drawn += 1;
    this.focus = (focusRestore || this.captureDetailFocus()).selector;
  };
  const screen = Object.assign(Object.create(MetaDetailsScreen), {
    container: { querySelector: () => button, querySelectorAll: () => [] },
    params: { itemId: "tt1", itemType: type },
    meta: { id: "tt1", type, name: "A Title" },
    episodes: [],
    isMarkedWatched: false,
    focus: WATCHED,
    drawn: 0,
    captureDetailFocus() {
      return { selector: this.focus };
    },
    render: draw,
    updateRenderedDetailSections: draw,
    refreshEpisodePlaybackState: async () => null
  });
  const done = screen.onKeyDown({ keyCode: 13, preventDefault() {} });
  return {
    screen,
    async answer() {
      for (let turn = 0; turn < 20 && !resolveMark; turn += 1) await Promise.resolve();
      resolveMark();
      await done;
    }
  };
}

for (const [type, accepted] of [
  ["movie", true],
  ["series", true],
  ["series", false]
]) {
  test(`a late answer to Watched leaves the focus alone (${type}, ${accepted ? "marked" : "refused"})`, async (t) => {
    const { screen, answer } = pressWatched(t, type, accepted);
    screen.focus = EPISODE;
    await answer();
    assert.equal(screen.drawn, 1);
    assert.equal(screen.focus, EPISODE);
  });
}

test("the Watched button keeps the focus when the viewer stays on it", async (t) => {
  const { screen, answer } = pressWatched(t, "movie", true);
  await answer();
  assert.equal(screen.drawn, 1);
  assert.equal(screen.focus, WATCHED);
});
