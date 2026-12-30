const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const NuvioVidaaService = require("../vidaa/tv-service.cjs");

test("VIDAA TV service starts as a platform service and serves the app on loopback", async (t) => {
  const service = new NuvioVidaaService(
    {},
    { port: 0, root: path.join(__dirname, "../vidaa/fixtures/probe") }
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

const bundled = path.join(__dirname, "../vidaa/runtime/service.cjs");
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
