import assert from "node:assert/strict";
import test from "node:test";

function makeJpegHeader(width, height) {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03,
    0x01,
    0x11,
    0x00,
    0x02,
    0x11,
    0x00,
    0x03,
    0x11,
    0x00
  ]);
}

function installFakeDom() {
  const state = {
    createdCanvases: 0,
    clearRectCalls: 0,
    drawCalls: [],
    bitmapCalls: [],
    closedBitmaps: 0,
    lastWidth: 0,
    lastHeight: 0
  };
  const fakeContext = {
    clearRect(x, y, w, h) {
      assert.equal(x, 0);
      assert.equal(y, 0);
      state.clearRectCalls += 1;
      state.lastWidth = w;
      state.lastHeight = h;
    },
    drawImage(image, x, y, w, h) {
      state.drawCalls.push({ imageWidth: image.width, imageHeight: image.height, x, y, w, h });
    },
    getImageData(x, y, w, h) {
      return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    }
  };
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      state.createdCanvases += 1;
      return {
        width: 0,
        height: 0,
        getContext(type, options) {
          assert.equal(type, "2d");
          assert.deepEqual(options, { willReadFrequently: true });
          return fakeContext;
        }
      };
    }
  };
  return state;
}

test("readArtworkPixels downscales large JPEG and portrait bitmaps during decode and reuses scratch canvas", async () => {
  const originalDocument = globalThis.document;
  const originalFetch = globalThis.fetch;
  const originalCreateImageBitmap = globalThis.createImageBitmap;
  const state = installFakeDom();
  let nextBytes = makeJpegHeader(1280, 720);

  globalThis.fetch = async () => ({
    ok: true,
    blob: async () => new Blob([nextBytes], { type: "image/jpeg" })
  });
  globalThis.createImageBitmap = async (_blob, options) => {
    state.bitmapCalls.push(options || null);
    const isLandscape = nextBytes[7] === 0x02;
    const width = options?.resizeWidth || (isLandscape ? 1280 : 107);
    const height = options?.resizeHeight || (isLandscape ? 90 : 1600);
    return {
      width,
      height,
      close() {
        state.closedBitmaps += 1;
      }
    };
  };

  try {
    const { readArtworkPixels } = await import(`./artworkPixels.js?case=${Date.now()}`);
    const landscape = await readArtworkPixels("https://image.tmdb.org/t/p/w1280/a.jpg", 160);
    assert.deepEqual(state.bitmapCalls[0], { resizeWidth: 160, resizeQuality: "low" });
    assert.equal(landscape.width, 160);
    assert.equal(landscape.height, 90);
    assert.equal(state.createdCanvases, 1);

    nextBytes = makeJpegHeader(1000, 1500);
    const portrait = await readArtworkPixels("https://image.tmdb.org/t/p/w1280/b.jpg", 160);
    assert.deepEqual(state.bitmapCalls[1], { resizeHeight: 160, resizeQuality: "low" });
    assert.equal(portrait.width, 107);
    assert.equal(portrait.height, 160);
    assert.equal(state.createdCanvases, 1);
    assert.equal(state.clearRectCalls, 2);
    assert.equal(state.closedBitmaps, 2);
  } finally {
    globalThis.document = originalDocument;
    globalThis.fetch = originalFetch;
    globalThis.createImageBitmap = originalCreateImageBitmap;
  }
});

test("readArtworkPixels skips resize options for small images and falls back when resize options fail", async () => {
  const originalDocument = globalThis.document;
  const originalFetch = globalThis.fetch;
  const originalCreateImageBitmap = globalThis.createImageBitmap;
  const state = installFakeDom();
  let nextBytes = makeJpegHeader(120, 68);
  let rejectResized = false;

  globalThis.fetch = async () => ({
    ok: true,
    blob: async () => new Blob([nextBytes], { type: "image/jpeg" })
  });
  globalThis.createImageBitmap = async (_blob, options) => {
    state.bitmapCalls.push(options || null);
    if (rejectResized && options) {
      throw new TypeError("options unsupported");
    }
    return {
      width: 120,
      height: 68,
      close() {
        state.closedBitmaps += 1;
      }
    };
  };

  try {
    const { readArtworkPixels } = await import(`./artworkPixels.js?case=fallback-${Date.now()}`);
    await readArtworkPixels("https://image.tmdb.org/t/p/w1280/small.jpg", 160);
    assert.deepEqual(state.bitmapCalls, [null]);

    nextBytes = makeJpegHeader(1920, 1080);
    rejectResized = true;
    await readArtworkPixels("https://image.tmdb.org/t/p/w1280/large.jpg", 160);
    assert.deepEqual(state.bitmapCalls, [null, { resizeWidth: 160, resizeQuality: "low" }, null]);
    assert.equal(state.closedBitmaps, 2);
    assert.equal(state.createdCanvases, 1);
  } finally {
    globalThis.document = originalDocument;
    globalThis.fetch = originalFetch;
    globalThis.createImageBitmap = originalCreateImageBitmap;
  }
});
