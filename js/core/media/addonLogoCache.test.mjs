import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const rawSource = await readFile(new URL("./addonLogoCache.js", import.meta.url), "utf8");
const source = rawSource.replace(/^import [\s\S]*?;$/gm, "").replace(/^export /gm, "");

function setup({
  fetchImpl,
  createImageBitmapImpl,
  isWebOsProxy = false,
  isWebOS = false,
  isTizen = true,
  toBlob = null,
  rescaleInWorker = null
} = {}) {
  const drawn = [];
  const imageRequests = [];
  let closedBitmaps = 0;

  class FakeImage {
    set src(value) {
      imageRequests.push({ src: value, crossOrigin: this.crossOrigin });
      this.naturalWidth = 288;
      this.naturalHeight = 144;
      queueMicrotask(() => {
        if (this.crossOrigin === "anonymous" && value.includes("no-cors")) {
          this.onerror?.();
          return;
        }
        this.onload?.();
      });
    }
    decode() {
      return Promise.resolve();
    }
  }

  const context = vm.createContext({
    LocalStore: { get: (_k, fallback) => fallback, set: () => {}, remove: () => {} },
    Environment: { isWebOS: () => isWebOS },
    Platform: { isTizen: () => isTizen },
    getTvRuntimePerformanceProfile: () => ({ isPerformanceConstrained: false }),
    shouldRescaleHomeArtwork: () => Boolean(rescaleInWorker),
    rescaleHomeLogoBlob: rescaleInWorker,
    isWebOsImageProxyUrl: (url) => isWebOsProxy && url.includes("/image-proxy"),
    normalizeImageUrl: (value) => String(value || "").trim(),
    document: {
      createElement: (tag) => {
        assert.equal(tag, "canvas");
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            clearRect: () => {},
            drawImage: (sourceNode, _x, _y, width, height) => {
              drawn.push({
                sourceNode,
                canvasWidth: canvas.width,
                canvasHeight: canvas.height,
                drawWidth: width,
                drawHeight: height
              });
            }
          }),
          toBlob,
          toDataURL: (type) => `data:${type};base64,SCALED_${canvas.width}x${canvas.height}`
        };
        return canvas;
      }
    },
    Image: FakeImage,
    HTMLCanvasElement: { prototype: { toBlob } },
    URL: { createObjectURL: (blob) => `blob:${blob.type}:${blob.width}x${blob.height}` },
    fetch: fetchImpl,
    createImageBitmap: createImageBitmapImpl,
    setTimeout,
    clearTimeout
  });
  context.globalThis = context;
  vm.runInContext(
    `${source}\nglobalThis.api = { warmAddonLogoPreview, requestAddonLogo, getCachedAddonLogoDisplayUrl, resetAddonLogoCache };`,
    context
  );

  return {
    api: context.api,
    drawn,
    imageRequests,
    incrementClosed: () => {
      closedBitmaps += 1;
    },
    getClosedBitmaps: () => closedBitmaps
  };
}

test("warmAddonLogoPreview fetches, decodes via createImageBitmap, downscales to <=184x144, and closes bitmap", async () => {
  const fetchCalls = [];
  let harness;
  const fullBitmap = {
    width: 512,
    height: 256,
    close: () => harness.incrementClosed()
  };
  harness = setup({
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      return { ok: true, status: 200, blob: async () => ({ size: 1234 }) };
    },
    createImageBitmapImpl: async () => fullBitmap
  });

  const ok = await harness.api.warmAddonLogoPreview("https://cdn.example.com/badge.png");
  assert.equal(ok, true);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].init.mode, "cors");
  assert.equal(
    harness.imageRequests.length,
    0,
    "Image() should not run when bitmap fetch succeeds"
  );
  assert.equal(harness.drawn.length, 1);
  assert.equal(harness.drawn[0].canvasWidth, 184);
  assert.equal(harness.drawn[0].canvasHeight, 92);
  assert.equal(harness.getClosedBitmaps(), 1, "fullBitmap.close() must run in finally");
  assert.equal(
    harness.api.getCachedAddonLogoDisplayUrl("https://cdn.example.com/badge.png"),
    "data:image/png;base64,SCALED_184x92"
  );
});

