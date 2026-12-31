const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fsp = require("node:fs/promises");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const JSZip = require("jszip");
const { createUpdater } = require("../services/vidaa/update.cjs");
const { createService } = require("../services/vidaa/service.cjs");
const {
  extractZip,
  validatePackage,
  installArchive,
  withLock,
  lockFile,
  compareVersions
} = require("../services/vidaa/update-tool.cjs");

const tool = path.join(__dirname, "../services/vidaa/update-tool.cjs");
const probeRoot = path.join(__dirname, "../services/vidaa/fixtures/probe");
const REQUIRED = [
  "service.cjs",
  "engine.cjs",
  "engine-worker.cjs",
  "usenet-worker.cjs",
  "usenet-provider-tune.cjs",
  "web/index.html",
  "web/nuvio.env.js",
  "web/app.bundle.js"
];

const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");

function runTool(args, appRoot, env = {}) {
  return spawnSync(process.execPath, [tool, ...args], {
    encoding: "utf8",
    env: { ...process.env, NUVIO_APP_ROOT: appRoot, ...env }
  });
}

async function makeAppRoot(t, version = "1.0.0") {
  const appRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-update-"));
  t.after(() => fsp.rm(appRoot, { recursive: true, force: true }));
  const id = version + "-test";
  const dir = path.join(appRoot, "versions", id);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(
    path.join(appRoot, "active.json"),
    JSON.stringify({
      version,
      id,
      installedAt: "2026-01-01T00:00:00.000Z",
      previous: null,
      files: { "service.cjs": "abc" }
    })
  );
  await fsp.symlink(path.join("versions", id), path.join(appRoot, "current"));
  return { appRoot, id };
}

async function makePackage(version, options = {}) {
  const files = {};
  for (const name of REQUIRED) files[name] = "content of " + name + " " + version;
  Object.assign(files, options.files || {});
  for (const name of options.remove || []) delete files[name];
  const manifestFiles = {};
  for (const [name, data] of Object.entries(files)) manifestFiles[name] = sha(data);
  if (options.manifestFiles) options.manifestFiles(manifestFiles);
  const manifest = Object.assign(
    {
      application: "com.nuvio.tv",
      platform: "vidaa",
      format: 1,
      version,
      entry: "service.cjs",
      files: manifestFiles
    },
    options.manifest || {}
  );
  const rawManifest = JSON.stringify(manifest, null, 2);
  const zip = new JSZip();
  for (const [name, data] of Object.entries(files)) zip.file(name, data);
  if (!options.skipManifest) zip.file("vidaa.json", rawManifest);
  if (options.unexpected) zip.file(options.unexpected, "unexpected");
  return {
    buffer: await zip.generateAsync({ type: "nodebuffer" }),
    manifest,
    manifestBytes: Buffer.from(rawManifest),
    files
  };
}

async function writeArchive(t, buffer) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-archive-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "archive.zip");
  await fsp.writeFile(file, buffer);
  return file;
}

async function serveur(request, updater, t, root = probeRoot) {
  const server = createService(root, { updater });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections?.();
  });
  return request("http://127.0.0.1:" + server.address().port);
}

test("update tool status reads active.json and installed versions", async (t) => {
  const { appRoot } = await makeAppRoot(t);
  const run = runTool(["status"], appRoot);
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout.trim());
  assert.equal(result.ok, true);
  assert.equal(result.local.active.version, "1.0.0");
  assert.equal(result.local.active.id, "1.0.0-test");
  assert.equal(result.local.active.files, 1);
  assert.equal(result.local.current, path.join("versions", "1.0.0-test"));
  assert.deepEqual(result.local.versions, ["1.0.0-test"]);
});

