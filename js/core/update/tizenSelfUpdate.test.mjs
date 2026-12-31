import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import JSZip from "jszip";
import pako from "pako";
import { findEndOfCentralDirectory, parseCentralDirectory, planUpdate } from "./tizenSelfUpdate.js";
import { getLatestAppUpdateWithRetry, parseLatestRelease } from "./appUpdateService.js";

const loaderSource = readFileSync(
  new URL("../../../scripts/tizen-update-loader.js", import.meta.url),
  "utf8"
).replace("__NUVIO_PACKAGE_VERSION__", "1.7.0");

test("reads a file out of a zip through its central directory", async () => {
  const zip = new JSZip();
  zip.file("update.json", JSON.stringify({ version: "1.7.1" }));
  zip.file("res/i18n/it.json", "x".repeat(5000));
  const bytes = new Uint8Array(
    await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })
  );

  const end = findEndOfCentralDirectory(bytes.subarray(bytes.length - 200));
  const entries = parseCentralDirectory(
    bytes.subarray(end.offset, end.offset + end.size),
    end.entries
  );
  const entry = entries.get("res/i18n/it.json");
  assert.equal(entry.size, 5000);
  const start =
    entry.localOffset + 30 + bytes[entry.localOffset + 26] + bytes[entry.localOffset + 28];
  const text = Buffer.from(
    pako.inflateRaw(bytes.subarray(start, start + entry.compressedSize))
  ).toString();
  assert.equal(text, "x".repeat(5000));
});

test("downloads only changed files and skips the bundles this engine never loads", () => {
  const remote = {
    files: {
      "app.bundle.js": ["new", 10],
      "app.bundle.legacy.js": ["new", 20],
      "chunks/player.js": ["new", 12],
      "core-js.bundle.js": ["same", 5],
      "core-js.legacy.bundle.js": ["same", 6],
      "res/i18n/it.json": ["it2", 3],
      "../escape.js": ["x", 1]
    }
  };
  const modernRuntime = planUpdate(remote, {
    installed: { base: "file:///", manifest: { files: { "core-js.bundle.js": ["same", 5] } } },
    current: {
      base: "file:///data/1.7.0/",
      manifest: { files: { "res/i18n/it.json": ["it2", 3] } }
    },
    legacyRuntime: false
  });
  assert.deepEqual(
    modernRuntime.files.map((file) => [file.path, file.source]),
    [
      ["app.bundle.js", "remote"],
      ["chunks/player.js", "remote"],
      ["core-js.bundle.js", "file:///"],
      ["res/i18n/it.json", "file:///data/1.7.0/"]
    ]
  );
  assert.equal(modernRuntime.downloadBytes, 22);
  assert.equal(modernRuntime.writeBytes, 30);

  const legacyRuntime = planUpdate(remote, {
    installed: {
      base: "file:///",
      manifest: { files: { "core-js.legacy.bundle.js": ["same", 6] } }
    },
    current: {
      base: "file:///data/1.7.0/",
      manifest: { files: { "res/i18n/it.json": ["it2", 3] } }
    },
    legacyRuntime: true
  });
  assert.deepEqual(
    legacyRuntime.files.map((file) => [file.path, file.source]),
    [
      ["app.bundle.legacy.js", "remote"],
      ["core-js.legacy.bundle.js", "file:///"],
      ["res/i18n/it.json", "file:///data/1.7.0/"]
    ]
  );
  assert.equal(legacyRuntime.downloadBytes, 20);
  assert.equal(legacyRuntime.writeBytes, 29);
});

test("reads the Tizen WGT of a release", () => {
  const release = parseLatestRelease({
    tag_name: "1.7.1",
    assets: [
      {
        name: "NuvioTV-Tizen-1.7.1.wgt",
        size: 1234,
        digest: "sha256:" + "a".repeat(64),
        browser_download_url:
          "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/1.7.1/NuvioTV-Tizen-1.7.1.wgt"
      }
    ]
  });
  assert.equal(release.tizenPackage.size, 1234);
  assert.equal(parseLatestRelease({ tag_name: "1.7.1", assets: [] }).tizenPackage, null);
});

