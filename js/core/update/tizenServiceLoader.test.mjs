import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const loaderSourcePath = new URL("../../../scripts/tizen-service-loader.cjs", import.meta.url);
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function createFixture({ digestOk = true, hashMismatch = false, attempts = null } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "nuvio-service-loader-"));
  const loaderFile = path.join(root, "loader.cjs");
  writeFileSync(loaderFile, readFileSync(loaderSourcePath));
  writeFileSync(
    path.join(root, "enginefs-service.cjs"),
    "module.exports = { onStart: function () {}, onExit: function () {}, bundled: true };\n"
  );
  const updateDir = path.join(root, "wgt-private", "nuvio-update", "1.7.1");
  const serviceDir = path.join(updateDir, "services", "tizen");
  mkdirSync(serviceDir, { recursive: true });
  const updatedSource =
    "module.exports = { onStart: function () {}, onExit: function () {}, updated: true };\n";
  const updatedFile = path.join(serviceDir, "enginefs-service.cjs");
  writeFileSync(updatedFile, updatedSource);
  const manifest = {
    version: "1.7.1",
    minShell: 2,
    shellHash: "shell",
    files: {
      "services/tizen/enginefs-service.cjs": [
        sha256(updatedSource),
        Buffer.byteLength(updatedSource)
      ]
    }
  };
  if (hashMismatch) manifest.files["services/tizen/enginefs-service.cjs"][0] = "0".repeat(64);
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  writeFileSync(path.join(updateDir, "update.json"), manifestBytes);
  writeFileSync(
    path.join(root, "wgt-private", "nuvio-services-1.7.0.json"),
    JSON.stringify({ version: "1.7.1", digest: digestOk ? sha256(manifestBytes) : "0".repeat(64) })
  );
  if (attempts !== null) writeFileSync(path.join(updateDir, "enginefs.attempts"), String(attempts));
  globalThis.tizen = { filesystem: { toURI: () => "file://" + root + "/wgt-private" } };
  const load = require(loaderFile);
  return {
    updateDir,
    load,
    updatedFile,
    cleanup: () => {
      delete globalThis.tizen;
      try {
        delete require.cache[require.resolve(loaderFile)];
      } catch (_) {}
      try {
        delete require.cache[require.resolve(updatedFile)];
      } catch (_) {}
      rmSync(root, { recursive: true, force: true });
    }
  };
}

test("the fixed service entry loads the verified update and resets attempts once listening", (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  const service = fixture.load("enginefs", "1.7.0");
  assert.equal(service.updated, true);
  assert.equal(service.bundled, undefined);
  assert.equal(typeof service.onListening, "function");
  const attemptsFile = path.join(fixture.updateDir, "enginefs.attempts");
  assert.equal(readFileSync(attemptsFile, "utf8"), "1");
  service.onListening();
  assert.equal(readFileSync(attemptsFile, "utf8"), "0");
});

test("a service file with the wrong checksum falls back to the packaged copy", (t) => {
  const fixture = createFixture({ hashMismatch: true });
  t.after(fixture.cleanup);
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => {
    console.warn = warn;
  });
  const service = fixture.load("enginefs", "1.7.0");
  assert.equal(service.bundled, true);
  assert.equal(service.updated, undefined);
  const attemptsFile = path.join(fixture.updateDir, "enginefs.attempts");
  assert.throws(() => readFileSync(attemptsFile, "utf8"));
});

test("a wrong manifest digest falls back without spending a start attempt", (t) => {
  const fixture = createFixture({ digestOk: false });
  t.after(fixture.cleanup);
  const service = fixture.load("enginefs", "1.7.0");
  assert.equal(service.bundled, true);
  assert.throws(() => readFileSync(path.join(fixture.updateDir, "enginefs.attempts"), "utf8"));
});