test("update tool clean keeps active, previous and serviceinfo-referenced versions", async (t) => {
  const { appRoot } = await makeAppRoot(t);
  const versions = path.join(appRoot, "versions");
  for (const name of ["1.1.0-next", "1.2.0-older", "1.3.0-boot"]) {
    await fsp.mkdir(path.join(versions, name), { recursive: true });
  }
  const activePath = path.join(appRoot, "active.json");
  const active = JSON.parse(await fsp.readFile(activePath, "utf8"));
  active.previous = "1.1.0-next";
  await fsp.writeFile(activePath, JSON.stringify(active));
  const serviceInfo = path.join(appRoot, "..", "pkgs", "serviceinfo.json");
  await fsp.mkdir(path.dirname(serviceInfo), { recursive: true });
  t.after(() => fsp.rm(path.join(appRoot, "..", "pkgs"), { recursive: true, force: true }));
  await fsp.writeFile(
    serviceInfo,
    JSON.stringify({ services: [{ path: "/APPS/nuvio-app/versions/1.3.0-boot/service.cjs" }] })
  );
  const run = runTool(["clean"], appRoot);
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout.trim());
  assert.equal(result.ok, true);
  assert.deepEqual(result.removed.sort(), ["1.2.0-older"]);
  assert.deepEqual((await fsp.readdir(versions)).sort(), [
    "1.0.0-test",
    "1.1.0-next",
    "1.3.0-boot"
  ]);
});

test("extractZip extracts DEFLATE entries and validatePackage checks vidaa.json", async (t) => {
  const pkg = await makePackage("1.1.0");
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-zip-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const extracted = extractZip(pkg.buffer, dir);
  assert.equal(extracted.files, REQUIRED.length + 1);
  const checked = validatePackage(dir, extracted);
  assert.equal(checked.manifest.version, "1.1.0");
  assert.throws(() => extractZip(Buffer.from("not a zip"), dir), /end of directory/);

  const bad = await makePackage("1.1.0", {
    manifestFiles: (files) => (files["service.cjs"] = "0".repeat(64))
  });
  const dirBad = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-zip-"));
  t.after(() => fsp.rm(dirBad, { recursive: true, force: true }));
  const badExtracted = extractZip(bad.buffer, dirBad);
  assert.throws(() => validatePackage(dirBad, badExtracted), /hash mismatch/);

  const missing = await makePackage("1.1.0", { remove: ["engine.cjs"] });
  const dirMissing = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-zip-"));
  t.after(() => fsp.rm(dirMissing, { recursive: true, force: true }));
  assert.throws(
    () => validatePackage(dirMissing, extractZip(missing.buffer, dirMissing)),
    /missing VIDAA runtime file: engine\.cjs/
  );

  const extra = await makePackage("1.1.0", { unexpected: "web/extra.js" });
  const dirExtra = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-zip-"));
  t.after(() => fsp.rm(dirExtra, { recursive: true, force: true }));
  assert.throws(
    () => validatePackage(dirExtra, extractZip(extra.buffer, dirExtra)),
    /unexpected package file: web\/extra\.js/
  );

  const preview = await makePackage("1.1.0", { files: { "web/preview.js": "x" } });
  const dirPreview = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-zip-"));
  t.after(() => fsp.rm(dirPreview, { recursive: true, force: true }));
  assert.throws(
    () => validatePackage(dirPreview, extractZip(preview.buffer, dirPreview)),
    /preview build/
  );

  const noManifest = await makePackage("1.1.0", { skipManifest: true });
  const dirNo = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-zip-"));
  t.after(() => fsp.rm(dirNo, { recursive: true, force: true }));
  assert.throws(
    () => validatePackage(dirNo, extractZip(noManifest.buffer, dirNo)),
    /missing vidaa\.json/
  );

  const badManifest = await makePackage("1.1.0", { manifest: { application: "other" } });
  const dirBadManifest = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-zip-"));
  t.after(() => fsp.rm(dirBadManifest, { recursive: true, force: true }));
  assert.throws(
    () => validatePackage(dirBadManifest, extractZip(badManifest.buffer, dirBadManifest)),
    /invalid VIDAA package manifest/
  );
});

test("compareVersions orders dotted versions", () => {
  assert.equal(compareVersions("1.10.0", "1.9.9"), 1);
  assert.equal(compareVersions("1.10.0", "1.10.0"), 0);
  assert.equal(compareVersions("1.9.9", "1.10.0"), -1);
});

