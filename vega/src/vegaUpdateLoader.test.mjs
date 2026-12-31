import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import JSZip from "jszip";

const SHELL = "0123456789abcdef0123456789abcdef";
const TAG = "1.6.6";

const { outputFiles } = await build({
  entryPoints: [new URL("../update/bootstrap.js", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser"
});
const loaderCode = outputFiles[0].text;

const files = {
  "app.bundle.js": "window.entry = 'main 1.6.6';",
  "chunks/player.js": "window.player = true;",
  "chunks/settings.js": "window.settings = true;",
  "css/bundle.css": ".x { background: url(../assets/bg.png); }",
  "res/i18n/en.js": "document.currentScript.messages = { hi: 'Hi' };",
  "res/i18n/it.js": "document.currentScript.messages = { hi: 'Ciao' };"
};

async function makePackage({
  tag = TAG,
  version = TAG,
  shell = SHELL,
  main = files["app.bundle.js"],
  extra = {}
} = {}) {
  const zip = new JSZip();
  zip.file("manifest.json", JSON.stringify({ shell, version }));
  for (const [name, content] of Object.entries({ ...files, "app.bundle.js": main, ...extra }))
    zip.file(name, content);
  const bytes = await zip.generateAsync({ type: "uint8array" });
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  const digest = "sha256:" + Buffer.from(hash).toString("hex");
  const name = `NuvioTV-Vega-UI-${tag}-${shell}.zip`;
  const url = "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/" + tag + "/" + name;
  const asset = {
    name,
    digest,
    size: buffer.byteLength,
    state: "uploaded",
    browser_download_url: url
  };
  return {
    buffer,
    bufferBytes: bytes,
    asset,
    name,
    url,
    release: {
      tag_name: tag,
      draft: false,
      prerelease: false,
      assets: [asset, vpkgAsset(tag)]
    }
  };
}

function vpkgAsset(tag) {
  const name = `NuvioTV-Vega-armv7-${tag}.vpkg`;
  return {
    name,
    digest: "sha256:" + "1".repeat(64),
    size: 123,
    state: "uploaded",
    browser_download_url:
      `https://github.com/NuvioMedia/NuvioTVSmart/releases/download/${tag}/` + name
  };
}

function createStorage(initial) {
  const map = new Map();
  if (initial) map.set("nuvio.vega.update.v1", JSON.stringify(initial));
  return {
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    _read: () => JSON.parse(map.get("nuvio.vega.update.v1") || "{}")
  };
}

function createIndexedDB(stores) {
  return {
    open(name) {
      const request = {};
      let data = stores.get(name);
      if (!data) {
        data = new Map();
        stores.set(name, data);
      }
      queueMicrotask(() => {
        request.result = {
          createObjectStore() {},
          close() {},
          transaction() {
            const tx = {};
            tx.objectStore = () => ({
              put(value, key) {
                data.set(key, value);
                queueMicrotask(() => tx.oncomplete?.());
                return {};
              },
              get(key) {
                const getter = {};
                queueMicrotask(() => {
                  getter.result = data.get(key);
                  tx.oncomplete?.();
                });
                return getter;
              }
            });
            return tx;
          }
        };
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  };
}

function createWorld({
  storage,
  stores,
  fetchImpl = async () => {
    throw Error("offline");
  },
  buildMeta = { shell: SHELL, version: "1.6.5" }
} = {}) {
  const calls = [];
  const reloads = [];
  const blobs = new Map();
  const timers = new Map();
  let blobId = 0;
  let timerId = 0;
  const head = [];
  const link = { href: "css/bundle.css", disabled: false };
  const document = {
    head: { appendChild: (node) => head.push(node) },
    querySelector: (selector) => (selector === 'link[href="css/bundle.css"]' ? link : null),
    createElement: (tagName) => ({ tagName, textContent: "" })
  };
  const URL = {
    createObjectURL(blob) {
      const value = `blob:${++blobId}`;
      blobs.set(value, blob);
      return value;
    },
    revokeObjectURL(value) {
      blobs.delete(value);
    }
  };
  const guard = {
    writeAppBundleScript(defer) {
      calls.push(["bundled", defer]);
    },
    loadScript(source) {
      calls.push(["script", source]);
    },
    ready(...args) {
      calls.push(["ready", ...args]);
    }
  };
  const window = {
    __NUVIO_VEGA_BUILD__: buildMeta,
    NuvioBootGuard: guard,
    crypto,
    indexedDB: null,
    localStorage: storage,
    releaseFetched: null,
    dispatchEvent() {}
  };
  const indexedDB = createIndexedDB(stores);
  window.indexedDB = indexedDB;
  const location = { reload: () => reloads.push(true) };
  const run = new Function(
    "window",
    "document",
    "localStorage",
    "indexedDB",
    "fetch",
    "location",
    "URL",
    "Blob",
    "crypto",
    "setTimeout",
    "clearTimeout",
    "AbortSignal",
    "Event",
    loaderCode
  );
  run(
    window,
    document,
    storage,
    indexedDB,
    fetchImpl,
    location,
    URL,
    Blob,
    crypto,
    (fn, ms) => {
      const id = ++timerId;
      timers.set(id, { fn, ms });
      return id;
    },
    (id) => timers.delete(id),
    AbortSignal,
    Event
  );
  return { window, calls, reloads, blobs, timers, head, link };
}

async function waitFor(predicate, label, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) =>
      attempt++ < 50 ? setImmediate(resolve) : setTimeout(resolve, 5)
    );
  }
  if (predicate()) return;
  throw Error("Timed out waiting for " + label);
}

test("Vega loader starts the packaged bundle when no update is staged", async () => {
  const world = createWorld({ storage: createStorage(), stores: new Map() });
  await waitFor(() => world.calls.length > 0, "bundled startup");
  assert.deepEqual(world.calls, [["bundled", false]]);
  assert.equal(world.timers.size, 0);
});

test("Vega loader stages, trials and keeps an automatic UI update", async () => {
  const storage = createStorage();
  const stores = new Map();
  const pkg = await makePackage();
  const progress = [];
  const fetchImpl = async (url) => {
    if (url.includes("/releases/latest"))
      return { ok: true, status: 200, json: async () => pkg.release };
    if (url === pkg.url)
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => pkg.buffer.slice(0),
        headers: { get: () => null }
      };
    throw Error("Unexpected URL " + url);
  };
  const first = createWorld({ storage, stores, fetchImpl });
  await waitFor(() => first.calls.length > 0, "bundled startup");
  const api = first.window.__NUVIO_VEGA_UPDATE__;
  assert.equal(api.available, true);
  assert.equal(api.enabled(), false);
  api.enable(true);
  assert.equal(api.enabled(), true);
  const selected = api.packageFor(pkg.release);
  assert.deepEqual(selected, {
    tag: TAG,
    url: pkg.url,
    size: pkg.buffer.byteLength,
    digest: pkg.asset.digest
  });
  assert.equal(api.ready(TAG), false);
  await api.stage(
    { tag: TAG, vegaPackage: selected, title: "Nuvio 1.6.6", notes: "Notes" },
    { automatic: true, onProgress: (value) => progress.push(value) }
  );
  assert.deepEqual(progress, [15, 65, 85, 100]);
  assert.equal(api.ready(TAG), true);
  const staged = storage._read();
  assert.equal(staged.pending.tag, TAG);
  assert.equal(staged.pending.auto, true);
  assert.equal(staged.pending.slot, 0);

  // A fresh process starts the trial, waits for boot success, then commits it.
  const second = createWorld({ storage, stores, fetchImpl });
  await waitFor(() => second.calls.some(([type]) => type === "script"), "trial script load");
  const loaded = second.calls.find(([type]) => type === "script")[1];
  assert.match(loaded, /^blob:/);
  const mainBlob = second.blobs.get(loaded);
  const mainText = await mainBlob.text();
  assert.match(mainText, /main 1\.6\.6/);
  assert.equal(second.link.disabled, true);
  assert.match(second.head[0].textContent, /url\(assets\/bg\.png\)/);
  assert.equal(second.timers.size, 1);
  const localeUrl = await second.window.__NUVIO_VEGA_LOCALE__("it");
  assert.match(await second.blobs.get(localeUrl).text(), /Ciao/);
  const chunkUrls = second.window.__NUVIO_ROUTE_CHUNK_URLS__;
  assert.deepEqual(Object.keys(chunkUrls).sort(), ["chunks/player.js", "chunks/settings.js"]);
  assert.match(chunkUrls["chunks/settings.js"], /^blob:/);
  assert.match(await second.blobs.get(chunkUrls["chunks/settings.js"]).text(), /window\.settings/);
  assert.equal(second.window.__NUVIO_VEGA_PLAYER_URL__, chunkUrls["chunks/player.js"]);
  assert.match(second.window.__NUVIO_VEGA_PLAYER_URL__, /^blob:/);

  second.window.NuvioBootGuard.ready("home", true);
  const committed = storage._read();
  assert.equal(committed.active.tag, TAG);
  assert.equal(committed.trial, null);
  assert.equal(committed.pending, null);
  assert.equal(committed.rejected, null);
  assert.equal(second.timers.size, 0);
  assert.deepEqual(second.window.__NUVIO_VEGA_UPDATE__.notice(), {
    slot: 0,
    asset: selected,
    tag: TAG,
    title: "Nuvio 1.6.6",
    notes: "Notes",
    auto: true
  });
  assert.equal(second.window.__NUVIO_VEGA_UPDATE__.notice(), null);
});

test("Vega loader rejects tampered downloads and missing device packages", async () => {
  const storage = createStorage();
  const stores = new Map();
  const pkg = await makePackage();
  const tampered = new Uint8Array(pkg.buffer.slice(0));
  tampered[tampered.length - 1] ^= 0xff;
  const fetchImpl = async (url) => {
    if (url.includes("/releases/latest"))
      return { ok: true, status: 200, json: async () => pkg.release };
    if (url === pkg.url)
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => tampered.buffer,
        headers: { get: () => null }
      };
    throw Error("Unexpected URL " + url);
  };
  const world = createWorld({ storage, stores, fetchImpl });
  await waitFor(() => world.calls.length > 0, "bundled startup");
  const api = world.window.__NUVIO_VEGA_UPDATE__;
  await assert.rejects(
    api.stage({ tag: TAG, vegaPackage: pkg.asset }, { automatic: false }),
    /checksum mismatch/
  );
  assert.equal(storage._read().pending, undefined);

  const noDevice = await makePackage();
  noDevice.release.assets = [noDevice.asset];
  const noDeviceWorld = createWorld({
    storage: createStorage(),
    stores: new Map(),
    fetchImpl: async (url) =>
      url.includes("/releases/latest")
        ? { ok: true, status: 200, json: async () => noDevice.release }
        : {
            ok: true,
            status: 200,
            arrayBuffer: async () => noDevice.buffer,
            headers: { get: () => null }
          }
  });
  await waitFor(() => noDeviceWorld.calls.length > 0, "bundled startup");
  const noDeviceApi = noDeviceWorld.window.__NUVIO_VEGA_UPDATE__;
  await assert.rejects(
    noDeviceApi.stage({ tag: TAG, vegaPackage: noDevice.asset }, { automatic: false }),
    /Use Nuvio TV Installer/
  );
});

