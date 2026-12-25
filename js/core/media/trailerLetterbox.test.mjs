import assert from "node:assert/strict";
import test from "node:test";
import {
  applyTrailerLetterboxZoom,
  detectLetterboxBar,
  letterboxZoomFromBars,
  resolveTrailerLetterboxZoom
} from "./trailerLetterbox.js";

const WIDTH = 64;
const HEIGHT = 120;

function frame(isBright) {
  const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      pixels.set(isBright(x, y) ? [128, 144, 160, 255] : [16, 16, 16, 255], (y * WIDTH + x) * 4);
    }
  }
  return pixels;
}

const barred = (rows) => frame((x, y) => y >= rows && y < HEIGHT - rows);
const detect = (pixels) => detectLetterboxBar(pixels, WIDTH, HEIGHT);
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 0.0001, `${actual} is not ${expected}`);

/** Serve `stills[n]` as mq<n>.jpg; a missing still fails to load. */
function installStills(t, stills) {
  const requests = [];
  const saved = { Image: globalThis.Image, document: globalThis.document };
  t.after(() => Object.assign(globalThis, saved));
  globalThis.Image = class {
    set src(url) {
      requests.push({ url, crossOrigin: this.crossOrigin });
      this.pixels = stills[Number(url.match(/mq(\d)\.jpg$/)[1])];
      queueMicrotask(() => (this.pixels ? this.onload() : this.onerror()));
    }
  };
  globalThis.document = {
    createElement: () => {
      let drawn = null;
      return {
        getContext: () => ({
          drawImage: (image) => (drawn = image.pixels),
          getImageData: () => ({ data: drawn })
        })
      };
    }
  };
  return requests;
}

test("bars are measured like Android's LetterboxDetector", () => {
  assert.equal(detect(frame(() => true)), 0);
  near(detect(barred(15)), 15 / HEIGHT + 0.01);
  // Compression noise inside the bars.
  near(detect(frame((x, y) => x === 7 || (y >= 15 && y < HEIGHT - 15))), 15 / HEIGHT + 0.01);
  // Dark sky without a matching bottom bar.
  assert.equal(detect(frame((x, y) => y >= 30)), 0);
  // Black frame, and a logo on black.
  assert.equal(detect(frame(() => false)), null);
  assert.equal(detect(frame((x, y) => y >= 50 && y < 70)), null);
});

test("the smallest confirmed bar decides the zoom", () => {
  near(letterboxZoomFromBars([0.135, 0.185, 0.143]), 1 / (1 - 0.27));
  near(letterboxZoomFromBars([0.11, 0.06, 0.06]), 1 / (1 - 0.12));
  near(letterboxZoomFromBars([null, 0.135, 0.135]), 1 / (1 - 0.27));
  assert.equal(letterboxZoomFromBars([0, 0.135, 0.135]), 1);
  assert.equal(letterboxZoomFromBars([0.06, 0.12, 0.18]), 1);
  assert.equal(letterboxZoomFromBars([null, null, 0.135]), 1);
});

test("a video is analysed once and a failed download is retried", async (t) => {
  const stills = { 1: barred(15), 2: barred(15) };
  const requests = installStills(t, stills);
  assert.equal(await resolveTrailerLetterboxZoom("retry"), 1);
  stills[3] = barred(15);
  near(await resolveTrailerLetterboxZoom("retry"), 1 / (1 - 0.27));
  assert.equal(requests.length, 6);
  await resolveTrailerLetterboxZoom("retry");
  assert.equal(requests.length, 6);
  assert.ok(requests.every((request) => request.crossOrigin === "anonymous"));
  assert.equal(await resolveTrailerLetterboxZoom(""), 1);
  assert.equal(requests.length, 6);
});

test("the zoom only reaches a current trailer whose picture holds the bars", async (t) => {
  installStills(t, { 1: barred(15), 2: barred(15), 3: barred(15) });
  const zoomed = async (options) => {
    const element = { style: {} };
    await applyTrailerLetterboxZoom(element, "scope", options);
    return element.style.transform;
  };
  assert.equal(await zoomed(), "scale(1.3699)");
  assert.equal(await zoomed({ isCurrent: () => false }), undefined);
  assert.equal(await zoomed({ video: { videoWidth: 1920, videoHeight: 1080 } }), "scale(1.3699)");
  // Same film as a native 2.39:1 file.
  assert.equal(await zoomed({ video: { videoWidth: 1920, videoHeight: 804 } }), undefined);
  // Metadata still loading.
  const video = {
    addEventListener(name, listener) {
      assert.equal(name, "loadedmetadata");
      Object.assign(video, { videoWidth: 1280, videoHeight: 720 });
      listener();
    }
  };
  assert.equal(await zoomed({ video }), "scale(1.3699)");
});

test("a YouTube frame also fills a box that is not 16:9", async (t) => {
  const stills = { 1: frame(() => true), 2: frame(() => true), 3: frame(() => true) };
  installStills(t, stills);
  const zoomed = async (ytId, clientWidth, clientHeight) => {
    const element = { style: {}, clientWidth, clientHeight };
    await applyTrailerLetterboxZoom(element, ytId);
    return element.style.transform;
  };
  // Home beside the sidebar: 1812x1062.
  assert.equal(await zoomed("full", 1812, 1062), "scale(1.0419)");
  assert.equal(await zoomed("full", 1920, 1080), undefined);
  assert.equal(await zoomed("full", 1920, 1000), "scale(1.0800)");
  Object.assign(stills, { 1: barred(15), 2: barred(15), 3: barred(15) });
  assert.equal(await zoomed("scopeBox", 1812, 1062), "scale(1.4273)");
});