test("withLock removes a stale lock and refuses a live one", async (t) => {
  const file = lockFile();
  t.after(() => {
    try {
      fs.unlinkSync(file);
    } catch (_) {}
  });
  await fsp.writeFile(file, "999999");
  let ran = 0;
  await withLock(async () => {
    ran += 1;
  });
  assert.equal(ran, 1);

  await fsp.writeFile(file, "");
  await assert.rejects(() => withLock(async () => {}), /update already in progress/);
  assert.equal(fs.existsSync(file), true);
  const recent = new Date(Date.now() - 20000);
  await fsp.utimes(file, recent, recent);
  ran = 0;
  await withLock(async () => {
    ran += 1;
  });
  assert.equal(ran, 1);

  await fsp.writeFile(file, String(process.pid));
  await assert.rejects(() => withLock(async () => {}), /update already in progress/);

  const old = new Date(Date.now() - 20 * 60 * 1000);
  await fsp.utimes(file, old, old);
  ran = 0;
  await withLock(async () => {
    ran += 1;
  });
  assert.equal(ran, 1);
  assert.equal(fs.existsSync(file), false);
});

test("installArchive switches active.json and current, and keeps the previous version", async (t) => {
  const { appRoot, id: oldId } = await makeAppRoot(t);
  const pkg = await makePackage("1.1.0");
  const archivePath = await writeArchive(t, pkg.buffer);
  const result = await installArchive({ tag: "1.1.0", archivePath }, appRoot);
  assert.equal(result.ok, true);
  assert.equal(result.switched, true);
  assert.equal(result.previous, oldId);
  const active = JSON.parse(await fsp.readFile(path.join(appRoot, "active.json"), "utf8"));
  const expectedId = "1.1.0-" + sha(pkg.manifestBytes).slice(0, 12);
  assert.equal(active.version, "1.1.0");
  assert.equal(active.id, expectedId);
  assert.equal(active.previous, oldId);
  assert.equal(
    await fsp.readlink(path.join(appRoot, "current")),
    path.join("versions", expectedId)
  );
  assert.equal(
    await fsp.readFile(path.join(appRoot, "versions", expectedId, "service.cjs"), "utf8"),
    pkg.files["service.cjs"]
  );
  assert.ok(await fsp.stat(path.join(appRoot, "backups", result.backup + "-active.json")));
  const versions = await fsp.readdir(path.join(appRoot, "versions"));
  assert.ok(versions.includes(oldId));
  assert.ok(versions.includes(expectedId));
});

test("installArchive reuses or replaces an existing version folder", async (t) => {
  const { appRoot, id: oldId } = await makeAppRoot(t);
  const pkg = await makePackage("1.1.0");
  const archivePath = await writeArchive(t, pkg.buffer);
  const first = await installArchive({ tag: "1.1.0", archivePath }, appRoot);
  const newId = first.installed.id;
  const activePath = path.join(appRoot, "active.json");
  const oldActive = JSON.stringify({
    version: "1.0.0",
    id: oldId,
    installedAt: "2026-01-01T00:00:00.000Z",
    previous: null,
    files: { "service.cjs": "abc" }
  });
  await fsp.writeFile(activePath, oldActive);
  await fsp.symlink(path.join("versions", oldId), path.join(appRoot, "current.tmp-reuse"));
  await fsp.rm(path.join(appRoot, "current"));
  await fsp.rename(path.join(appRoot, "current.tmp-reuse"), path.join(appRoot, "current"));

  const reused = await installArchive({ tag: "1.1.0", archivePath }, appRoot);
  assert.equal(reused.installed.id, newId);
  assert.equal(
    await fsp.readFile(path.join(appRoot, "versions", newId, "service.cjs"), "utf8"),
    pkg.files["service.cjs"]
  );

  await fsp.writeFile(path.join(appRoot, "versions", newId, "service.cjs"), "corrupted");
  await fsp.writeFile(activePath, oldActive);
  await fsp.symlink(path.join("versions", oldId), path.join(appRoot, "current.tmp-reuse"));
  await fsp.rm(path.join(appRoot, "current"));
  await fsp.rename(path.join(appRoot, "current.tmp-reuse"), path.join(appRoot, "current"));
  const replaced = await installArchive({ tag: "1.1.0", archivePath }, appRoot);
  assert.equal(replaced.installed.id, newId);
  assert.equal(
    await fsp.readFile(path.join(appRoot, "versions", newId, "service.cjs"), "utf8"),
    pkg.files["service.cjs"]
  );
  assert.equal((await fsp.readFile(activePath, "utf8")) === oldActive, false);
});

