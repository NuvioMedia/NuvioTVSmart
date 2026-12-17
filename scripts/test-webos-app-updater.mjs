import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const updaterModule = require("../services/webos/src/appUpdateInstaller.js");
const { registerAppUpdateCommands } = require("../services/webos/src/appUpdateService.js");

const RELEASE_URL =
  "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/1.6.2/NuvioTV-webOS-1.6.2.ipk";
const BODY = Buffer.from("verified ipk payload");
const SHA = createHash("sha256").update(BODY).digest("hex");

function makeHttps(handler) {
  const requests = [];
  return {
    requests,
    request(options, callback) {
      const request = new EventEmitter();
      let timeoutCallback = null;
      request.setTimeout = (ms, callback) => {
        if (typeof callback === "function") timeoutCallback = callback;
        if (ms === 0) timeoutCallback = null;
      };
      request.destroy = () => {};
      request.end = () => {
        requests.push(options);
        const outcome = handler(options, requests.length);
        if (outcome.timeout && timeoutCallback) {
          timeoutCallback();
          return;
        }
        const response = new EventEmitter();
        response.statusCode = outcome.statusCode ?? 200;
        response.headers = outcome.headers || {};
        response.resume = () => {};
        callback(response);
        if (outcome.body !== undefined) response.emit("data", outcome.body);
        response.emit("end");
      };
      return request;
    }
  };
}

function tempDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nuvio-update-test-"));
  const runtimeDir = path.join(root, "run");
  fs.mkdirSync(runtimeDir, { recursive: true });
  return {
    root,
    stagingDirs: [path.join(root, "stage")],
    runtimeDir
  };
}

