import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const phone = require("../services/phone-config.cjs");

test("a phone page's /api call waits for the TV app's answer", async () => {
  const token = "c".repeat(64);
  const html =
    "<!DOCTYPE html><html><head><title>X</title></head><body><script>fetch('/api/settings')</script></body></html>";
  const session = await phone.start({ token, html });
  try {
    const base = `http://127.0.0.1:${session.port}/${token}`;
    const page = await (await fetch(`${base}/`)).text();
    assert.match(page, new RegExp(`fetch=function`), "the fetch shim rewrites /api calls");
    assert.match(
      page,
      new RegExp(`<script nonce="${token}">fetch`),
      "page scripts carry the nonce"
    );
    const call = fetch(`${base}/api/settings`, { method: "POST", body: JSON.stringify({ a: 1 }) });
    let requests = [];
    for (let i = 0; i < 50 && !requests.length; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      requests = phone.read(token).requests;
    }
    assert.equal(requests.length, 1);
    assert.deepEqual(
      { method: requests[0].method, path: requests[0].path, body: JSON.parse(requests[0].body) },
      { method: "POST", path: "/api/settings", body: { a: 1 } }
    );
    assert.equal(phone.respond(token, requests[0].id, 200, '{"status":"saved"}'), true);
    const response = await call;
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "saved" });
    assert.equal((await fetch(`http://127.0.0.1:${session.port}/${"d".repeat(64)}/`)).status, 404);
  } finally {
    phone.stop(token);
  }
});
