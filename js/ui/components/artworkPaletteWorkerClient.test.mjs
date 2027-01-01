import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { renderPalette } from "./artworkPalette.js";

const spec = {
  mode: "CINEMATIC",
  background: [0.05, 0.05, 0.05],
  screenWidth: 1920,
  screenHeight: 1080,
  mediaLeft: 0,
  mediaWidth: 1920,
  mediaHeight: 1080,
  sideFade: 0.78,
  bottomFade: 0,
  rtl: false,
  glass: true
};
const picture = {
  data: Uint8ClampedArray.from({ length: 160 * 90 * 4 }, (_, index) => (index * 7) & 255),
  width: 160,
  height: 90
};
const workers = [];
let onPost = () => {};

globalThis.self = {};
await import("./artworkPaletteWorker.js");
const runEntry = (instance, message) => {
  globalThis.self.postMessage = (data) => instance.onmessage({ data: structuredClone(data) });
  globalThis.self.onmessage({ data: structuredClone(message) });
};
globalThis.document = { baseURI: "https://tv.example/app/" };
globalThis.Worker = class {
  constructor(url) {
    this.url = url;
    workers.push(this);
  }
  postMessage(message) {
    onPost(this, message);
  }
  terminate() {
    this.terminated = true;
  }
};
const loadClient = (name) => import(`./artworkPaletteWorkerClient.js?${name}`);

test("the worker answers with the colours of the page and is freed when idle", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { renderPaletteAsync } = await loadClient("works");
    onPost = runEntry;
    for (const mode of ["CINEMATIC", "DOMINANT_COLOR"]) {
      const current = { ...spec, mode };
      assert.deepEqual(await renderPaletteAsync(picture, current), renderPalette(picture, current));
    }
    assert.equal(workers.length, 1);
    assert.equal(workers[0].url, "https://tv.example/app/assets/runtime/artwork-palette-worker.js");
    mock.timers.tick(30_000);
    assert.equal(workers[0].terminated, true);
    await renderPaletteAsync(picture, spec);
    assert.equal(workers.length, 2);
  } finally {
    mock.timers.reset();
  }
});

for (const failure of ["error", "timeout", "throw"]) {
  test(`after a worker ${failure} the page computes the colours, without another worker`, async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const { renderPaletteAsync } = await loadClient(failure);
      workers.length = 0;
      onPost = () => {
        if (failure === "throw") throw new Error("not cloned");
      };
      const waiting = [renderPaletteAsync(picture, spec), renderPaletteAsync(picture, spec)];
      if (failure === "error") workers[0].onerror();
      if (failure === "timeout") mock.timers.tick(5_000);
      const expected = renderPalette(picture, spec);
      for (const result of await Promise.all(waiting)) assert.deepEqual(result, expected);
      assert.deepEqual(await renderPaletteAsync(picture, spec), expected);
      assert.equal(workers.length, 1);
      assert.equal(workers[0].terminated, true);
    } finally {
      mock.timers.reset();
    }
  });
}
