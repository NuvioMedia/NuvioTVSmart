const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const NuvioVidaaService = require("../services/vidaa/tv-service.cjs");

test("VIDAA TV service starts as a platform service and serves the app on loopback", async (t) => {
  const service = new NuvioVidaaService(
    {},
    { port: 0, root: path.join(__dirname, "../services/vidaa/fixtures/probe") }
  );
  const started = new Promise((resolve) => service.once("started", resolve));
  await service.start();
  await started;
  t.after(() => service.stop());
  assert.equal(service.isWorking(), true);
  const origin = "http://127.0.0.1:" + service.port;
  const html = await (await fetch(origin)).text();
  assert.match(html, /__NUVIO_VIDAA_SESSION__="[0-9a-f]{64}"/);
  assert.equal((await fetch(origin + "/test.webm")).status, 200);
  const status = await new Promise((resolve, reject) => {
    require("node:http")
      .get(origin, { headers: { Host: "invalid.test" } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
      .on("error", reject);
  });
  assert.equal(status, 403);
  await service.stop();
  assert.equal(service.isWorking(), false);
});

test("VIDAA TV service finds the active package from active.json instead of __dirname", async (t) => {
  const appRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-app-root-"));
  t.after(() => fsp.rm(appRoot, { recursive: true, force: true }));
  const web = path.join(appRoot, "versions", "1.9.6-test", "web");
  fs.mkdirSync(web, { recursive: true });
  fs.writeFileSync(path.join(web, "index.html"), "<!doctype html><html><body>Nuvio</body></html>");
  fs.writeFileSync(path.join(appRoot, "active.json"), JSON.stringify({ id: "1.9.6-test" }));
  const service = new NuvioVidaaService({}, { appRoot, port: 0 });
  await service.start();
  t.after(() => service.stop());
  assert.equal(service.root, web);
  const html = await (await fetch("http://127.0.0.1:" + service.port)).text();
  assert.match(html, /Nuvio/);
});

function newServiceSource(marker, mode = "ok") {
  return `"use strict";
const http = require("node:http");
const path = require("node:path");
class StubService {
  constructor(entry, options = {}) {
    this.options = options;
    this.directory = path.resolve(__dirname);
    this.port = options.port;
    this.server = null;
  }
  isWorking() {
    return Boolean(this.server && this.server.listening);
  }
  async start() {
    if (${JSON.stringify(mode)} === "throw") throw new Error("new start failed");
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end('<html><head><script>window.__NUVIO_VIDAA_SESSION__="' + "a".repeat(64) + '";</script></head><body>${marker}</body></html>');
    });
    this.server = server;
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.port, "127.0.0.1", () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    this.port = server.address().port;
  }
  async stop() {
    const server = this.server;
    this.server = null;
    if (server && server.listening) {
      await new Promise((resolve) => {
        server.once("close", resolve);
        server.close();
        server.closeAllConnections?.();
      });
    }
  }
}
module.exports = StubService;
`;
}

async function makeReloadApp(t) {
  const appRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-reload-"));
  t.after(() => fsp.rm(appRoot, { recursive: true, force: true }));
  const oldId = "1.0.0-old";
  const oldDir = path.join(appRoot, "versions", oldId);
  await fsp.mkdir(path.join(oldDir, "web"), { recursive: true });
  await fsp.writeFile(
    path.join(oldDir, "web", "index.html"),
    "<!doctype html><html><head></head><body>old app</body></html>"
  );
  await fsp.writeFile(
    path.join(appRoot, "active.json"),
    JSON.stringify({ version: "1.0.0", id: oldId, previous: null, files: {} }, null, 2)
  );
  await fsp.symlink(path.join("versions", oldId), path.join(appRoot, "current"));
  return { appRoot, oldId, oldDir };
}

async function switchActive(appRoot, id, version, previous, mode) {
  const dir = path.join(appRoot, "versions", id);
  await fsp.mkdir(path.join(dir, "web"), { recursive: true });
  await fsp.writeFile(
    path.join(dir, "web", "index.html"),
    "<!doctype html><html><head></head><body>new app</body></html>"
  );
  await fsp.writeFile(path.join(dir, "service.cjs"), newServiceSource("new app", mode));
  await fsp.writeFile(
    path.join(appRoot, "active.json"),
    JSON.stringify({ version, id, previous, files: {} }, null, 2)
  );
  const tmpLink = path.join(appRoot, "current.reload-test");
  await fsp.symlink(path.join("versions", id), tmpLink);
  await fsp.rename(tmpLink, path.join(appRoot, "current"));
  return dir;
}

async function readState(appRoot) {
  return {
    activeRaw: await fsp.readFile(path.join(appRoot, "active.json"), "utf8"),
    current: await fsp.readlink(path.join(appRoot, "current"))
  };
}

test("VIDAA TV service reloads the new package in the same process and re-listens on its port", async (t) => {
  const { appRoot, oldId } = await makeReloadApp(t);
  const service = new NuvioVidaaService({}, { appRoot, port: 0, dataRoot: appRoot });
  await service.start();
  t.after(() => service.stop());
  const port = service.port;
  const origin = "http://127.0.0.1:" + port;
  assert.match(await (await fetch(origin)).text(), /old app/);
  const snapshot = await readState(appRoot);
  const newId = "1.1.0-new";
  await switchActive(appRoot, newId, "1.1.0", oldId);
  const result = await service.reloadActive(
    { installed: { id: newId, version: "1.1.0" }, previous: oldId },
    snapshot
  );
  assert.equal(result.ok, true);
  assert.equal(result.reloaded, true);
  assert.equal(result.id, newId);
  assert.equal(service.isWorking(), true);
  assert.equal(service.port, port);
  assert.match(await (await fetch(origin)).text(), /new app/);
  await service.stop();
  assert.equal(service.isWorking(), false);
  await assert.rejects(() => fetch(origin));
});

test("VIDAA TV service rolls back to the previous package when the new one fails to start", async (t) => {
  const { appRoot, oldId } = await makeReloadApp(t);
  const service = new NuvioVidaaService({}, { appRoot, port: 0, dataRoot: appRoot });
  await service.start();
  t.after(() => service.stop());
  const port = service.port;
  const origin = "http://127.0.0.1:" + port;
  const snapshot = await readState(appRoot);
  const newId = "1.1.0-bad";
  await switchActive(appRoot, newId, "1.1.0", oldId, "throw");
  const result = await service.reloadActive(
    { installed: { id: newId, version: "1.1.0" }, previous: oldId },
    snapshot
  );
  assert.equal(result.ok, false);
  assert.equal(result.rolledBack, true);
  assert.match(result.error, /new start failed/);
  assert.equal(service.isWorking(), true);
  assert.equal(service.port, port);
  assert.match(await (await fetch(origin)).text(), /old app/);
  assert.deepEqual(await readState(appRoot), snapshot);
});

test("VIDAA TV service reports a failed rollback when the previous package cannot restart", async (t) => {
  const { appRoot, oldId } = await makeReloadApp(t);
  const service = new NuvioVidaaService({}, { appRoot, port: 0, dataRoot: appRoot });
  await service.start();
  t.after(() => service.stop());
  const port = service.port;
  const origin = "http://127.0.0.1:" + port;
  const snapshot = await readState(appRoot);
  const newId = "1.1.0-bad";
  await switchActive(appRoot, newId, "1.1.0", oldId, "throw");
  service.start = async () => {
    throw new Error("old restart failed");
  };
  const result = await service.reloadActive(
    { installed: { id: newId, version: "1.1.0" }, previous: oldId },
    snapshot
  );
  assert.equal(result.ok, false);
  assert.equal(result.rolledBack, false);
  assert.match(result.error, /new start failed/);
  assert.match(result.error, /old restart failed/);
  assert.equal(service.isWorking(), false);
  assert.deepEqual(await readState(appRoot), snapshot);
  await assert.rejects(() => fetch(origin));
});

const bundled = path.join(__dirname, "../services/vidaa/runtime/service.cjs");
test(
  "Packaged VIDAA runtime is a single self-contained service entry",
  { skip: !fs.existsSync(bundled) },
  async (t) => {
    const text = fs.readFileSync(bundled, "utf8");
    assert.equal(/require\(["']\.\/runtime\.cjs["']\)/.test(text), false);
    const Service = require(bundled);
    assert.equal(typeof Service, "function");
    const service = new Service({}, { port: 0 });
    await service.start();
    t.after(() => service.stop());
    const origin = "http://127.0.0.1:" + service.port;
    const html = await (await fetch(origin)).text();
    assert.match(html, /__NUVIO_VIDAA_SESSION__="[0-9a-f]{64}"/);
    assert.equal((await fetch(origin + "/assets/images/tizenIcon.png")).status, 200);
  }
);