test("installArchive rolls back active.json when the switch fails", async (t) => {
  const { appRoot, id: oldId } = await makeAppRoot(t);
  const pkg = await makePackage("1.1.0");
  const archivePath = await writeArchive(t, pkg.buffer);
  const activePath = path.join(appRoot, "active.json");
  const before = await fsp.readFile(activePath, "utf8");
  const blocker = path.join(appRoot, "current.tmp-" + process.pid);
  await fsp.mkdir(blocker);
  t.after(() => fsp.rm(blocker, { recursive: true, force: true }));
  await assert.rejects(() => installArchive({ tag: "1.1.0", archivePath }, appRoot));
  assert.equal(await fsp.readFile(activePath, "utf8"), before);
  assert.equal(await fsp.readlink(path.join(appRoot, "current")), path.join("versions", oldId));
  const versions = await fsp.readdir(path.join(appRoot, "versions"));
  assert.equal(versions.length, 1);
});

test("installArchive refuses older or malformed packages without touching active.json", async (t) => {
  const { appRoot } = await makeAppRoot(t, "2.0.0");
  const activePath = path.join(appRoot, "active.json");
  const before = await fsp.readFile(activePath, "utf8");
  const older = await makePackage("1.9.0");
  await assert.rejects(
    () =>
      installArchive(
        {
          tag: "1.9.0",
          archivePath: path.join(appRoot, "missing.zip")
        },
        appRoot
      ),
    /not newer/
  );
  const olderPath = await writeArchive(t, older.buffer);
  await assert.rejects(
    () => installArchive({ tag: "1.9.0", archivePath: olderPath }, appRoot),
    /not newer/
  );

  const { appRoot: root2, id: oldId } = await makeAppRoot(t, "1.0.0");
  const bad = await makePackage("1.1.0", {
    manifestFiles: (files) => (files["service.cjs"] = "0".repeat(64))
  });
  const badPath = await writeArchive(t, bad.buffer);
  await assert.rejects(
    () => installArchive({ tag: "1.1.0", archivePath: badPath }, root2),
    /hash mismatch/
  );
  assert.equal(JSON.parse(await fsp.readFile(path.join(root2, "active.json"), "utf8")).id, oldId);
  const versions = await fsp.readdir(path.join(root2, "versions"));
  assert.deepEqual(versions, [oldId]);

  const root2Before = await fsp.readFile(path.join(root2, "active.json"), "utf8");
  const mismatch = await makePackage("1.2.0");
  const mismatchPath = await writeArchive(t, mismatch.buffer);
  await assert.rejects(
    () => installArchive({ tag: "1.1.0", archivePath: mismatchPath }, root2),
    /does not match release/
  );
  assert.equal(await fsp.readFile(path.join(root2, "active.json"), "utf8"), root2Before);
  assert.equal(await fsp.readFile(activePath, "utf8"), before);
});