test("Vega loader rolls back a broken active package and rejects its digest", async () => {
  const pkg = await makePackage();
  const stores = new Map([["nuvio-vega-ui", new Map([[0, new ArrayBuffer(4)]])]]);
  const active = {
    slot: 0,
    asset: { tag: TAG, url: pkg.url, size: pkg.buffer.byteLength, digest: pkg.asset.digest },
    tag: TAG,
    title: "Nuvio 1.6.6",
    notes: "",
    auto: true
  };
  const storage = createStorage({
    shell: SHELL,
    version: "1.6.5",
    auto: true,
    active
  });
  const world = createWorld({ storage, stores });
  await waitFor(() => world.reloads.length > 0, "rollback reload");
  assert.equal(
    world.calls.some(([type]) => type === "script"),
    false
  );
  assert.equal(world.timers.size, 0);
  const state = storage._read();
  assert.equal(state.active, null);
  assert.equal(state.pending, null);
  assert.equal(state.trial, null);
  assert.equal(state.rejected, pkg.asset.digest);
  assert.equal(world.window.__NUVIO_VEGA_UPDATE__.packageFor(pkg.release), null);
});

test("Vega loader rejects a failing trial and returns to the previous package", async () => {
  const oldPkg = await makePackage({ tag: "1.6.6", main: "window.entry = 'old 1.6.6';" });
  const newPkg = await makePackage({
    tag: "1.6.7",
    version: "1.6.7",
    main: "window.entry = 'new';"
  });
  const stores = new Map([
    [
      "nuvio-vega-ui",
      new Map([
        [0, new ArrayBuffer(4)],
        [1, oldPkg.buffer.slice(0)]
      ])
    ]
  ]);
  const oldAsset = {
    tag: "1.6.6",
    url: oldPkg.url,
    size: oldPkg.buffer.byteLength,
    digest: oldPkg.asset.digest
  };
  const newAsset = {
    tag: "1.6.7",
    url: newPkg.url,
    size: newPkg.buffer.byteLength,
    digest: newPkg.asset.digest
  };
  const oldEntry = {
    slot: 1,
    asset: oldAsset,
    tag: "1.6.6",
    title: "Nuvio 1.6.6",
    notes: "",
    auto: true
  };
  const storage = createStorage({
    shell: SHELL,
    version: "1.6.5",
    auto: true,
    active: oldEntry,
    pending: { slot: 0, asset: newAsset, tag: "1.6.7", title: "Nuvio 1.6.7", notes: "", auto: true }
  });
  const failedTrial = createWorld({ storage, stores });
  await waitFor(() => failedTrial.reloads.length > 0, "failed trial reload");
  assert.equal(
    failedTrial.calls.some(([type]) => type === "script"),
    false
  );
  const state = storage._read();
  assert.equal(state.pending, null);
  assert.equal(state.rejected, newPkg.asset.digest);
  assert.equal(state.active.tag, "1.6.6");
  const recovered = createWorld({ storage, stores });
  await waitFor(() => recovered.calls.some(([type]) => type === "script"), "old package load");
  const loaded = recovered.calls.find(([type]) => type === "script")[1];
  assert.match(await recovered.blobs.get(loaded).text(), /old 1\.6\.6/);
});

test("native replacement pauses automatic updates only on a downgrade", async () => {
  for (const [version, tag, enabled] of [
    ["1.6.7", undefined, false],
    ["1.6.4", "v1.6.6", false],
    ["1.6.4", "v1.6.5", true],
    ["1.6.4", undefined, true]
  ]) {
    const storage = createStorage({
      shell: "old",
      version,
      auto: true,
      active: tag ? { tag } : null,
      pending: { tag: "1.7.0" }
    });
    const world = createWorld({ storage, stores: new Map() });
    await waitFor(() => world.calls.length > 0, "native startup");
    assert.equal(world.window.__NUVIO_VEGA_UPDATE__.enabled(), enabled);
    assert.deepEqual(storage._read(), { shell: SHELL, version: "1.6.5", auto: enabled });
  }
});
