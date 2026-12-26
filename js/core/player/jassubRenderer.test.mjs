import assert from "node:assert/strict";
import test, { afterEach, beforeEach, mock } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const script = (text) =>
  `[Script Info]\n[Events]\nDialogue: 0,0:00:01.00,0:00:09.00,D,,0,0,0,,${text}`;
const request = (text, options = {}) => ({
  body: script(text),
  isCurrentSelection: () => true,
  ...options
});
const settle = async () => {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
};

// One file, so that every test gets its own copy of the loader too: it remembers failures.
const bundle = await build({
  entryPoints: [fileURLToPath(new URL("./jassubRenderer.js", import.meta.url))],
  bundle: true,
  write: false,
  format: "esm",
  plugins: [
    {
      name: "tv-fonts",
      setup({ onLoad }) {
        onLoad({ filter: /systemFonts\.js$/ }, () => ({
          contents:
            "export const createSystemFonts = () => (...request) => globalThis.tvFonts(...request);"
        }));
      }
    }
  ]
});
let copies = 0;
const importRenderer = () =>
  import(
    `data:text/javascript,${encodeURIComponent(`${bundle.outputFiles[0].text}\n// ${(copies += 1)}`)}`
  );

let page;

/** A page with just enough of a browser for the loader and the renderer. */
function createPage() {
  const state = {
    instances: [],
    requests: [],
    missing: "",
    empty: "",
    start: () => Promise.resolve(),
    tvFonts: async () => null,
    now: 0
  };
  class FakeJassub {
    constructor(options) {
      this.options = options;
      this.busy = false;
      this.timeOffset = 0;
      this.draws = [];
      this.tracks = [];
      this.fonts = [];
      this.debug = options.debug ? {} : null;
      this.destroyed = false;
      this.drawing = () => this.debug.onsubtitleFrameCallback();
      this.hang = () => {
        this.busy = true;
        this.drawing = () => {};
      };
      this.renderer = {
        setTrack: async (content) => {
          this.tracks.push(content);
          await this.settingTrack;
        },
        addFonts: async (fonts) => {
          this.fontCalls = (this.fontCalls || 0) + 1;
          this.fonts.push(...fonts);
          await this.addingFonts;
        }
      };
      this.ready = state.start(options);
      state.instances.push(this);
    }
    async manualRender(data, repaint) {
      this.draws.push({ ...data, repaint });
      this.drawing();
    }
    async destroy() {
      this.destroyed = true;
    }
  }
  const globals = {
    tvFonts: (...request) => state.tvFonts(...request),
    Worker: class {},
    ResizeObserver: class {},
    OffscreenCanvas: class {},
    HTMLCanvasElement: class {
      transferControlToOffscreen() {}
    },
    JASSUB: FakeJassub,
    XMLHttpRequest: class {
      open(_, url) {
        this.url = url;
        state.requests.push(url);
      }
      send() {
        // What a file:// request reports, also for a missing file.
        this.status = 0;
        const missing = state.missing && this.url.includes(state.missing);
        const empty = state.empty && this.url.includes(state.empty);
        this.response = missing ? null : new ArrayBuffer(empty ? 0 : 8);
        queueMicrotask(() => (missing ? this.onerror() : this.onload()));
      }
    },
    document: {
      baseURI: "file:///app/index.html",
      createElement: () => ({
        style: {},
        remove() {
          this.removed = true;
        }
      })
    },
    requestAnimationFrame: (callback) => setTimeout(callback, 16),
    cancelAnimationFrame: (id) => clearTimeout(id)
  };
  state.previous = Object.keys(globals).map((name) => [
    name,
    Object.getOwnPropertyDescriptor(globalThis, name)
  ]);
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  return state;
}