test("updater routes expose local state and guard actions with the session token", async (t) => {
  const { appRoot } = await makeAppRoot(t);
  const token = "test-session-token";
  const updater = createUpdater({ tool, appRoot, token });
  await serveur(
    async (origin) => {
      const status = await (
        await fetch(origin + "/update/status", {
          headers: { "x-nuvio-session": token }
        })
      ).json();
      assert.equal(status.ok, true);
      assert.equal(status.local.active.version, "1.0.0");

      const statusNoToken = await fetch(origin + "/update/status");
      assert.equal(statusNoToken.status, 403);

      const checkNoToken = await fetch(origin + "/update/check");
      assert.equal(checkNoToken.status, 403);

      const crossSite = await fetch(origin + "/update/install?c=nuvio", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site", "x-nuvio-session": token }
      });
      assert.equal(crossSite.status, 403);

      const noToken = await fetch(origin + "/update/install?c=nuvio", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" }
      });
      assert.equal(noToken.status, 403);

      const badToken = await fetch(origin + "/update/clean?c=nuvio", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", "x-nuvio-session": "wrong" }
      });
      assert.equal(badToken.status, 403);

      const noConfirmation = await fetch(origin + "/update/clean", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", "x-nuvio-session": token }
      });
      assert.equal(noConfirmation.status, 400);

      const badTag = await fetch(origin + "/update/check?tag=" + encodeURIComponent("bad tag"), {
        headers: { "x-nuvio-session": token }
      });
      assert.equal(badTag.status, 400);

      const wrongMethod = await fetch(origin + "/update/status", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", "x-nuvio-session": token }
      });
      assert.equal(wrongMethod.status, 405);

      const removedZip = await fetch(origin + "/update/installer-zip?c=nuvio", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", "x-nuvio-session": token }
      });
      assert.equal(removedZip.status, 404);

      const removedRestart = await fetch(origin + "/update/restart?c=nuvio", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", "x-nuvio-session": token }
      });
      assert.equal(removedRestart.status, 404);

      const cleaned = await fetch(origin + "/update/clean?c=nuvio", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", "x-nuvio-session": token }
      });
      assert.equal(cleaned.status, 200);
      const cleanedBody = await cleaned.json();
      assert.equal(cleanedBody.ok, true);
      assert.equal(cleanedBody.active, "1.0.0-test");

      const injected = updater.inject("<html><head></head></html>");
      assert.match(injected, /__NUVIO_VIDAA_SESSION__="test-session-token"/);
    },
    updater,
    t
  );
});

test("update.html is served with the session token injected", async (t) => {
  const { appRoot } = await makeAppRoot(t);
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-web-"));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  await fsp.writeFile(
    path.join(root, "update.html"),
    "<html><head></head><body>page</body></html>"
  );
  const updater = createUpdater({ tool, appRoot, token: "injected-token" });
  await serveur(
    async (origin) => {
      const response = await fetch(origin + "/update.html");
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.match(html, /__NUVIO_VIDAA_SESSION__="injected-token"/);
      assert.match(html, /page/);
    },
    updater,
    t,
    root
  );
});

test("updater holds the shared lock and triggers the in-process reload after the install reply", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-reload-tool-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const appRoot = path.join(dir, "app");
  await fsp.mkdir(appRoot, { recursive: true });
  await fsp.writeFile(path.join(appRoot, "active.json"), '{"id":"1.0.0-test"}');
  await fsp.symlink("versions/1.0.0-test", path.join(appRoot, "current"));
  const fakeTool = path.join(dir, "fake-install.cjs");
  await fsp.writeFile(
    fakeTool,
    `const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const lock = path.join(os.tmpdir(), "nuvio-update.lock");
const lockExists = fs.existsSync(lock);
process.stdout.write(JSON.stringify({
  ok: true,
  switched: true,
  installed: { id: "1.1.0-new", version: "1.1.0", files: 1, bytes: 1 },
  previous: "1.0.0-test",
  backup: "update-test",
  locked: process.env.NUVIO_UPDATE_LOCK_HELD === "1",
  lockExists,
  lockPid: lockExists ? fs.readFileSync(lock, "utf8").trim() : ""
}) + "\\n");`
  );
  const lock = lockFile();
  t.after(() => {
    try {
      fs.unlinkSync(lock);
    } catch (_) {}
  });
  let reloadCall = null;
  let releaseReload = null;
  let reloadStarted = null;
  const reloadGate = new Promise((resolve) => {
    releaseReload = resolve;
  });
  const reloaded = new Promise((resolve) => {
    reloadStarted = resolve;
  });
  t.after(() => releaseReload?.());
  const updater = createUpdater({
    tool: fakeTool,
    appRoot,
    token: "reload-token",
    reload: async (result, snapshot) => {
      reloadCall = {
        result,
        snapshot,
        lockDuringReload: fs.existsSync(lock),
        lockPid: fs.existsSync(lock) ? fs.readFileSync(lock, "utf8").trim() : ""
      };
      reloadStarted();
      await reloadGate;
      return { ok: true, reloaded: true };
    }
  });
  t.after(() => updater.close());
  await serveur(
    async (origin) => {
      const response = await fetch(origin + "/update/install?c=nuvio&tag=1.1.0", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", "x-nuvio-session": "reload-token" }
      });
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.ok, true);
      assert.equal(body.reload, true);
      assert.equal(body.installed.id, "1.1.0-new");
      await reloaded;
      assert.equal(reloadCall.result.installed.id, "1.1.0-new");
      assert.equal(reloadCall.result.locked, true);
      assert.equal(reloadCall.result.lockExists, true);
      assert.equal(reloadCall.result.lockPid, String(process.pid));
      assert.equal(reloadCall.lockDuringReload, true);
      assert.equal(reloadCall.lockPid, String(process.pid));
      assert.equal(reloadCall.snapshot.activeRaw, '{"id":"1.0.0-test"}');
      assert.equal(reloadCall.snapshot.current, "versions/1.0.0-test");
      const second = await fetch(origin + "/update/install?c=nuvio&tag=1.2.0", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", "x-nuvio-session": "reload-token" }
      });
      assert.equal(second.status, 409);
      assert.match((await second.json()).error, /update already in progress/);
      releaseReload();
    },
    updater,
    t
  );
  for (let i = 0; i < 50 && fs.existsSync(lock); i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(fs.existsSync(lock), false);
});