function waitForState(status, wanted, timeoutMs = 1000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const current = status();
      if (wanted.includes(current.state)) {
        clearInterval(timer);
        resolve(current);
        return;
      }
      if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for ${wanted.join("/")}, got ${current.state}`));
      }
    }, 5);
  });
}

test("only official GitHub release assets and GitHub redirects are accepted", () => {
  assert.equal(updaterModule.isValidReleaseUrl(RELEASE_URL), true);
  assert.equal(updaterModule.isValidReleaseUrl(RELEASE_URL.replace("https:", "http:")), false);
  assert.equal(
    updaterModule.isValidReleaseUrl(RELEASE_URL.replace("NuvioTVSmart", "OtherRepo")),
    false
  );
  assert.equal(updaterModule.isValidReleaseUrl(RELEASE_URL.replace(".ipk", ".zip")), false);
  assert.equal(updaterModule.isValidReleaseUrl(`${RELEASE_URL}?token=1`), false);
  assert.equal(
    updaterModule.isValidRedirectUrl("https://objects.githubusercontent.com/release-asset"),
    true
  );
  assert.equal(
    updaterModule.isValidRedirectUrl("https://release-assets.githubusercontent.com/x"),
    true
  );
  assert.equal(updaterModule.isValidRedirectUrl("https://evil.example/file.ipk"), false);
  assert.equal(updaterModule.isValidRedirectUrl("http://objects.githubusercontent.com/x"), false);
  assert.throws(
    () => updaterModule.normalizePayload({ url: RELEASE_URL, sha256: "bad" }),
    /checksum/
  );
});

test("the detached install script is valid POSIX shell", () => {
  const result = spawnSync("/bin/sh", ["-n"], {
    input: updaterModule.buildInstallScript(),
    encoding: "utf8"
  });
  assert.equal(result.status, 0, result.stderr);
});

test("downloads, verifies and stages a release for LG's developer install service", async () => {
  const dirs = tempDirs();
  const https = makeHttps((options) => {
    if (options.hostname === "github.com") {
      return {
        statusCode: 302,
        headers: { location: "https://objects.githubusercontent.com/release-asset" }
      };
    }
    if (options.hostname === "objects.githubusercontent.com") {
      return { statusCode: 200, headers: { "content-length": String(BODY.length) }, body: BODY };
    }
    return { statusCode: 404 };
  });
  let spawned = null;
  let stagedAtSpawn = null;
  const installer = updaterModule.createAppUpdateInstaller({
    fs,
    https,
    caList: [],
    stagingDirs: dirs.stagingDirs,
    runtimeDir: dirs.runtimeDir,
    pollIntervalMs: 5,
    spawn(command, args, options) {
      spawned = { command, args, options };
      const stagingPath = options.env.NUVIO_UPDATE_IPK;
      stagedAtSpawn = { path: stagingPath, bytes: fs.readFileSync(stagingPath) };
      setTimeout(() => {
        fs.writeFileSync(options.env.NUVIO_UPDATE_STATUS, "installed\n");
      }, 5);
      return { unref() {}, on() {} };
    }
  });
  const started = installer.start({ url: RELEASE_URL, sha256: SHA });
  assert.equal(started.returnValue, true);
  const finished = await waitForState(installer.status, ["installed", "failed"]);
  assert.equal(finished.state, "installed");
  assert.equal(finished.progress, 100);
  assert.equal(spawned.command, "/bin/sh");
  assert.deepEqual(spawned.args, ["-c", updaterModule.buildInstallScript()]);
  assert.equal(spawned.options.detached, true);
  assert.equal(stagedAtSpawn.bytes.equals(BODY), true);
  assert.deepEqual(JSON.parse(spawned.options.env.NUVIO_UPDATE_PAYLOAD), {
    id: "space.nuvio.webos",
    ipkUrl: stagedAtSpawn.path,
    subscribe: true
  });
  assert.deepEqual(JSON.parse(spawned.options.env.NUVIO_UPDATE_LAUNCH), {
    id: "space.nuvio.webos"
  });
  assert.equal(fs.existsSync(stagedAtSpawn.path), false);
});

test("a checksum mismatch fails, removes the file and never spawns the installer", async () => {
  const dirs = tempDirs();
  const https = makeHttps(() => ({
    statusCode: 200,
    headers: { "content-length": String(BODY.length) },
    body: BODY
  }));
  let spawned = 0;
  const installer = updaterModule.createAppUpdateInstaller({
    fs,
    https,
    caList: [],
    stagingDirs: dirs.stagingDirs,
    runtimeDir: dirs.runtimeDir,
    pollIntervalMs: 5,
    spawn() {
      spawned += 1;
      return { unref() {} };
    }
  });
  assert.equal(installer.start({ url: RELEASE_URL, sha256: "0".repeat(64) }).returnValue, true);
  const finished = await waitForState(installer.status, ["installed", "failed"]);
  assert.equal(finished.state, "failed");
  assert.match(finished.errorText, /checksum/i);
  assert.equal(spawned, 0);
  assert.equal(fs.existsSync(dirs.stagingDirs[0]), true);
  assert.deepEqual(fs.readdirSync(dirs.stagingDirs[0]), []);
});

test("rejected redirects and over-sized packages fail safely", async () => {
  const dirs = tempDirs();
  const redirecting = makeHttps(() => ({
    statusCode: 302,
    headers: { location: "https://evil.example/update.ipk" }
  }));
  const redirectInstaller = updaterModule.createAppUpdateInstaller({
    fs,
    https: redirecting,
    caList: [],
    stagingDirs: dirs.stagingDirs,
    runtimeDir: dirs.runtimeDir,
    pollIntervalMs: 5,
    maxIpkBytes: BODY.length
  });
  redirectInstaller.start({ url: RELEASE_URL, sha256: SHA });
  assert.match((await waitForState(redirectInstaller.status, ["failed"])).errorText, /redirect/i);

  const huge = makeHttps(() => ({
    statusCode: 200,
    headers: { "content-length": String(BODY.length + 1) },
    body: BODY
  }));
  const hugeInstaller = updaterModule.createAppUpdateInstaller({
    fs,
    https: huge,
    caList: [],
    stagingDirs: dirs.stagingDirs,
    runtimeDir: dirs.runtimeDir,
    pollIntervalMs: 5,
    maxIpkBytes: BODY.length
  });
  hugeInstaller.start({ url: RELEASE_URL, sha256: SHA });
  assert.match((await waitForState(hugeInstaller.status, ["failed"])).errorText, /large/i);
});

test("failed detached installs report the log error", async () => {
  const dirs = tempDirs();
  const https = makeHttps(() => ({
    statusCode: 200,
    headers: { "content-length": String(BODY.length) },
    body: BODY
  }));
  const installer = updaterModule.createAppUpdateInstaller({
    fs,
    https,
    caList: [],
    stagingDirs: dirs.stagingDirs,
    runtimeDir: dirs.runtimeDir,
    pollIntervalMs: 5,
    spawn(command, args, options) {
      setTimeout(() => {
        fs.writeFileSync(
          options.env.NUVIO_UPDATE_LOG,
          '{"returnValue":false,"errorText":"no space left on device"}\n'
        );
        fs.writeFileSync(options.env.NUVIO_UPDATE_STATUS, "failed\n");
      }, 5);
      return { unref() {}, on() {} };
    }
  });
  installer.start({ url: RELEASE_URL, sha256: SHA });
  const failed = await waitForState(installer.status, ["failed"]);
  assert.equal(failed.errorText, "no space left on device");
});

test("start and status service commands validate callers and expose no paths", () => {
  const handlers = {};
  const installer = {
    start(payload) {
      return { returnValue: true, state: "downloading", progress: 0, received: payload };
    },
    status() {
      return { returnValue: true, state: "downloading", progress: 42 };
    }
  };
  const service = {
    register(name, handler) {
      handlers[name] = handler;
    }
  };
  registerAppUpdateCommands(service, { installer });
  let startResponse = null;
  handlers.startAppUpdate({
    payload: { url: RELEASE_URL, sha256: SHA },
    respond: (payload) => {
      startResponse = payload;
    }
  });
  assert.equal(startResponse.returnValue, true);
  assert.equal(startResponse.received.sha256, SHA);
  let statusResponse = null;
  handlers.appUpdateStatus({ respond: (payload) => (statusResponse = payload) });
  assert.deepEqual(statusResponse, { returnValue: true, state: "downloading", progress: 42 });
  let denied = null;
  handlers.startAppUpdate({
    payload: {},
    ls2Message: { applicationID: () => "other.app" },
    respond: (payload) => (denied = payload)
  });
  assert.equal(denied.errorText, "caller-not-authorized");
});