beforeEach(() => {
  page = createPage();
  mock.timers.enable({ apis: ["setTimeout"] });
  mock.method(performance, "now", () => page.now);
});

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
  for (const [name, descriptor] of page.previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

async function pass(milliseconds) {
  for (let left = milliseconds; left > 0; left -= 16) {
    page.now += 16;
    mock.timers.tick(16);
    await settle();
  }
}

async function createRenderer(options = {}) {
  const { createJassubRenderer } = options.module || (await importRenderer());
  const playback = { time: 5, paused: false, current: true, failures: [] };
  // Only what Chromium 85 has: no replaceChildren().
  const container = { nodes: [], appendChild: (node) => container.nodes.push(node) };
  const renderer = createJassubRenderer({
    body: script("One"),
    container,
    selectionToken: 3,
    isCurrentSelection: () => playback.current,
    getCurrentTime: () => playback.time,
    isPaused: () => playback.paused,
    getPlaybackRate: () => 1,
    getPicture: () =>
      playback.picture === undefined
        ? { left: 0, top: 140, width: 1920, height: 800 }
        : playback.picture,
    readAttachedFonts: async () => [],
    onFailure: (error) => playback.failures.push(error.message),
    ...options
  });
  return { renderer, playback, container };
}

/** Whether the next script would still use JASSUB in this app. */
async function assertAvailable(module, expected) {
  const { renderer } = await createRenderer({ module });
  const result = await renderer.init();
  assert.equal(result.ok, expected);
  if (!expected) assert.equal(result.error, "ass-renderer-unsupported");
  renderer.destroy();
}

test("starts with packaged files only and draws with the playback clock", async () => {
  const { renderer, playback, container } = await createRenderer();
  assert.deepEqual(await renderer.init(), { ok: true, superseded: false });
  const [instance] = page.instances;
  const { options } = instance;
  assert.match(options.wasmUrl, /^blob:/);
  assert.equal(options.modernWasmUrl, options.wasmUrl);
  assert.equal(options.modernWasmWorkerUrl, options.wasmWorkerUrl);
  assert.equal(options.workerUrl, "file:///app/assets/libs/jassub/worker.js");
  assert.equal(options.wasmWorkerUrl, "file:///app/assets/libs/jassub/jassub-worker.js");
  assert.equal(options.queryFonts, false);
  assert.equal(options.defaultFont, "Liberation Sans");
  assert.equal(options.fonts.length, 2);
  // The defaults are 128 MB, 3000 glyphs and 2160 lines.
  assert.equal(options.libassMemoryLimit, 32);
  assert.equal(options.libassGlyphLimit, 1000);
  assert.equal(options.maxRenderHeight, 1080);
  assert.ok(page.requests.every((url) => url.startsWith("file:///app/assets/libs/jassub/")));

  playback.time = 5.1;
  await pass(320);
  const last = instance.draws.at(-1);
  assert.ok(last.mediaTime > 5.2 && last.mediaTime < 5.45, String(last.mediaTime));
  assert.deepEqual([last.width, last.height], [1920, 800]);
  assert.equal(container.nodes[0].style.top, "140px");
  assert.equal(renderer.supportsPlacement, false);
  assert.equal(renderer.setPlacement, undefined);

  renderer.destroy();
  const { length } = instance.draws;
  await pass(320);
  assert.equal(instance.destroyed, true);
  assert.equal(instance.draws.length, length);
});

test("a pause draws once more after a change and otherwise rests", async () => {
  const { renderer, playback } = await createRenderer();
  playback.paused = true;
  await renderer.init();
  const [instance] = page.instances;
  await pass(1000);
  const { length } = instance.draws;
  await pass(2000);
  assert.equal(instance.draws.length, length);
  renderer.setDelay(1500);
  await pass(200);
  assert.equal(instance.timeOffset, -1.5);
  assert.equal(instance.draws.length, length + 1);
  assert.equal(instance.draws.at(-1).repaint, true);
  renderer.destroy();
});

test("the next script goes into the same worker, and the latest request wins", async () => {
  const { renderer } = await createRenderer();
  await renderer.init();
  const [instance] = page.instances;
  const next = (text) => request(text, { selectionToken: 4 });
  const first = renderer.setBody(next("Two"), () => true);
  const second = renderer.setBody(next("Three"), () => true);
  assert.equal(renderer.sourceBody, script("Three"));
  assert.equal((await first).superseded, true);
  assert.deepEqual(await second, { ok: true, superseded: false });
  assert.deepEqual(instance.tracks, [script("Three")]);
  assert.equal(renderer.token, 4);
  assert.equal(page.instances.length, 1);

  const old = await renderer.setBody(next("Four"), () => false);
  assert.equal(old.error, "ass-renderer-stale");
  assert.equal(instance.tracks.length, 1);
  renderer.destroy();
});

test("the fonts of the video file join in one call, also during a pause", async () => {
  let give = null;
  let reads = 0;
  const { renderer, playback } = await createRenderer({
    readAttachedFonts: () => {
      reads += 1;
      return new Promise((resolve) => (give = resolve));
    }
  });
  playback.paused = true;
  playback.picture = null;
  await renderer.init();
  const [instance] = page.instances;
  await pass(2000);
  assert.equal(reads, 0, "the video still loads its start");
  playback.picture = undefined;
  await pass(2000);
  const { length } = instance.draws;
  assert.ok(length > 0, "the text does not wait for the fonts");
  const fonts = [new Uint8Array(4), new Uint8Array(5)];
  give(fonts);
  await pass(1000);
  assert.deepEqual(instance.fonts, fonts);
  assert.equal(instance.fontCalls, 1);
  assert.ok(instance.draws.length > length);
  assert.ok(instance.draws.slice(length).every(({ repaint }) => repaint));

  // The worker keeps them for the next part of the track.
  await renderer.setBody(request("Two"), () => true);
  playback.picture = { left: 0, top: 0, width: 1920, height: 1080 };
  await pass(2000);
  assert.equal(reads, 1);
  renderer.destroy();
});

test("without the fonts of the video file the script stays as it is", async () => {
  const warn = mock.method(console, "warn", () => {});
  const module = await importRenderer();
  const cases = {
    none: { read: async () => [], warnings: 0 },
    failed: { read: () => Promise.reject(new Error("offline")), warnings: 1 },
    "no answer": {
      read: async () => {
        page.instances.at(-1).addingFonts = new Promise(() => {});
        return [new Uint8Array(4)];
      },
      warnings: 1
    }
  };
  for (const [name, { read, warnings }] of Object.entries(cases)) {
    warn.mock.resetCalls();
    const { renderer, playback } = await createRenderer({ module, readAttachedFonts: read });
    assert.equal((await renderer.init()).ok, true, name);
    await pass(9000);
    assert.equal(warn.mock.callCount(), warnings, name);
    assert.equal(renderer.active, true, name);
    assert.deepEqual(playback.failures, [], name);
    renderer.destroy();
  }
  await assertAvailable(module, true);
});

test("the end of the renderer ends the reading of fonts", async () => {
  const warn = mock.method(console, "warn", () => {});
  let give = null;
  let signal = null;
  const { renderer } = await createRenderer({
    readAttachedFonts: (current) => {
      signal = current;
      return new Promise((resolve) => (give = resolve));
    }
  });
  await renderer.init();
  await pass(200);
  assert.equal(signal.aborted, false);
  renderer.destroy();
  assert.equal(signal.aborted, true);
  give([new Uint8Array(4)]);
  await pass(200);
  assert.deepEqual(page.instances[0].fonts, []);
  assert.equal(warn.mock.callCount(), 0);
});

test("a script without dialogue is only accepted as part of an embedded track", async () => {
  const empty = "[Script Info]\n[Events]\n";
  const external = await createRenderer({ body: empty });
  assert.equal((await external.renderer.init()).error, "ass-renderer-empty-script");
  // libass skips these lines, and ass.js shows them.
  for (const line of ["dialogue:", "Dialogue :"]) {
    const { renderer } = await createRenderer({ body: script("One").replace("Dialogue:", line) });
    assert.equal((await renderer.init()).error, "ass-renderer-empty-script", line);
  }
  const indented = await createRenderer({ body: script("One").replace("Dialogue:", " Dialogue:") });
  assert.equal((await indented.renderer.init()).ok, true);
  indented.renderer.destroy();
  const embedded = await createRenderer({ body: empty, allowEmpty: true });
  assert.equal((await embedded.renderer.init()).ok, true);
  embedded.renderer.destroy();
});

test("a script with letters that no font has is refused, and JASSUB stays available", async () => {
  mock.method(console, "warn", () => {});
  const module = await importRenderer();
  // Old Mac line ends must not hide the letters.
  for (const body of [script("日本"), script("日本").replace(/\n/g, "\r")]) {
    const { renderer } = await createRenderer({ module, body });
    assert.equal((await renderer.init()).error, "ass-renderer-missing-letters");
    assert.equal(page.instances.length, 0);
    assert.equal(renderer.reusable, false);
  }
  await assertAvailable(module, true);
});

test("a missing or empty file, a rejected start and a silent worker disable JASSUB", async () => {
  const cases = {
    "missing file": () => (page.missing = "LiberationSans-Bold"),
    "empty file": () => (page.empty = "jassub-worker.wasm"),
    "rejected start": () => (page.start = () => Promise.reject(new Error("no memory"))),
    "silent worker": () => (page.start = () => new Promise(() => {}))
  };
  for (const [name, prepare] of Object.entries(cases)) {
    prepare();
    const module = await importRenderer();
    const { renderer, container } = await createRenderer({ module });
    const starting = renderer.init();
    await settle();
    await pass(8300);
    assert.equal((await starting).error, "ass-renderer-load-failed", name);
    assert.equal(renderer.reusable, false, name);
    assert.ok(
      container.nodes.every(({ removed }) => removed),
      name
    );
    Object.assign(page, { missing: "", empty: "", start: () => Promise.resolve() });
    await assertAvailable(module, false);
  }
});

test("an answer still counts when the TV was suspended during the start", async () => {
  let answer = null;
  page.start = () => new Promise((resolve) => (answer = resolve));
  const { renderer } = await createRenderer();
  const starting = renderer.init();
  await settle();
  // One late timer, as after standby. The answer waits behind it.
  page.now += 60000;
  mock.timers.tick(60000);
  await settle();
  answer();
  assert.equal((await starting).ok, true);
  renderer.destroy();
});

test("a start that is given up neither waits nor disables JASSUB", async () => {
  page.start = () => new Promise(() => {});
  const module = await importRenderer();
  const { renderer } = await createRenderer({ module });
  const starting = renderer.init();
  await settle();
  renderer.destroy();
  assert.equal((await starting).ok, false);
  assert.equal(page.instances[0].destroyed, true);
  page.start = () => Promise.resolve();
  await assertAvailable(module, true);
});

test("a script that libass rejects does not disable JASSUB", async () => {
  const module = await importRenderer();
  page.start = () => Promise.reject(new Error("JASSUB: libass rejected the subtitle content"));
  const { renderer } = await createRenderer({ module });
  assert.equal((await renderer.init()).error, "ass-renderer-load-failed");
  page.start = () => Promise.resolve();
  await assertAvailable(module, true);
});

test("a browser that cannot run the WASM build is not supported", async () => {
  const validate = mock.method(WebAssembly, "validate", () => false);
  await assertAvailable(await importRenderer(), false);
  validate.mock.restore();
  const memory = mock.method(WebAssembly, "Memory", () => {
    throw new RangeError("no shared memory");
  });
  await assertAvailable(await importRenderer(), false);
  memory.mock.restore();
  for (const name of ["Worker", "ResizeObserver", "OffscreenCanvas", "FinalizationRegistry"]) {
    const value = globalThis[name];
    globalThis[name] = undefined;
    try {
      await assertAvailable(await importRenderer(), false);
    } finally {
      globalThis[name] = value;
    }
  }
  assert.equal(page.requests.length, 0);
  await assertAvailable(await importRenderer(), true);
});

test("a script that arrives during the start waits for the same worker", async () => {
  let finish;
  page.start = () => new Promise((resolve) => (finish = resolve));
  const { renderer } = await createRenderer();
  const first = renderer.init();
  await settle();
  assert.equal(renderer.reusable, true);
  const second = renderer.setBody(request("Two"), () => true);
  await settle();
  assert.deepEqual(page.instances[0].tracks, []);
  finish();
  assert.deepEqual(await first, { ok: true, superseded: true });
  assert.deepEqual(await second, { ok: true, superseded: false });
  assert.deepEqual(page.instances[0].tracks, [script("Two")]);
  assert.equal(page.instances.length, 1);
  renderer.destroy();

  // The start fails: only the latest request has to go on with ass.js.
  page.start = () => Promise.reject(new Error("no memory"));
  const failed = await createRenderer();
  const lost = failed.renderer.init();
  const waiting = failed.renderer.setBody(request("Two"), () => true);
  assert.equal((await lost).superseded, true);
  assert.equal((await waiting).ok, false);
  assert.equal((await waiting).superseded, false);
  assert.deepEqual(failed.playback.failures, []);
});

test("libass gets the script without a byte order mark, NUL characters and old line ends", async () => {
  const body = `\uFEFF${script("a\0b").replace(/\n/g, "\r\n")}`;
  const { renderer } = await createRenderer({ body });
  await renderer.init();
  assert.equal(page.instances[0].options.subContent, script("ab"));
  renderer.destroy();
});

test("the SDH filter works for the first and for the next script", async () => {
  const { renderer } = await createRenderer({ body: script("[door opens]"), stripSdh: true });
  await renderer.init();
  const [instance] = page.instances;
  assert.doesNotMatch(instance.options.subContent, /door/);
  await renderer.setBody(request("[door shuts]"), () => true);
  await renderer.setBody(request("[door shuts]", { stripSdh: true }), () => true);
  assert.match(instance.tracks[0], /door/);
  assert.doesNotMatch(instance.tracks[1], /door/);
  renderer.destroy();
});

test("the worker gets TV fonts for letters that the default font lacks", async () => {
  page.tvFonts = async (letters) => [String.fromCodePoint(...letters)];
  const { renderer } = await createRenderer({ body: script("a日") });
  await renderer.init();
  const [instance] = page.instances;
  // The first font of a family is the one libass prefers.
  assert.equal(instance.options.fonts.length, 3);
  assert.equal(instance.options.fonts[2], "日");
  await renderer.setBody(request("b한"), () => true);
  assert.deepEqual(instance.fonts, ["한"]);
  assert.equal(instance.tracks.length, 1);

  // The answer for a request that is out of date is not a refusal.
  let current = true;
  page.tvFonts = async () => {
    current = false;
    return null;
  };
  const old = await renderer.setBody(request("☃"), () => current);
  assert.equal(old.error, "ass-renderer-stale");
  renderer.destroy();
});

test("TV fonts are given up after 8 seconds or when the player closes, but not JASSUB", async () => {
  const module = await importRenderer();
  const { renderer } = await createRenderer({ module });
  await renderer.init();
  let isWanted = null;
  page.tvFonts = (letters, stillWanted) => {
    isWanted = stillWanted;
    return new Promise(() => {});
  };
  const slow = renderer.setBody(request("日"), () => true);
  await pass(7500);
  assert.equal(isWanted(), true);
  await pass(800);
  assert.equal((await slow).error, "ass-renderer-missing-letters");
  assert.equal(isWanted(), false);
  assert.equal(renderer.reusable, true);

  void renderer.setBody(request("日"), () => true);
  await settle();
  assert.equal(isWanted(), true);
  renderer.destroy();
  await settle();
  assert.equal(isWanted(), false);
  await assertAvailable(module, true);
});

test("a repaint follows every change, also when the worker is busy at first", async () => {
  const { renderer, playback, container } = await createRenderer();
  playback.paused = true;
  await renderer.init();
  const [instance] = page.instances;
  const repaints = () => instance.draws.filter(({ repaint }) => repaint).length;
  await pass(1000);
  let before = repaints();
  await renderer.setBody(request("Two"), () => true);
  await pass(1000);
  // Now and once more when the canvas has its size.
  assert.equal(repaints(), before + 2);

  before = repaints();
  instance.busy = true;
  renderer.setDelay(500);
  await pass(500);
  assert.equal(repaints(), before);
  instance.busy = false;
  await pass(200);
  assert.equal(repaints(), before + 1);

  playback.picture = { left: 240, top: 0, width: 1440, height: 1080 };
  await pass(1500);
  assert.equal(instance.draws.at(-1).width, 1440);
  assert.equal(container.nodes[0].style.left, "240px");
  assert.equal(repaints(), before + 3);
  renderer.destroy();
});

test("a picture that is not known yet does not stop the subtitles", async () => {
  const { renderer, playback } = await createRenderer();
  playback.picture = null;
  await renderer.init();
  const [instance] = page.instances;
  await pass(500);
  assert.equal(instance.draws.length, 0);
  playback.picture = undefined;
  await pass(100);
  assert.equal(instance.draws.at(-1).height, 800);

  // A long seek: the last picture stays.
  playback.picture = null;
  playback.time = 60;
  await pass(3000);
  assert.ok(instance.draws.at(-1).mediaTime >= 60);
  assert.equal(instance.draws.at(-1).height, 800);
  assert.deepEqual(playback.failures, []);
  renderer.destroy();
});

test("hidden subtitles are not drawn", async () => {
  const { renderer, container } = await createRenderer();
  await renderer.init();
  const [instance] = page.instances;
  renderer.hide();
  const { length } = instance.draws;
  await pass(500);
  assert.equal(instance.draws.length, length);
  assert.equal(container.nodes[0].style.visibility, "hidden");
  renderer.show();
  await pass(100);
  assert.ok(instance.draws.length > length);
  renderer.destroy();
});

test("draws that fail or never end are reported once", async () => {
  const module = await importRenderer();
  const failing = await createRenderer({ module });
  await failing.renderer.init();
  page.instances[0].drawing = () => {};
  await pass(500);
  assert.deepEqual(failing.playback.failures, ["JASSUB cannot draw"]);
  assert.equal(page.instances[0].destroyed, true);
  await assertAvailable(module, false);

  // A few failed draws are no reason to stop when others work.
  const uneven = await createRenderer();
  await uneven.renderer.init();
  const { debug } = page.instances[1];
  let draws = 0;
  page.instances[1].drawing = () => (draws += 1) % 3 || debug.onsubtitleFrameCallback();
  await pass(500);
  assert.ok(draws > 15, String(draws));
  assert.deepEqual(uneven.playback.failures, []);
  // During a pause no later draw would replace the failed one.
  uneven.playback.paused = true;
  await pass(500);
  draws = 0;
  page.instances[1].drawing = () => (draws += 1) === 1 || debug.onsubtitleFrameCallback();
  uneven.renderer.setDelay(0);
  await pass(500);
  assert.equal(draws, 2);
  uneven.renderer.destroy();

  const hanging = await createRenderer();
  await hanging.renderer.init();
  // Also after a script that was loaded without a problem.
  await hanging.renderer.setBody(request("Two"), () => true);
  // A slow worker, which always finishes something, does not hang.
  page.instances[2].hang();
  for (let draw = 0; draw < 10; draw += 1) {
    await pass(1000);
    page.instances[2].debug.onsubtitleFrameCallback();
  }
  assert.deepEqual(hanging.playback.failures, []);
  // A TV in standby stops the page too. That is not a worker that hangs.
  await pass(100);
  page.now += 600000;
  await pass(5000);
  assert.deepEqual(hanging.playback.failures, []);
  await pass(1500);
  assert.deepEqual(hanging.playback.failures, ["JASSUB stopped drawing"]);
});

test("a worker that stops while it loads a script fails that request", async () => {
  const { renderer, playback } = await createRenderer();
  await renderer.init();
  const [instance] = page.instances;
  instance.settingTrack = new Promise(() => {});
  instance.hang();
  const update = renderer.setBody(request("Two"), () => true);
  await pass(6500);
  assert.equal((await update).ok, false);
  assert.deepEqual(playback.failures, []);
  assert.equal(renderer.reusable, false);
});