// The browser encodes later, so the bitmap has to stay open until then.
const events = [];
function toBlob(resolve, type) {
  setTimeout(() => {
    events.push("encoded");
    resolve({ type, width: this.width, height: this.height });
  }, 0);
}

test("a Tizen badge drawn before the preload reaches it is still scaled down", async () => {
  const url = "https://cdn.example.com/atmos.png";
  let release;
  const harness = setup({
    toBlob,
    fetchImpl: () =>
      new Promise((resolve) => {
        release = () => resolve({ ok: true, blob: async () => ({}) });
      }),
    createImageBitmapImpl: async () => ({
      width: 2576,
      height: 1124,
      close: () => events.push("closed")
    })
  });

  await harness.api.requestAddonLogo(url);
  assert.equal(harness.api.getCachedAddonLogoDisplayUrl(url), url);

  const warmed = harness.api.warmAddonLogoPreview(url);
  assert.equal(harness.api.getCachedAddonLogoDisplayUrl(url), url, "it stays visible meanwhile");
  release();
  await warmed;
  assert.equal(
    harness.api.getCachedAddonLogoDisplayUrl(url),
    "blob:image/png:184x80",
    "the markup gets a short URL, not the image itself"
  );
  assert.deepEqual(events, ["encoded", "closed"]);
});

test("Tizen scales badges in the artwork worker, not on the main thread", async () => {
  const jobs = [];
  let timedOut = true;
  const harness = setup({
    toBlob,
    fetchImpl: () => assert.fail("the page must not download it as well"),
    createImageBitmapImpl: () => assert.fail("the page must not decode it"),
    rescaleInWorker: async (url, box) => {
      jobs.push({ url, width: box.width, height: box.height });
      return url.includes("slow") && timedOut
        ? null
        : { type: "image/webp", width: 184, height: 80 };
    }
  });

  const url = "https://cdn.example.com/atmos.png";
  await harness.api.requestAddonLogo(url);
  await harness.api.warmAddonLogoPreview(url);
  assert.deepEqual(jobs, [{ url, width: 184, height: 144 }]);
  assert.equal(harness.api.getCachedAddonLogoDisplayUrl(url), "blob:image/webp:184x80");

  const slow = "https://cdn.example.com/slow.png";
  await harness.api.warmAddonLogoPreview(slow);
  assert.equal(harness.api.getCachedAddonLogoDisplayUrl(slow), slow, "shown as it is for now");
  await harness.api.warmAddonLogoPreview(slow);
  assert.equal(harness.api.getCachedAddonLogoDisplayUrl(slow), slow);
  assert.equal(harness.imageRequests.length, 1, "a badge that loaded once is not loaded again");
  timedOut = false;
  await harness.api.warmAddonLogoPreview(slow);
  assert.equal(
    harness.api.getCachedAddonLogoDisplayUrl(slow),
    "blob:image/webp:184x80",
    "one timeout does not keep the full-size image until the app restarts"
  );
});

test("a wide badge keeps the size it is shown at", async () => {
  const url = "https://cdn.example.com/wide.png";
  const harness = setup({
    fetchImpl: async () => ({ ok: true, blob: async () => ({}) }),
    createImageBitmapImpl: async () => ({ width: 1840, height: 320, close() {} })
  });
  await harness.api.warmAddonLogoPreview(url);
  assert.equal(
    harness.api.getCachedAddonLogoDisplayUrl(url),
    "data:image/png;base64,SCALED_184x32"
  );
});

