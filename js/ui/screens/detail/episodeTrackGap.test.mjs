import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(String(key)) ? storage.get(String(key)) : null),
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key)),
  key: (index) => Array.from(storage.keys())[index] ?? null,
  get length() {
    return storage.size;
  }
};
globalThis.HTMLElement = class HTMLElement {};

const { createMetaDetailsScreenMethods09 } =
  await import("./metaDetailsScreenMethods-09-render-series-insight-section.js");
const { createMetaDetailsScreenMethods10 } =
  await import("./metaDetailsScreenMethods-10-get-episode-card-presentation.js");

test("a long season keeps the space between episode cards on the first render", () => {
  const episodes = Array.from({ length: 100 }, (_, index) => ({ id: `ep-${index}` }));
  const screen = {
    ...createMetaDetailsScreenMethods09(),
    ...createMetaDetailsScreenMethods10(),
    // Nothing is mounted yet, so there is no card or gap to measure.
    container: { querySelector: () => null },
    selectedSeason: 1,
    getSelectedSeasonEpisodes: () => episodes,
    warmEpisodeThumbnails() {},
    renderEpisodeCard: (episode, index) => `<article data-episode-index="${index}"></article>`
  };

  const html = screen.renderEpisodeCards(50);
  const { start, gap, stride, leftSpacer } = screen.episodeVirtualWindow;
  assert.ok(gap > 0, "an unmeasured gap is not a gap of zero");
  assert.equal(leftSpacer, start * stride);
  assert.ok(html.includes(`data-episode-index="${start}"`));
  assert.doesNotMatch(html, /--episode-track-gap/, "the stylesheet owns the gap");
});
