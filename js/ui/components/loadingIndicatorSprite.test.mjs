import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const { resolveLoaderSpriteDelay, loaderSpriteFramesFor } = await import("./loadingIndicator.js");

test("a sprite that replaces a running arc keeps the current frame", () => {
  const node = {
    querySelector: (selector) =>
      selector === ".nuvio-loading-indicator-arc"
        ? { getAnimations: () => [{ currentTime: 500 }] }
        : null
  };

  assert.equal(resolveLoaderSpriteDelay(node), "-500ms");
});

test("a fresh loader starts the sprite at frame zero", () => {
  assert.equal(resolveLoaderSpriteDelay({ querySelector: () => null }), "0ms");
  assert.equal(
    resolveLoaderSpriteDelay({
      querySelector: () => ({ getAnimations: () => [] })
    }),
    "0ms"
  );
  assert.equal(resolveLoaderSpriteDelay(null), "0ms");
});

test("modern TVs keep 60 fps, constrained and legacy TVs get the smaller strip", () => {
  assert.equal(
    loaderSpriteFramesFor({
      isTvRuntime: true,
      isPerformanceConstrained: false,
      isLegacyTvRuntime: false
    }),
    120
  );
  assert.equal(
    loaderSpriteFramesFor({
      isTvRuntime: true,
      isPerformanceConstrained: true,
      isLegacyTvRuntime: false
    }),
    60
  );
  assert.equal(
    loaderSpriteFramesFor({
      isTvRuntime: true,
      isPerformanceConstrained: false,
      isLegacyTvRuntime: true
    }),
    60
  );
});

test("css pauses the hidden SVG arc animation after switching to the loader sprite", async () => {
  const cssSource = await readFile(
    new URL("../../../css/components-06.css", import.meta.url),
    "utf8"
  );
  assert.match(
    cssSource,
    /\.nuvio-loading-indicator\.has-loader-sprite\s+\.nuvio-loading-indicator-arc\s*\{[^}]*animation:\s*none;/
  );
});

async function createLoaderHarness() {
  const source = await readFile(new URL("./loadingIndicator.js", import.meta.url), "utf8");
  const canvases = [];
  const colors = [];
  const encodings = [];
  const idle = [];
  const classes = new Set();
  const styles = new Map();
  const mountedNode = {
    classList: {
      add: (name) => classes.add(name),
      contains: (name) => classes.has(name),
      remove: (name) => classes.delete(name),
      toggle: (name, force) => (force ? classes.add(name) : classes.delete(name))
    },
    style: {
      setProperty: (name, value) => styles.set(name, value),
      removeProperty: (name) => styles.delete(name)
    },
    querySelector: (selector) =>
      selector === ".nuvio-loading-indicator-arc"
        ? {
            // Simulates animation: none clearing active animations once has-loader-sprite is added.
            getAnimations: () => (classes.has("has-loader-sprite") ? [] : [{ currentTime: 420 }])
          }
        : null
  };

  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    devicePixelRatio: 2,
    URL: {
      createObjectURL: (blob) => `blob:${blob.name}`,
      revokeObjectURL: () => {}
    },
    renderBrandWordmarkImage: () => "",
    isModernTvProfile: () => false,
    getTvArtworkPixelRatio: () => 1,
    getTvRuntimePerformanceProfile: () => ({
      isTvRuntime: true,
      isPerformanceConstrained: true,
      isLegacyTvRuntime: true
    }),
    window: {},
    requestIdleCallback: (cb) => idle.push(cb),
    document: {
      querySelectorAll: (selector) =>
        selector === ".home-loading-spinner, .player-buffering-ring" ? [mountedNode] : []
    }
  });
  context.document.createElement = (tag) => {
    assert.equal(tag, "canvas");
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        scale() {},
        createLinearGradient: () => ({ addColorStop: (_, color) => colors.push(color) }),
        save() {},
        translate() {},
        beginPath() {},
        arc() {},
        stroke() {},
        restore() {}
      }),
      toBlob: (cb) => encodings.push(cb)
    };
    canvases.push(canvas);
    return canvas;
  };
  context.globalThis = context;

  vm.runInContext(
    `${source.replace(/^import [\s\S]*?from "[^"]+";\s*$/gm, "").replace(/^export /gm, "")}
globalThis.__loaderApi = { scheduleLoaderSprite, renderLoadingIndicator, syncLoadingIndicatorPalette };`,
    context
  );

  const finish = async (name, index = 0) => {
    const [resolve] = encodings.splice(index, 1);
    resolve(name ? { name } : null);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { ...context.__loaderApi, idle, finish, canvases, colors, classes, styles };
}

