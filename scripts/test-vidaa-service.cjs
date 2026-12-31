const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createService } = require("../services/vidaa/service.cjs");
const path = require("node:path");
test("VIDAA local HTTP host serves only bundled files and supports byte ranges", async (t) => {
  const server = createService(path.join(__dirname, "../services/vidaa/fixtures/probe"));
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  const get = (file, range) => fetch(url + file, { headers: range ? { range } : {} });
  assert.equal((await get("/")).status, 200);
  assert.equal((await get("/%2e%2e%2fcheck.cjs")).status, 404);
  assert.equal((await get("/%ZZ")).status, 400);
  assert.equal((await fetch(url, { method: "POST" })).status, 405);
  const file = "/test.webm?v=1";
  const full = Buffer.from(await (await get(file)).arrayBuffer());
  for (const [range, start, end] of [
    ["bytes=5-12", 5, 13],
    ["bytes=-8", full.length - 8, full.length],
    ["bytes=900-", 900, full.length]
  ]) {
    const res = await get(file, range);
    assert.equal(res.status, 206);
    assert.equal(
      res.headers.get("content-range"),
      "bytes " + start + "-" + (end - 1) + "/" + full.length
    );
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), full.subarray(start, end));
  }
  for (const range of ["bytes=8-5", "bytes=-0", "bytes=99999999-"])
    assert.equal((await get(file, range)).status, 416);
});
