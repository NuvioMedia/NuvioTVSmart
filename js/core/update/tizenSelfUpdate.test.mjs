import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import JSZip from "jszip";
import pako from "pako";
import { findEndOfCentralDirectory, parseCentralDirectory, planUpdate } from "./tizenSelfUpdate.js";
import { parseLatestRelease } from "./appUpdateService.js";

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
      "core-js.bundle.js": ["same", 5],
      "core-js.legacy.bundle.js": ["same", 6],
      "res/i18n/it.json": ["it2", 3],
      "../escape.js": ["x", 1]
    }
  };
  const plan = planUpdate(remote, {
    installed: { base: "file:///", manifest: { files: { "core-js.bundle.js": ["same", 5] } } },
    current: {
      base: "file:///data/1.7.0/",
      manifest: { files: { "res/i18n/it.json": ["it2", 3] } }
    },
    legacyRuntime: false
  });
  assert.deepEqual(
    plan.files.map((file) => [file.path, file.source]),
    [
      ["app.bundle.js", "remote"],
      ["core-js.bundle.js", "file:///"],
      ["res/i18n/it.json", "file:///data/1.7.0/"]
    ]
  );
  assert.equal(plan.downloadBytes, 10);
  assert.equal(plan.writeBytes, 18);
});

test("reads the Tizen WGT of a release", () => {
  const release = parseLatestRelease({
    tag_name: "1.7.1",
    assets: [
      {
        name: "NuvioTV-Tizen-1.7.1.wgt",
        size: 1234,
        browser_download_url:
          "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/1.7.1/NuvioTV-Tizen-1.7.1.wgt"
      }
    ]
  });
  assert.equal(release.tizenPackage.size, 1234);
  assert.equal(parseLatestRelease({ tag_name: "1.7.1", assets: [] }).tizenPackage, null);
});

function runLoader(state, { bootGuard } = {}) {
  const store = new Map([["nuvio.selfUpdate", JSON.stringify(state)]]);
  const written = [];
  const intervals = [];
  let reloaded = false;
  const listeners = {};
  const window = {
    localStorage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value)
    },
    location: { href: "file:///index.html", reload: () => (reloaded = true) },
    setInterval: (fn) => intervals.push(fn),
    clearInterval: () => intervals.splice(0),
    addEventListener: (type, fn) => (listeners[type] = fn),
    NuvioBootGuard: bootGuard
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
    reloaded: () => reloaded
  };
}

const next = { version: "1.7.1", dir: "file:///opt/data/nuvio-update/1.7.1/", minShell: 1 };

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
  assert.equal(runLoader({ next: { ...next, minShell: 2 } }).api.fromUpdate, false);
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
