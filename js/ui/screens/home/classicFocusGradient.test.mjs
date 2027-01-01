import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const {
  classicFocusArtwork,
  classicFocusGradientCss,
  deriveSeedColor,
  sampledProminentColor,
  syncClassicFocusGradient
} = await import("./classicFocusGradient.js");

const near = (actual, expected, tolerance = 0.01) =>
  actual.forEach((value, index) =>
    assert.ok(Math.abs(value - expected[index]) <= tolerance, `${actual} is not ${expected}`)
  );
const solid = (r, g, b, a = 255) =>
  Uint8ClampedArray.from(Array.from({ length: 14 * 14 }, () => [r, g, b, a]).flat());

test("the prominent colour favours vivid pixels and skips dark and transparent ones", () => {
  near(sampledProminentColor(solid(200, 120, 60), 14, 14), [200 / 255, 120 / 255, 60 / 255]);
  assert.equal(sampledProminentColor(solid(5, 5, 5), 14, 14), null);
  assert.equal(sampledProminentColor(solid(200, 0, 0, 20), 14, 14), null);
  const mixed = solid(128, 128, 128);
  for (let index = 0; index < mixed.length / 2; index += 4) mixed.set([230, 60, 60, 255], index);
  const [red, green] = sampledProminentColor(mixed, 14, 14);
  assert.ok(red - green > 0.35, "a plain average would be 0.33");
});

test("too dark and too bright colours are pulled back like on Android", () => {
  const dark = sampledProminentColor(solid(0, 0, 160), 14, 14);
  assert.ok(dark[0] > 0.2 && dark[2] > 160 / 255);
  const bright = sampledProminentColor(solid(255, 255, 255), 14, 14);
  assert.ok(bright[0] < 0.75 && Math.abs(bright[0] - bright[2]) < 0.01);
});

test("a title without artwork always gets the same colour", () => {
  const fallback = [0.19, 0.19, 0.19];
  assert.deepEqual(
    deriveSeedColor("tt1|Film|movie", fallback),
    deriveSeedColor("tt1|Film|movie", fallback)
  );
  assert.notDeepEqual(
    deriveSeedColor("tt1|Film|movie", fallback),
    deriveSeedColor("tt2|Film|movie", fallback)
  );
  const plain = deriveSeedColor("||", fallback);
  assert.ok(Math.abs(plain[0] - plain[1]) < 0.01);
});

test("the CSS line passes through Android's gradient points and is mirrored in RTL", () => {
  const angle = (117.66 * Math.PI) / 180;
  const unit = [Math.sin(angle), -Math.cos(angle)];
  const length = 1920 * unit[0] + 1080 * unit[1];
  const at = (x, y) => (((x - 960) * unit[0] + (y - 540) * unit[1]) / length + 0.5) * 100;
  const start = [1920 * 0.12, 0];
  const end = [1920, 1080 * 0.82];
  const css = classicFocusGradientCss([1, 0.5, 0], false);
  const stops = [...css.matchAll(/([\d.]+)%/g)].map((match) => Number(match[1]));
  [0.42, 0.66, 0.84, 1].forEach((offset, index) => {
    const point = start.map((value, axis) => value + (end[axis] - value) * offset);
    assert.ok(Math.abs(at(...point) - stops[index]) < 0.05, `stop ${offset}`);
  });
  assert.match(css, /^linear-gradient\(117\.66deg, rgba\(255, 128, 0, 0\)/);
  assert.match(classicFocusGradientCss([1, 0.5, 0], true), /^linear-gradient\(-117\.66deg/);
});

test("the artwork is chosen like on Android", () => {
  const item = {
    id: "tt1",
    name: "Film",
    type: "movie",
    poster: "p",
    background: "b",
    landscapePoster: "l"
  };
  assert.deepEqual(classicFocusArtwork(item, false), { url: "p", seed: "tt1|Film|movie" });
  assert.equal(classicFocusArtwork(item, true).url, "b");
  const episode = {
    ...item,
    heroSource: "continueWatching",
    episodeThumbnail: "e",
    thumbnail: "t",
    backdrop: "d"
  };
  assert.equal(classicFocusArtwork(episode, true).url, "e");
  assert.equal(classicFocusArtwork({ ...episode, isNextUp: true }, true).url, "d");
  assert.equal(classicFocusArtwork({ ...episode, isNextUp: true, poster: "" }, false).url, "t");
  const folder = {
    heroSource: "collection",
    folderId: "f",
    rawTitle: "F",
    coverImageUrl: "c",
    heroBackdropUrl: "h"
  };
  assert.deepEqual(classicFocusArtwork(folder, false), { url: "c", seed: "f|F" });
  assert.equal(classicFocusArtwork(folder, true).url, "h");
});

test("colours take turns on two layers, survive a new render and leave with the hero", async () => {
  const layer = () => {
    const classes = new Set();
    return {
      style: {},
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        contains: (name) => classes.has(name)
      }
    };
  };
  let layers = [layer(), layer()];
  const shown = () => layers.filter((entry) => entry.classList.contains("is-visible"));
  const previous = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = { documentElement: {} };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "#303030" });
  const card = (id, hero = false) => ({
    id,
    closest: () => ({}),
    classList: { contains: () => hero }
  });
  const screen = {
    layoutMode: "classic",
    layoutPrefs: { classicFocusGradientEnabled: true },
    container: { querySelector: () => ({ children: layers }) },
    getNodeHeroSource: (node) => ({ id: node.id, name: node.id, type: "movie" })
  };
  const wait = () => new Promise((resolve) => setTimeout(resolve, 170));
  try {
    syncClassicFocusGradient(screen, card("tt0"));
    syncClassicFocusGradient(screen, card("tt1"));
    await wait();
    assert.equal(shown().length, 1);
    const first = shown()[0];
    syncClassicFocusGradient(screen, card("tt2"));
    await wait();
    assert.equal(shown().length, 1);
    assert.notEqual(shown()[0], first);

    const background = shown()[0].style.background;
    layers = [layer(), layer()];
    syncClassicFocusGradient(screen, null);
    assert.equal(shown()[0].style.background, background);
    syncClassicFocusGradient(screen, card("hero", true));
    assert.equal(shown().length, 0);

    screen.layoutPrefs = {};
    syncClassicFocusGradient(screen, card("tt1"));
    await wait();
    assert.equal(shown().length, 0);
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("Classic focus samples the visible Continue Watching image", () => {
  const item = {
    heroSource: "continueWatching",
    type: "series",
    episodeThumbnail: "still",
    poster: "p",
    backdrop: "b"
  };
  const art = (cardStyle, enabled) =>
    classicFocusArtwork(item, false, false, {
      continueWatchingCardStyle: cardStyle,
      useEpisodeThumbnailsInCw: enabled
    }).url;
  assert.equal(art("poster", true), "p");
  assert.equal(art("card", true), "still");
  assert.equal(art("card", false), "b");
  assert.equal(art("wide", false), "p");
});