test("loader sprite caps DPR via getTvArtworkPixelRatio and captures SVG delay before pausing the arc", async () => {
  const { scheduleLoaderSprite, idle, finish, canvases, classes, styles } =
    await createLoaderHarness();
  scheduleLoaderSprite();
  idle.shift()();
  await finish("loader-sprite");
  const [createdCanvas] = canvases;

  // 60 frames as 5 rows of 12: a sheet wider than the screen is cropped and
  // stretched on Tizen 4.
  assert.equal(createdCanvas.width, 96 * 12);
  assert.equal(createdCanvas.height, 96 * 5);
  assert.equal(classes.has("has-loader-sprite"), true);
  assert.equal(styles.get("--loader-sprite"), "url(blob:loader-sprite)");
  assert.equal(styles.get("--loader-sprite-delay"), "-420ms");

  // Re-applying the cached strip must not move the paused strip back to frame 0.
  scheduleLoaderSprite();
  assert.equal(styles.get("--loader-sprite-delay"), "-420ms");
});

test("Home and the player share one sprite until PNG encoding finishes", async () => {
  const { renderLoadingIndicator, syncLoadingIndicatorPalette, idle, finish, canvases, styles } =
    await createLoaderHarness();
  const home = () => renderLoadingIndicator({ className: "home-loading-spinner" });
  home();
  home();
  assert.equal(idle.length, 1);
  idle.shift()();

  // Startup can reapply the splash colors while the first PNG is pending.
  syncLoadingIndicatorPalette({ "--secondary-color": "#f5f5f5" });
  assert.equal(idle.length, 0);
  assert.doesNotMatch(home(), /has-loader-sprite/);
  renderLoadingIndicator({ className: "player-buffering-ring" });
  assert.equal(idle.length, 0);
  assert.equal(canvases.length, 1);
  await finish("first");

  assert.equal(styles.get("--loader-sprite"), "url(blob:first)");
  assert.match(home(), /has-loader-sprite/);
});

test("a theme change before drawing uses the original idle callback", async () => {
  const { scheduleLoaderSprite, syncLoadingIndicatorPalette, idle, finish, colors } =
    await createLoaderHarness();
  scheduleLoaderSprite();
  syncLoadingIndicatorPalette({ "--secondary-color": "#123456" });
  assert.equal(idle.length, 1);
  idle.shift()();
  assert.deepEqual(colors, ["#123456"]);
  await finish("new");
});

test("a late sprite cannot replace a newer theme", async () => {
  const { scheduleLoaderSprite, syncLoadingIndicatorPalette, idle, finish, styles } =
    await createLoaderHarness();
  scheduleLoaderSprite();
  idle.shift()();
  syncLoadingIndicatorPalette({ "--secondary-color": "#123456" });
  idle.shift()();

  await finish("new", 1);
  await finish("old");
  assert.equal(styles.get("--loader-sprite"), "url(blob:new)");
});

test("finishing an old gradient keeps the new one in flight", async () => {
  const { syncLoadingIndicatorPalette, idle, finish, styles } = await createLoaderHarness();
  const first = { "--accent-gradient": "linear-gradient(#123456, #234567)" };
  const next = { "--accent-gradient": "linear-gradient(#123456, #345678)" };
  syncLoadingIndicatorPalette(first);
  idle.shift()();
  syncLoadingIndicatorPalette(next);
  idle.shift()();

  await finish("old");
  assert.equal(styles.has("--loader-sprite"), false);
  syncLoadingIndicatorPalette(next);
  assert.equal(idle.length, 0);
  await finish("new");
  assert.equal(styles.get("--loader-sprite"), "url(blob:new)");
});

test("returning to the original theme before the next draw reuses its PNG", async () => {
  for (const ready of [true, false]) {
    const { scheduleLoaderSprite, syncLoadingIndicatorPalette, idle, finish, canvases, styles } =
      await createLoaderHarness();
    scheduleLoaderSprite();
    idle.shift()();
    syncLoadingIndicatorPalette({ "--secondary-color": "#123456" });
    syncLoadingIndicatorPalette({ "--secondary-color": "#f5f5f5" });

    if (ready) await finish("original");
    idle.shift()();
    assert.equal(canvases.length, 1);
    if (!ready) await finish("original");
    assert.equal(styles.get("--loader-sprite"), "url(blob:original)");
  }
});

test("a failed PNG leaves the SVG running and allows another request", async () => {
  const { scheduleLoaderSprite, idle, finish, classes } = await createLoaderHarness();
  scheduleLoaderSprite();
  idle.shift()();
  await finish(null);
  assert.equal(classes.has("has-loader-sprite"), false);

  scheduleLoaderSprite();
  idle.shift()();
  await finish("retry");
  assert.equal(classes.has("has-loader-sprite"), true);
});
