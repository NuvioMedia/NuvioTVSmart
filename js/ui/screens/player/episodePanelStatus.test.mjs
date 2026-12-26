import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { LayoutPreferences } = await import("../../../data/local/layoutPreferences.js");
const { watchedItemsRepository } =
  await import("../../../data/repository/watchedItemsRepository.js");
const { watchProgressRepository } =
  await import("../../../data/repository/watchProgressRepository.js");
const { loadEpisodePanelWatched } = await import("./playerEpisodeWatched.js");
const { PlayerPanelRows } = await import("./playerPanelRows.js");
const { startEpisodeDescriptionScroll } = await import("./episodeDescriptionScroll.js");
const { createPlayerScreenMethods65 } =
  await import("./playerScreenMethods-65-render-parental-guide-overlay.js");
const { createPlayerScreenMethods67 } =
  await import("./playerScreenMethods-67-render-episode-streams-view.js");

function createScreen() {
  const screen = Object.assign(
    Object.create({ ...createPlayerScreenMethods65(), ...createPlayerScreenMethods67() }),
    {
      params: { itemId: "tt1", itemType: "series", season: 1, episode: 1 },
      episodes: [1, 2, 3, 4].map((episode) => ({
        id: `tt1:1:${episode}`,
        season: 1,
        episode,
        title: `Title ${episode}`,
        thumbnail: "thumb.jpg",
        overview: episode === 4 ? "" : "Plot"
      })),
      episodePanelIndex: 0,
      episodePanelVisible: true,
      episodePanelMode: "episodes",
      episodePanelFocusZone: "episodes",
      episodePanelWatchedKeys: new Set(),
      episodeRows: new PlayerPanelRows(),
      playerMountToken: 1,
      isActiveMountToken: (token) => token === screen.playerMountToken,
      scrollEpisodePanelIntoView() {},
      uiRefs: {
        root: {
          querySelector: () => ({ classList: { contains: () => false }, remove() {} }),
          appendChild: (panel) => (screen.html = panel.innerHTML)
        }
      }
    }
  );
  return screen;
}

globalThis.document = {
  createElement: () => ({ classList: { toggle() {}, add() {} }, querySelector: () => null })
};

const cardsOf = (html) => html.split('class="player-episode-item ').slice(1);

test("the Episodes panel marks current and watched episodes and blurs the unwatched ones", async (t) => {
  t.mock.method(watchedItemsRepository, "getAll", async () => [
    { contentId: "tt1", contentType: "series", season: 1, episode: 1 },
    { contentId: "tt1", contentType: "series", season: 1, episode: 2 },
    { contentId: "tt9", contentType: "series", season: 1, episode: 4 }
  ]);
  t.mock.method(watchProgressRepository, "getAll", async () => [
    {
      contentId: "tt1",
      contentType: "series",
      season: 1,
      episode: 3,
      positionMs: 95,
      durationMs: 100
    }
  ]);
  LayoutPreferences.set({ blurUnwatchedEpisodes: true });
  const screen = createScreen();
  await loadEpisodePanelWatched(screen);
  assert.deepEqual([...screen.episodePanelWatchedKeys].sort(), ["1:1", "1:2", "1:3"]);

  const [current, watched, completed, unwatched] = cardsOf(screen.html);
  assert.match(current, /player-episode-status"><svg[^>]*><path d="M12 4\.5/);
  assert.match(watched, /player-episode-status"><svg[^>]*><path d="M9 16/);
  assert.match(completed, /player-episode-status"/);
  assert.doesNotMatch(unwatched, /player-episode-status"/);
  assert.match(unwatched, /is-blurred/);
  assert.doesNotMatch(current + watched + completed, /is-blurred/);
  assert.doesNotMatch(unwatched, /player-episode-item-subtitle/, "no empty description box");

  LayoutPreferences.set({ blurUnwatchedEpisodes: false });
  screen.renderEpisodePanel();
  assert.doesNotMatch(screen.html, /is-blurred/);
});

test("a watched result from a previous playback is ignored", async (t) => {
  t.mock.method(watchProgressRepository, "getAll", async () => []);
  const screen = createScreen();
  t.mock.method(watchedItemsRepository, "getAll", async () => {
    screen.playerMountToken = 2;
    return [{ contentId: "tt1", contentType: "series", season: 1, episode: 2 }];
  });
  await loadEpisodePanelWatched(screen);
  assert.equal(screen.episodePanelWatchedKeys.size, 0);
  assert.equal(screen.html, undefined);
});

test("the focused description scrolls three times like Android and stops on request", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const text = { offsetHeight: 96, style: {} };
  const box = { firstElementChild: text, clientHeight: 64 };
  startEpisodeDescriptionScroll(box);
  for (let cycle = 0; cycle < 3; cycle += 1) {
    t.mock.timers.tick(4999);
    assert.notEqual(text.style.transform, "translateY(-32px)");
    t.mock.timers.tick(1);
    assert.equal(text.style.transform, "translateY(-32px)");
    assert.equal(text.style.transition, "transform 1778ms linear");
    t.mock.timers.tick(1778 + 5000);
    assert.equal(text.style.transform, "translateY(0px)");
    assert.equal(text.style.transition, "transform 356ms linear");
    t.mock.timers.tick(356);
  }
  t.mock.timers.tick(60000);
  assert.equal(text.style.transform, "translateY(0px)");

  const short = { firstElementChild: { offsetHeight: 64, style: {} }, clientHeight: 64 };
  startEpisodeDescriptionScroll(short);
  t.mock.timers.tick(60000);
  assert.equal(short.firstElementChild.style.transform, undefined);

  startEpisodeDescriptionScroll(box)();
  assert.equal(text.style.transform, "", "a description left halfway goes back to its start");

  text.style = {};
  startEpisodeDescriptionScroll(box)();
  t.mock.timers.tick(60000);
  assert.equal(text.style.transform, undefined);
});
