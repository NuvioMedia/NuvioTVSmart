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

test("the Tizen runtime prepares its app directory before the vendored mkdir", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const {
    ensureRuntimeAppDirectory
  } = require("../services/tizen/runtime/tizen-media-runtime-patch.cjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nuvio-runtime-dir-"));
  const appPath = path.join(root, "nested", "nuvio-enginefs-runtime");
  const previousAppPath = process.env.APP_PATH;
  try {
    process.env.APP_PATH = appPath;
    ensureRuntimeAppDirectory();
    assert.equal(fs.statSync(appPath).isDirectory(), true);
  } finally {
    if (previousAppPath === undefined) delete process.env.APP_PATH;
    else process.env.APP_PATH = previousAppPath;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the prepatched Tizen runtime bundle carries every EngineFS patch idempotently", async () => {
  const {
    buildTizenMediaRuntimeSource
  } = require("../services/tizen/runtime/tizen-media-runtime-patch.cjs");
  const filename = "services/tizen/runtime/media-http.cjs";
  const raw = await readFile(new URL(`../${filename}`, import.meta.url), "utf8");
  const once = buildTizenMediaRuntimeSource(raw, filename);
  assert.notEqual(once, raw);
  for (const marker of [
    "/* NUVIO_CACHE_ROUTES */",
    "/* NUVIO_ENGINEFS_SEEDS */",
    "/* NUVIO_USENET_NZB_SELECTION */",
    "/* NUVIO_USENET_PROVIDER_TEST */",
    "/* NUVIO_USENET_STATS */",
    "/* NUVIO_USENET_STATS_ROUTE */",
    "/* NUVIO_USENET_PROVIDER_TUNE */",
    "/* NUVIO_TRACKS_READER_FIXES */",
    "/* NUVIO_FIX_PROXY */"
  ]) {
    assert.ok(once.includes(marker), `prepatched runtime must include ${marker}`);
  }
  assert.equal(buildTizenMediaRuntimeSource(once, filename), once);
});