test("accepts a Tizen package only with the official GitHub digest and sidecar manifest", () => {
  const base = "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/1.7.1/";
  const asset = {
    name: "NuvioTV-Tizen-1.7.1.wgt",
    size: 1234,
    digest: "sha256:" + "a".repeat(64),
    browser_download_url: base + "NuvioTV-Tizen-1.7.1.wgt"
  };
  const sidecar = {
    name: asset.name + ".json",
    size: 50,
    digest: "sha256:" + "b".repeat(64),
    browser_download_url: base + asset.name + ".json"
  };
  const release = parseLatestRelease({ tag_name: "1.7.1", assets: [asset, sidecar] });
  assert.equal(release.tizenPackage.sha256, "a".repeat(64));
  assert.equal(release.tizenPackage.manifest.url, sidecar.browser_download_url);
  assert.equal(release.tizenPackage.manifest.sha256, "b".repeat(64));
  assert.equal(
    parseLatestRelease({ tag_name: "1.7.1", assets: [{ ...asset, digest: null }] }).tizenPackage,
    null
  );
  assert.equal(
    parseLatestRelease({
      tag_name: "1.7.1",
      assets: [{ ...asset, browser_download_url: "https://evil.example/wgt" }]
    }).tizenPackage,
    null
  );
});

test("Tizen announces a release only once its WGT is uploaded", async () => {
  const wgt = {
    name: "NuvioTV-Tizen-1.7.1.wgt",
    size: 17 * 1024 * 1024,
    digest: "sha256:" + "a".repeat(64),
    browser_download_url:
      "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/1.7.1/NuvioTV-Tizen-1.7.1.wgt"
  };
  const check = (assets, platform = "tizen") =>
    getLatestAppUpdateWithRetry({
      currentVersion: "1.7.0",
      platform,
      fetchImpl: async () => ({ ok: true, json: async () => ({ tag_name: "1.7.1", assets }) }),
      maxAttempts: 1
    });
  assert.equal(await check([]), null);
  assert.equal(await check([{ ...wgt, digest: null }]), null);
  const update = await check([wgt]);
  assert.equal(update.tag, "1.7.1");
  assert.equal(update.tizenPackage.size, wgt.size);
  assert.equal((await check([], "browser")).tag, "1.7.1");
});

function runLoader(state, { bootGuard, tizen, storage = {} } = {}) {
  const store = new Map([["nuvio.selfUpdate", JSON.stringify(state)]]);
  const written = [];
  const intervals = [];
  let reloaded = false;
  const listeners = {};
  const window = {
    localStorage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        if (storage.failWrites) throw new Error("QuotaExceededError");
        store.set(key, value);
      },
      removeItem: (key) => store.delete(key)
    },
    location: { href: "file:///index.html", reload: () => (reloaded = true) },
    setInterval: (fn) => intervals.push(fn),
    clearInterval: () => intervals.splice(0),
    addEventListener: (type, fn) => (listeners[type] = fn),
    NuvioBootGuard: bootGuard,
    tizen
  };
  const document = {
    hidden: false,
    write: (html) => written.push(html),
    getElementById: () => null
  };
  vm.runInNewContext(loaderSource, { window, document, JSON, String, Number, Math, parseInt });
  return {
    api: window.NuvioUpdateLoader,
    written,
    tick: () => intervals.forEach((fn) => fn()),
    listeners,
    state: () => JSON.parse(store.get("nuvio.selfUpdate")),
    hasState: () => store.has("nuvio.selfUpdate"),
    reloaded: () => reloaded
  };
}

function makeTizen({ installDate = 111 } = {}) {
  const writes = {};
  return {
    writes,
    tizen: {
      filesystem: {
        toURI: () => "file:///data",
        pathExists: (path) => Object.prototype.hasOwnProperty.call(writes, path),
        openFile: (path) => ({
          writeString: (text) => {
            writes[path] = text;
          },
          close: () => {}
        })
      },
      application: {
        getCurrentApplication: () => ({ appInfo: { installDate: new Date(installDate) } })
      }
    }
  };
}

const next = { version: "1.7.1", dir: "file:///opt/data/nuvio-update/1.7.1/", minShell: 2 };

test("the loader runs a newer update on trial and keeps it once the first screen shows", () => {
  const guard = {
    active: true,
    isActive() {
      return this.active;
    }
  };
  const run = runLoader({ next }, { bootGuard: guard });
  assert.equal(run.api.running, "1.7.1");
  assert.match(run.written[0], /<base href="file:\/\/\/opt\/data\/nuvio-update\/1\.7\.1\/">/);
  guard.active = false;
  run.tick();
  assert.equal(run.state().active.version, "1.7.1");
  assert.equal(run.state().next, null);
});