test("a badge that cannot be scaled is tried once", async () => {
  const url = "https://cdn.example.com/no-cors-badge.png";
  const harness = setup({ toBlob });
  await harness.api.requestAddonLogo(url);
  await harness.api.warmAddonLogoPreview(url);
  await harness.api.warmAddonLogoPreview(url);
  assert.equal(harness.api.getCachedAddonLogoDisplayUrl(url), url);
  assert.equal(harness.imageRequests.length, 2, "one scaled attempt and one direct load");
});

test("webOS and engines without toBlob keep their direct badges and data URLs", async () => {
  const url = "https://cdn.example.com/badge.png";
  for (const options of [{ toBlob, isWebOS: true, isTizen: false }, {}]) {
    const harness = setup(options);
    await harness.api.requestAddonLogo(url);
    await harness.api.warmAddonLogoPreview(url);
    assert.equal(harness.api.getCachedAddonLogoDisplayUrl(url), url);
    await harness.api.warmAddonLogoPreview(`${url}?first`);
    assert.match(harness.api.getCachedAddonLogoDisplayUrl(`${url}?first`), /^data:image\/png/);
  }
});

test("warmAddonLogoPreview falls back cleanly to Image path when fetch fails or CORS rejects", async () => {
  const harness = setup({
    fetchImpl: async () => {
      throw new Error("CORS blocked");
    },
    createImageBitmapImpl: async () => {
      assert.fail("createImageBitmap must not be called for failed fetch");
    }
  });

  const ok = await harness.api.warmAddonLogoPreview("https://cdn.example.com/no-cors-badge.png");
  assert.equal(ok, true);
  assert.equal(
    harness.imageRequests.length,
    2,
    "crossOrigin anonymous fallback retries direct Image()"
  );
  assert.equal(
    harness.api.getCachedAddonLogoDisplayUrl("https://cdn.example.com/no-cors-badge.png"),
    "https://cdn.example.com/no-cors-badge.png"
  );
});

test("skips fetchScaledBadgeDataUrl when createImageBitmap is unavailable or URL uses webOS image proxy", async () => {
  let fetchCalls = 0;
  const noBitmap = setup({
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: true };
    },
    createImageBitmapImpl: undefined
  });
  await noBitmap.api.warmAddonLogoPreview("https://cdn.example.com/legacy.png");
  assert.equal(fetchCalls, 0);
  assert.equal(noBitmap.drawn.length, 1);
  assert.equal(noBitmap.drawn[0].canvasWidth, 184);
  assert.equal(noBitmap.drawn[0].canvasHeight, 92);

  const webosProxy = setup({
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: true };
    },
    createImageBitmapImpl: async () => ({ width: 200, height: 100 }),
    isWebOsProxy: true,
    isWebOS: true,
    isTizen: false
  });
  await webosProxy.api.warmAddonLogoPreview("http://127.0.0.1:2710/image-proxy?url=test");
  assert.equal(fetchCalls, 0);
  assert.equal(webosProxy.imageRequests.length, 1);
});

test("warmAddonLogoPreview keeps the Image canvas path when createImageBitmap rejects", async () => {
  const harness = setup({
    fetchImpl: async () => ({ ok: true, status: 200, blob: async () => ({ size: 1234 }) }),
    createImageBitmapImpl: async () => {
      throw new Error("bitmap unsupported");
    }
  });

  const ok = await harness.api.warmAddonLogoPreview("https://cdn.example.com/undecodable.png");
  assert.equal(ok, true);
  assert.equal(harness.imageRequests.length, 1);
  assert.equal(harness.getClosedBitmaps(), 0);
  assert.equal(harness.drawn.length, 1);
  assert.equal(harness.drawn[0].canvasWidth, 184);
  assert.equal(harness.drawn[0].canvasHeight, 92);
  assert.equal(
    harness.api.getCachedAddonLogoDisplayUrl("https://cdn.example.com/undecodable.png"),
    "data:image/png;base64,SCALED_184x92"
  );
});
