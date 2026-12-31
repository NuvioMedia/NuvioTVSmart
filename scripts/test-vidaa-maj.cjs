const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const JSZip = require("jszip");
const { createUpdater } = require("../vidaa/maj.cjs");
const { createService } = require("../vidaa/service.cjs");
const { extraitZip } = require("../vidaa/maj-outil.cjs");

const outil = path.join(__dirname, "../vidaa/maj-outil.cjs");
const probeRoot = path.join(__dirname, "../vidaa/fixtures/probe");

async function appRootTemporaire(t) {
  const appRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-maj-"));
  t.after(() => fsp.rm(appRoot, { recursive: true, force: true }));
  const version = path.join(appRoot, "versions", "1.0.0-test");
  await fsp.mkdir(version, { recursive: true });
  await fsp.writeFile(
    path.join(appRoot, "active.json"),
    JSON.stringify({
      version: "1.0.0",
      id: "1.0.0-test",
      installedAt: "2026-01-01T00:00:00.000Z",
      previous: null,
      files: { "service.cjs": "abc" }
    })
  );
  await fsp.symlink(path.join("versions", "1.0.0-test"), path.join(appRoot, "current"));
  return appRoot;
}

async function serveur(request, updater, t) {
  const server = createService(probeRoot, { updater });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections?.();
  });
  return request("http://127.0.0.1:" + server.address().port);
}

test("maj-outil etat reads active.json and installed versions", async (t) => {
  const appRoot = await appRootTemporaire(t);
  const run = spawnSync(process.execPath, [outil, "etat"], {
    env: { ...process.env, NUVIO_APP_ROOT: appRoot },
    encoding: "utf8"
  });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout.trim());
  assert.equal(result.ok, true);
  assert.equal(result.local.actif.version, "1.0.0");
  assert.equal(result.local.actif.id, "1.0.0-test");
  assert.equal(result.local.actif.fichiers, 1);
  assert.equal(result.local.courant, path.join("versions", "1.0.0-test"));
  assert.deepEqual(result.local.versions, ["1.0.0-test"]);
});

test("maj-outil nettoyer keeps the active and previous versions only", async (t) => {
  const appRoot = await appRootTemporaire(t);
  for (const nom of ["0.9.0-old", "0.8.0-older", "1.1.0-next"]) {
    await fsp.mkdir(path.join(appRoot, "versions", nom), { recursive: true });
  }
  const active = JSON.parse(await fsp.readFile(path.join(appRoot, "active.json"), "utf8"));
  active.previous = "0.9.0-old";
  await fsp.writeFile(path.join(appRoot, "active.json"), JSON.stringify(active));
  const run = spawnSync(process.execPath, [outil, "nettoyer"], {
    env: { ...process.env, NUVIO_APP_ROOT: appRoot },
    encoding: "utf8"
  });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout.trim());
  assert.equal(result.ok, true);
  assert.deepEqual(result.supprimees.sort(), ["0.8.0-older", "1.1.0-next"]);
  assert.deepEqual((await fsp.readdir(path.join(appRoot, "versions"))).sort(), [
    "0.9.0-old",
    "1.0.0-test"
  ]);
});

test("extraitZip extracts DEFLATE entries and computes their SHA-256", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-zip-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const zip = new JSZip();
  zip.file("service.cjs", "service");
  zip.file("web/index.html", "<!doctype html><title>Nuvio</title>");
  zip.file("web/assets/a.txt", "bonjour");
  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });

  const result = extraitZip(buffer, dir);
  assert.equal(result.fichiers, 3);
  assert.equal(await fsp.readFile(path.join(dir, "web/assets/a.txt"), "utf8"), "bonjour");
  assert.equal(
    result.manifest["service.cjs"],
    crypto.createHash("sha256").update("service").digest("hex")
  );
  assert.throws(() => extraitZip(Buffer.from("not a zip"), dir), /end of directory/);
});

test("updater routes expose local state and guard actions", async (t) => {
  const appRoot = await appRootTemporaire(t);
  let redemarre = 0;
  const updater = createUpdater({
    outil,
    appRoot,
    exit: () => {
      redemarre += 1;
    },
    restartDelayMs: 20
  });

  await serveur(
    async (origin) => {
      const etat = await (await fetch(origin + "/maj/etat")).json();
      assert.equal(etat.ok, true);
      assert.equal(etat.local.actif.version, "1.0.0");

      const crossSite = await fetch(origin + "/maj/installer?c=nuvio", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" }
      });
      assert.equal(crossSite.status, 403);

      const sansConfirmation = await fetch(origin + "/maj/redemarrer", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" }
      });
      assert.equal(sansConfirmation.status, 400);

      const mauvaisTag = await fetch(origin + "/maj/verifier?tag=" + encodeURIComponent("bad tag"));
      assert.equal(mauvaisTag.status, 400);

      const mauvaiseMethode = await fetch(origin + "/maj/etat", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" }
      });
      assert.equal(mauvaiseMethode.status, 405);

      const arret = await fetch(origin + "/maj/redemarrer?c=nuvio", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" }
      });
      assert.equal(arret.status, 200);
      assert.equal((await arret.json()).action, "restart");

      const nettoyage = await fetch(origin + "/maj/nettoyer?c=nuvio", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" }
      });
      assert.equal(nettoyage.status, 200);
      const resultatNettoyage = await nettoyage.json();
      assert.equal(resultatNettoyage.ok, true);
      assert.equal(resultatNettoyage.active, "1.0.0-test");

      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(redemarre, 1);
    },
    updater,
    t
  );
});

test("updater runs the child tool and reports unreadable output", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-maj-outil-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const echo = path.join(dir, "echo.cjs");
  await fsp.writeFile(
    echo,
    'process.stdout.write(JSON.stringify({ ok: true, mode: process.argv[2], args: process.argv.slice(3) }) + "\\n");'
  );
  const broken = path.join(dir, "broken.cjs");
  await fsp.writeFile(broken, 'process.stdout.write("not json\\n");');

  const echoUpdater = createUpdater({ outil: echo, appRoot: dir });
  await serveur(
    async (origin) => {
      const result = await (await fetch(origin + "/maj/verifier?tag=1.2.3")).json();
      assert.deepEqual(result, { ok: true, mode: "verifier", args: ["1.2.3"] });
    },
    echoUpdater,
    t
  );

  const brokenUpdater = createUpdater({ outil: broken, appRoot: dir });
  await serveur(
    async (origin) => {
      const result = await (await fetch(origin + "/maj/verifier")).json();
      assert.equal(result.ok, false);
      assert.equal(result.erreur, "unreadable output");
    },
    brokenUpdater,
    t
  );
});