test("updater close kills the running child and refuses new requests", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-updater-close-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const pidFile = path.join(dir, "child.pid");
  const slowTool = path.join(dir, "slow.cjs");
  await fsp.writeFile(
    slowTool,
    `const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setInterval(() => {}, 1000);`
  );
  const updater = createUpdater({ tool: slowTool, appRoot: dir, token: "close-token" });
  await serveur(
    async (origin) => {
      const pending = fetch(origin + "/update/check", {
        headers: { "x-nuvio-session": "close-token" }
      });
      for (let i = 0; i < 50 && !fs.existsSync(pidFile); i++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const pid = Number(await fsp.readFile(pidFile, "utf8"));
      assert.ok(pid > 0);
      updater.close();
      const closed = await (await pending).json();
      assert.equal(closed.ok, false);
      assert.match(closed.error, /updater closed/);
      let alive = true;
      for (let i = 0; i < 50 && alive; i++) {
        try {
          process.kill(pid, 0);
        } catch (error) {
          alive = error.code === "EPERM";
        }
        if (alive) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(alive, false);
      const after = await fetch(origin + "/update/status", {
        headers: { "x-nuvio-session": "close-token" }
      });
      assert.equal(after.status, 503);
      assert.match((await after.json()).error, /updater closed/);
    },
    updater,
    t
  );
});

test("updater runs the child tool and reports unreadable output", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-update-tool-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const echo = path.join(dir, "echo.cjs");
  await fsp.writeFile(
    echo,
    'process.stdout.write(JSON.stringify({ ok: true, mode: process.argv[2], args: process.argv.slice(3) }) + "\\n");'
  );
  const broken = path.join(dir, "broken.cjs");
  await fsp.writeFile(broken, 'process.stdout.write("not json\\n");');

  const echoUpdater = createUpdater({ tool: echo, appRoot: dir, token: "t" });
  await serveur(
    async (origin) => {
      const result = await (
        await fetch(origin + "/update/check?tag=1.2.3", {
          headers: { "x-nuvio-session": "t" }
        })
      ).json();
      assert.deepEqual(result, { ok: true, mode: "check", args: ["1.2.3"] });
    },
    echoUpdater,
    t
  );

  const brokenUpdater = createUpdater({ tool: broken, appRoot: dir, token: "t" });
  await serveur(
    async (origin) => {
      const result = await (
        await fetch(origin + "/update/check", { headers: { "x-nuvio-session": "t" } })
      ).json();
      assert.equal(result.ok, false);
      assert.equal(result.error, "unreadable output");
    },
    brokenUpdater,
    t
  );
});
