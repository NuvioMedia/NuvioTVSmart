import assert from "node:assert/strict";
import { test } from "node:test";
import { tizenAdapter } from "./tizenAdapter.js";

// The packaged Tizen main.js registers the remote keys before the bundle loads
// and sets a flag; the adapter must not repeat the synchronous WRT calls.

function installTvInputDevice() {
  const calls = [];
  globalThis.tizen = {
    tvinputdevice: {
      registerKeyBatch(keys) {
        calls.push(["batch", keys.slice()]);
      },
      registerKey(key) {
        calls.push(["single", key]);
      }
    }
  };
  return calls;
}

test("without the main.js flag the adapter registers the media keys once, in a batch", () => {
  delete globalThis.__NUVIO_TIZEN_MEDIA_KEYS_REGISTERED__;
  const calls = installTvInputDevice();
  tizenAdapter.init();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "batch");
  assert.ok(calls[0][1].includes("MediaPlayPause"));
  assert.ok(calls[0][1].includes("Info"));
});

test("with the main.js flag the adapter skips key registration", () => {
  globalThis.__NUVIO_TIZEN_MEDIA_KEYS_REGISTERED__ = true;
  const calls = installTvInputDevice();
  tizenAdapter.init();
  assert.equal(calls.length, 0);
  delete globalThis.__NUVIO_TIZEN_MEDIA_KEYS_REGISTERED__;
});

test("the Tizen adapter keeps a responsive viewport only on ultrawide panels", () => {
  const previous = {
    document: globalThis.document,
    innerWidth: globalThis.innerWidth,
    innerHeight: globalThis.innerHeight,
    tizen: globalThis.tizen
  };
  const setup = ({ width, height }) => {
    const classes = new Set();
    const viewport = {
      content: "",
      setAttribute(name, value) {
        this[name] = value;
      }
    };
    globalThis.innerWidth = width;
    globalThis.innerHeight = height;
    globalThis.document = {
      querySelector: (selector) => (selector === "meta[name='viewport']" ? viewport : null),
      createElement: () => viewport,
      head: { appendChild: () => {} },
      documentElement: {
        clientWidth: width,
        clientHeight: height,
        classList: {
          add: (name) => classes.add(name),
          remove: (name) => classes.delete(name)
        }
      },
      body: {
        classList: {
          add: (name) => classes.add(name),
          remove: (name) => classes.delete(name)
        }
      }
    };
    delete globalThis.tizen;
    return { viewport, classes };
  };
  try {
    const wide = setup({ width: 2560, height: 1080 });
    tizenAdapter.init();
    assert.equal(
      wide.viewport.content,
      "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"
    );
    assert.ok(wide.classes.has("tizen-tv"));
    assert.ok(wide.classes.has("tizen-ultrawide"));

    const standard = setup({ width: 1920, height: 1080 });
    tizenAdapter.init();
    assert.match(standard.viewport.content, /^width=1920, height=1080,/);
    assert.ok(standard.classes.has("tizen-tv"));
    assert.equal(standard.classes.has("tizen-ultrawide"), false);

    const fullHd = setup({ width: 1280, height: 720 });
    tizenAdapter.init();
    assert.match(fullHd.viewport.content, /^width=1920, height=1080,/);
  } finally {
    if (previous.document === undefined) delete globalThis.document;
    else globalThis.document = previous.document;
    if (previous.innerWidth === undefined) delete globalThis.innerWidth;
    else globalThis.innerWidth = previous.innerWidth;
    if (previous.innerHeight === undefined) delete globalThis.innerHeight;
    else globalThis.innerHeight = previous.innerHeight;
    if (previous.tizen === undefined) delete globalThis.tizen;
    else globalThis.tizen = previous.tizen;
  }
});

test.after(() => {
  delete globalThis.tizen;
});