test("the loader sets aside an update whose file is missing and reloads the package", () => {
  const run = runLoader({ next }, { bootGuard: { isActive: () => true } });
  run.listeners.error({ target: { src: next.dir + "app.bundle.js" } });
  assert.equal(run.reloaded(), true);
  assert.ok(run.state().bad["1.7.1"]);
  assert.equal(runLoader(run.state()).api.fromUpdate, false);
});

test("the loader ignores updates that are not newer than the package or need a newer shell", () => {
  assert.equal(runLoader({ active: { ...next, version: "1.7.0" } }).api.fromUpdate, false);
  assert.equal(runLoader({ next: { ...next, minShell: 4 } }).api.fromUpdate, false);
  assert.equal(runLoader({ next: { ...next, dir: "https://evil/" } }).api.fromUpdate, false);
});

test("the loader gives up on an update that never reached the first screen twice", () => {
  let state = { next };
  for (let start = 0; start < 2; start += 1) {
    state = runLoader(state, { bootGuard: { isActive: () => true } }).state();
  }
  const third = runLoader(state);
  assert.equal(third.api.fromUpdate, false);
  assert.ok(third.state().bad["1.7.1"]);
});

test("the loader refuses to run an overlay when the crash counter cannot be saved", () => {
  const run = runLoader({ next }, { storage: { failWrites: true } });
  assert.equal(run.api.running, "1.7.0");
  assert.equal(run.api.fromUpdate, false);
  assert.equal(run.api.persisted, false);
  assert.equal(run.written.length, 0);
});

test("a failed reload clears the stored state when the failure cannot be written", () => {
  const storage = { failWrites: false };
  const run = runLoader({ next }, { bootGuard: { isActive: () => true }, storage });
  storage.failWrites = true;
  run.listeners.error({ target: { src: next.dir + "app.bundle.js" } });
  assert.equal(run.reloaded(), true);
  assert.equal(run.hasState(), false);
  assert.equal(runLoader({}).api.fromUpdate, false);
});

test("a confirmed update that breaks on a later start falls back to the previous copy", () => {
  const prev = { version: "1.7.1", dir: "file:///opt/data/nuvio-update/1.7.1/", minShell: 2 };
  const active = { version: "1.7.2", dir: "file:///opt/data/nuvio-update/1.7.2/", minShell: 2 };
  const run = runLoader(
    { packageVersion: "1.7.0", active, previous: prev, announced: "1.7.2" },
    { bootGuard: { isActive: () => true } }
  );
  assert.equal(run.api.running, "1.7.2");
  run.listeners.error({ target: { src: active.dir + "app.bundle.js" } });
  assert.equal(run.reloaded(), true);
  const state = run.state();
  assert.equal(state.active.version, "1.7.1");
  assert.equal(state.previous, null);
  assert.equal(state.announced, "1.7.1");
  assert.equal(state.bad["1.7.2"], "missing app.bundle.js");
  assert.equal(runLoader(state).api.running, "1.7.1");
});

test("a broken confirmed update with no previous copy returns to the package", () => {
  const active = { version: "1.7.1", dir: "file:///opt/data/nuvio-update/1.7.1/", minShell: 2 };
  const run = runLoader(
    { packageVersion: "1.7.0", active, announced: "1.7.1" },
    { bootGuard: { isActive: () => true } }
  );
  run.listeners.error({ target: { src: active.dir + "main.js" } });
  const state = run.state();
  assert.equal(state.active, undefined);
  assert.equal(state.announced, null);
  assert.equal(runLoader(state).api.fromUpdate, false);
});

test("installing an older package turns automatic updates off and drops the overlay", () => {
  const active = { version: "1.7.2", dir: "file:///opt/data/nuvio-update/1.7.2/", minShell: 2 };
  const run = runLoader({ packageVersion: "1.7.1", active, next: null, autoInstall: true });
  const state = run.state();
  assert.equal(run.api.fromUpdate, false);
  assert.equal(state.autoInstall, false);
  assert.equal(state.packageVersion, "1.7.0");
  assert.equal(state.active, undefined);
});

