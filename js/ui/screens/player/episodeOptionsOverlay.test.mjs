import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

function makeEl() {
  return {
    className: "",
    dataset: {},
    children: [],
    childNodes: [],
    style: {},
    listeners: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {},
    focus() {},
    remove() {},
    appendChild(child) {
      this.children.push(child);
      this.childNodes.push(child);
      return child;
    },
    addEventListener(type, listener) {
      this.listeners[type] = listener;
    }
  };
}

let created = [];
globalThis.document = {
  createElement: () => {
    const element = makeEl();
    created.push(element);
    return element;
  },
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  body: makeEl()
};
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.requestAnimationFrame = () => {};

const { LayoutPreferences } = await import("../../../data/local/layoutPreferences.js");
const { createPlayerScreenMethods65 } =
  await import("./playerScreenMethods-65-render-parental-guide-overlay.js");
const { createPlayerScreenMethods77 } = await import("./playerScreenMethods-77-episode-options.js");

const TMDB = "https://image.tmdb.org/t/p/";
const byClass = (name) => created.filter((element) => element.className.split(" ").includes(name));
const buttons = () => byClass("nuvio-dialog-button");
const labels = () => buttons().map((button) => button.children[0].textContent);
const press = (screen, keyCode) =>
  screen.episodeOptionsDialog._onKey({ keyCode, preventDefault() {}, stopPropagation() {} });

function createScreen() {
  created = [];
  const screen = Object.assign(
    Object.create({ ...createPlayerScreenMethods65(), ...createPlayerScreenMethods77() }),
    {
      params: { season: 2, episode: 1 },
      episodes: [
        [1, 9],
        [2, 1],
        [2, 2],
        [2, 3]
      ].map(([season, episode]) => ({
        id: `${season}:${episode}`,
        season,
        episode,
        title: `Title ${season}-${episode}`,
        overview: "Plot",
        thumbnail: `${TMDB}w300/${episode}.jpg`
      })),
      episodePanelSeason: 2,
      episodePanelIndex: 2,
      episodePanelWatchedKeys: new Set(["2:3"]),
      renders: 0,
      played: [],
      renderEpisodePanel() {
        this.renders += 1;
      },
      playEpisodeFromPanel(stream, options) {
        this.played.push([this.episodePanelIndex, Boolean(options?.manualSelection)]);
      }
    }
  );
  return screen;
}

test("the episode options browse the season and play the shown episode", () => {
  const screen = createScreen();
  assert.equal(screen.openEpisodeOptionsDialog(), true);
  assert.equal(byClass("nuvio-episode-overlay-title")[0].textContent, "Title 2-2");
  assert.equal(byClass("nuvio-episode-overlay-description")[0].textContent, "Plot");
  assert.equal(buttons().length, 2);

  created = [];
  press(screen, 39);
  assert.equal(byClass("nuvio-episode-overlay-title")[0].textContent, "Title 2-3");
  assert.equal(screen.episodePanelIndex, 2, "the panel keeps its focused episode");

  created = [];
  press(screen, 39);
  assert.equal(created.length, 0, "the last episode is a boundary");

  press(screen, 37);
  press(screen, 39);
  buttons().at(-1).listeners.click({ detail: 1 });
  assert.deepEqual(screen.played, [[3, true]]);
  assert.equal(screen.episodeOptionsDialogVisible, false);
});

test("the playing episode opens with a disabled action and the previous season is out of reach", () => {
  const screen = createScreen();
  screen.episodePanelIndex = 1;
  assert.equal(screen.openEpisodeOptionsDialog(), true);
  assert.equal(labels().length, 1);
  assert.equal(buttons()[0].disabled, true);
  buttons()[0].listeners.click?.({ detail: 1 });
  assert.deepEqual(screen.played, []);

  created = [];
  press(screen, 37);
  assert.equal(created.length, 0);

  press(screen, 27);
  assert.equal(screen.episodeOptionsDialogVisible, false);
  assert.equal(screen.renders, 1, "the panel takes the focus back");
});

test("the artwork follows the overlay style and hides unwatched spoilers", () => {
  const art = (style, blurUnwatchedEpisodes, index) => {
    LayoutPreferences.set({ episodeOptionsOverlayStyle: style, blurUnwatchedEpisodes });
    const screen = createScreen();
    screen.openEpisodeOptionsDialog(index);
    screen.closeEpisodeOptionsDialog();
    assert.equal(byClass("nuvio-dialog-backdrop-art").length, 0, "one artwork layer");
    const [image] = byClass("nuvio-episode-overlay-art");
    return image && [image.src, image.className.includes("is-blurred")];
  };
  assert.deepEqual(art("BLUR", false, 3), [`${TMDB}w300/3.jpg`, true]);
  assert.deepEqual(art("ARTWORK", false, 2), [`${TMDB}w1280/2.jpg`, false]);
  assert.deepEqual(art("ARTWORK", true, 2), [`${TMDB}w300/2.jpg`, true]);
  assert.deepEqual(art("ARTWORK", true, 3), [`${TMDB}w1280/3.jpg`, false]);
  assert.equal(art("NONE", false, 2), undefined);
});
