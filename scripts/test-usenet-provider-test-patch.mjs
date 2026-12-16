import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";

if (!globalThis.localStorage) {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
    clear: () => storage.clear()
  };
}

const require = createRequire(import.meta.url);
const patch = require("../services/tizen/runtime/usenet-provider-test-patch.cjs");

for (const platform of ["tizen", "webos"]) {
  test(`${platform} runtime exposes the NNTP provider test route`, async () => {
    const bundle = await readFile(
      new URL(`../services/${platform}/runtime/media-http.cjs`, import.meta.url),
      "utf8"
    );
    const patched = patch(bundle);
    assert.notEqual(patched, bundle);
    assert.ok(patched.includes("/* NUVIO_USENET_PROVIDER_TEST */"));
    assert.ok(patched.includes("/nzb/provider-test"));
    assert.doesNotThrow(() => new Function(patched));
    assert.equal(patch(patched), patched);
  });
}

test("provider test message mapping matches Android categories", async () => {
  const { usenetProviderTestMessageKey, normalizeUsenetProviderTestResult } =
    await import("../js/core/usenet/usenetProviderTester.js");
  assert.equal(usenetProviderTestMessageKey("success", true), "usenet_provider_test_connected");
  assert.equal(usenetProviderTestMessageKey("success", false), "usenet_provider_test_success");
  assert.equal(usenetProviderTestMessageKey("tls", false), "usenet_provider_test_tls");
  assert.equal(normalizeUsenetProviderTestResult("auth"), "auth");
  assert.equal(normalizeUsenetProviderTestResult("bogus"), "unreachable");
});