test("automatic updates are off by default and survive a normal package upgrade", () => {
  assert.equal(runLoader({}).state().autoInstall, undefined);
  const run = runLoader({ packageVersion: "1.6.9", autoInstall: true });
  const state = run.state();
  assert.equal(state.packageVersion, "1.7.0");
  assert.equal(state.autoInstall, true);
});

test("reinstalling the same package version resets an overlay using the install date", () => {
  const active = { version: "1.7.1", dir: "file:///data/nuvio-update/1.7.1/", minShell: 2 };
  const { tizen } = makeTizen({ installDate: 222 });
  const run = runLoader(
    { packageVersion: "1.7.0", stamp: 111, active, announced: "1.7.1", autoInstall: true },
    { tizen }
  );
  const state = run.state();
  assert.equal(run.api.fromUpdate, false);
  assert.equal(state.stamp, 222);
  assert.equal(state.autoInstall, false);
  assert.equal(state.active, undefined);
});

test("a downloaded but not installed update is kept aside until install is confirmed", () => {
  const ready = { ...next, dir: "file:///data/nuvio-update/1.7.1/", minShell: 2 };
  const { tizen } = makeTizen({ installDate: 111 });
  const run = runLoader({ packageVersion: "1.7.0", stamp: 111, ready }, { tizen });
  assert.equal(run.api.running, "1.7.0");
  assert.equal(run.api.fromUpdate, false);
  assert.equal(run.state().ready.version, "1.7.1");
});

test("a stable install date keeps the update candidate across starts", () => {
  const candidate = { ...next, dir: "file:///data/nuvio-update/1.7.1/", minShell: 2 };
  const { tizen } = makeTizen({ installDate: 111 });
  const run = runLoader({ packageVersion: "1.7.0", stamp: 111, next: candidate }, { tizen });
  assert.equal(run.api.running, "1.7.1");
  assert.equal(run.state().trials, 1);
  assert.equal(run.state().stamp, 111);
});

test("the loader rejects a candidate outside its private update directory", () => {
  const { tizen } = makeTizen();
  const foreign = { ...next, dir: "file:///other/nuvio-update/1.7.1/", minShell: 2 };
  assert.equal(runLoader({ next: foreign }, { tizen }).api.fromUpdate, false);
  const local = { ...next, dir: "file:///data/nuvio-update/1.7.1/", minShell: 2 };
  assert.equal(runLoader({ next: local }, { tizen }).api.running, "1.7.1");
});

test("the loader points services at the selected version and clears the selection on failure", () => {
  const { tizen, writes } = makeTizen();
  const candidate = {
    ...next,
    dir: "file:///data/nuvio-update/1.7.1/",
    minShell: 2,
    services: true,
    digest: "abc"
  };
  const run = runLoader({ next: candidate }, { tizen, bootGuard: { isActive: () => true } });
  const pointer = "wgt-private/nuvio-services-1.7.0.json";
  assert.deepEqual(JSON.parse(writes[pointer]), { version: "1.7.1", digest: "abc" });
  run.listeners.error({ target: { src: candidate.dir + "app.bundle.js" } });
  assert.deepEqual(JSON.parse(writes[pointer]), {});
});

test("without openFile the loader selects the services through the asynchronous API", () => {
  const files = {};
  const directory = {
    resolve(name) {
      if (!(name in files)) throw new Error("NotFoundError");
      return {
        openStream: (mode, ok) => ok({ write: (text) => (files[name] = text), close() {} })
      };
    },
    createFile(name) {
      files[name] = "";
      return this.resolve(name);
    }
  };
  const tizen = { filesystem: { resolve: (path, ok) => ok(directory) } };
  const pointer = "nuvio-services-1.7.0.json";

  assert.equal(runLoader({}, { tizen }).api.fromUpdate, false);
  assert.equal(pointer in files, false);

  const candidate = { ...next, services: true, digest: "abc" };
  const run = runLoader({ next: candidate }, { tizen, bootGuard: { isActive: () => true } });
  assert.equal(run.api.running, "1.7.1");
  assert.deepEqual(JSON.parse(files[pointer]), { version: "1.7.1", digest: "abc" });
  run.listeners.error({ target: { src: candidate.dir + "app.bundle.js" } });
  assert.equal(files[pointer], "{}");
});
