const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const NuvioVidaaService = require("../vidaa/tv-service.cjs");

test("VIDAA TV service starts as a platform service and serves the app on loopback", async (t) => {
  const service = new NuvioVidaaService(
    {},
    { port: 0, root: path.join(__dirname, "../tools/vidaa-lab/probe") }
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