test("a service that fails to start twice falls back to the packaged copy", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "nuvio-service-loader-"));
  const loaderFile = path.join(root, "loader.cjs");
  writeFileSync(loaderFile, readFileSync(loaderSourcePath));
  writeFileSync(
    path.join(root, "enginefs-service.cjs"),
    "module.exports = { onStart: function () {}, onExit: function () {}, bundled: true };\n"
  );
  const updateDir = path.join(root, "wgt-private", "nuvio-update", "1.7.1");
  const serviceDir = path.join(updateDir, "services", "tizen");
  mkdirSync(serviceDir, { recursive: true });
  const updatedSource = "throw new Error('broken service');\n";
  const updatedFile = path.join(serviceDir, "enginefs-service.cjs");
  writeFileSync(updatedFile, updatedSource);
  const manifest = {
    version: "1.7.1",
    minShell: 2,
    shellHash: "shell",
    files: {
      "services/tizen/enginefs-service.cjs": [
        sha256(updatedSource),
        Buffer.byteLength(updatedSource)
      ]
    }
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  writeFileSync(path.join(updateDir, "update.json"), manifestBytes);
  writeFileSync(
    path.join(root, "wgt-private", "nuvio-services-1.7.0.json"),
    JSON.stringify({ version: "1.7.1", digest: sha256(manifestBytes) })
  );
  globalThis.tizen = { filesystem: { toURI: () => "file://" + root + "/wgt-private" } };
  t.after(() => {
    delete globalThis.tizen;
    try {
      delete require.cache[require.resolve(loaderFile)];
    } catch (_) {}
    rmSync(root, { recursive: true, force: true });
  });
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => {
    console.warn = warn;
  });
  const load = require(loaderFile);
  assert.equal(load("enginefs", "1.7.0").bundled, true);
  assert.equal(readFileSync(path.join(updateDir, "enginefs.attempts"), "utf8"), "1");
  assert.equal(load("enginefs", "1.7.0").bundled, true);
  assert.equal(readFileSync(path.join(updateDir, "enginefs.attempts"), "utf8"), "2");
  assert.equal(load("enginefs", "1.7.0").bundled, true);
  assert.equal(readFileSync(path.join(updateDir, "enginefs.attempts"), "utf8"), "2");
});

function useAsyncFilesystem(resolve) {
  globalThis.tizen = { filesystem: { resolve } };
}

test("without toURI the service resolves the private folder before starting the update", (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  const uri = globalThis.tizen.filesystem.toURI();
  let answer;
  useAsyncFilesystem((folder, ok) => (answer = () => ok({ toURI: () => uri })));
  const service = fixture.load("enginefs", "1.7.0");
  service.onStart();
  const updated = require(fixture.updatedFile);
  const calls = [];
  updated.onStart = () => calls.push("start");
  updated.onExit = () => calls.push("exit");
  assert.deepEqual(calls, []);
  answer();
  assert.equal(updated.privateUri, uri);
  service.onExit();
  service.onStart();
  assert.deepEqual(calls, ["start", "exit", "start"]);
});

test("without toURI the packaged service starts when the folder cannot be resolved", (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bundled = require(path.join(fixture.updateDir, "../../../enginefs-service.cjs"));
  let starts = 0;
  bundled.onStart = () => (starts += 1);
  for (const resolve of [
    (folder, ok, fail) => fail(new Error("denied")),
    () => {
      throw new Error("denied");
    },
    () => {}
  ]) {
    starts = 0;
    useAsyncFilesystem(resolve);
    fixture.load("enginefs", "1.7.0").onStart();
    t.mock.timers.tick(2000);
    assert.equal(starts, 1);
  }
});

test("a service stopped before the folder is resolved does not start", (t) => {
  const fixture = createFixture();
  t.after(fixture.cleanup);
  const bundled = require(path.join(fixture.updateDir, "../../../enginefs-service.cjs"));
  let starts = 0;
  bundled.onStart = () => (starts += 1);
  let fail;
  useAsyncFilesystem((folder, ok, onError) => (fail = onError));
  const service = fixture.load("enginefs", "1.7.0");
  service.onStart();
  service.onExit();
  fail();
  assert.equal(starts, 0);
});
