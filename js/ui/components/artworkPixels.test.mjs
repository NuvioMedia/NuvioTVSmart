import assert from "node:assert/strict";
import test from "node:test";
import { readArtworkPixels } from "./artworkPixels.js";

function fakeBrowser(t, createImageBitmap) {
  const calls = { draws: [], options: [], closed: 0 };
  const replace = (name, value) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  };
  replace("fetch", async () => ({ ok: true, blob: async () => new Blob(["picture"]) }));
  replace("createImageBitmap", async (_blob, options) => {
    calls.options.push(options);
    return { ...createImageBitmap(options), close: () => (calls.closed += 1) };
  });
  replace("document", {
    createElement: () => ({
      getContext: () => ({
        drawImage: (image, _x, _y, width, height) => calls.draws.push({ image, width, height }),
        getImageData: (_x, _y, width, height) => ({ width, height })
      })
    })
  });
  replace(
    "Image",
    class {
      naturalWidth = 1000;
      naturalHeight = 1500;
      set src(_url) {
        queueMicrotask(() => this.onload());
      }
    }
  );
  return calls;
}

test("a picture is scaled while it is decoded, not drawn at full size", async (t) => {
  const calls = fakeBrowser(t, ({ resizeWidth }) => ({
    width: resizeWidth,
    height: resizeWidth * 1.5
  }));
  const pixels = await readArtworkPixels("https://example.com/poster.jpg", 160);
  assert.deepEqual(calls.options, [{ resizeWidth: 160 }]);
  assert.equal(calls.draws[0].image.width, 160);
  assert.deepEqual(pixels, { width: 107, height: 160 });
  assert.equal(calls.closed, 1);
});

test("a picture the bitmap decoder refuses is still read through an image", async (t) => {
  const calls = fakeBrowser(t, () => {
    throw new Error("not supported");
  });
  const pixels = await readArtworkPixels("https://example.com/poster.svg", 160);
  assert.equal(calls.draws[0].image.naturalWidth, 1000);
  assert.deepEqual(pixels, { width: 107, height: 160 });
});
