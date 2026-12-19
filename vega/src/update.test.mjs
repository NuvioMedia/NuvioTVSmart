import assert from "node:assert/strict";
import test from "node:test";
import { getLatestAppUpdateWithRetry } from "../../js/core/update/appUpdateService.js";

test("Vega only announces a newer stable release with the official ARMv7 package", async () => {
  const name = "NuvioTV-Vega-armv7-1.7.0.vpkg";
  const asset = {
    name,
    browser_download_url:
      "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/1.7.0/" + name,
    state: "uploaded",
    digest: "sha256:" + "a".repeat(64),
    size: 123
  };
  const check = (overrides = {}, changes = {}, platform = "vega") =>
    getLatestAppUpdateWithRetry({
      currentVersion: "1.6.5",
      platform,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ tag_name: "1.7.0", assets: [{ ...asset, ...changes }], ...overrides })
      })
    });
  assert.equal((await check()).tag, "1.7.0");
  assert.equal(await check({ prerelease: true }), null);
  assert.equal(await check({ draft: true }), null);
  assert.equal(await check({ assets: [] }), null);
  assert.equal(await check({}, { digest: null }), null);
  assert.equal(await check({}, { name: name.replace("armv7", "aarch64") }), null);
  assert.equal(await check({}, { browser_download_url: "https://example.org/" + name }), null);
  assert.equal((await check({ assets: [] }, {}, "webos")).tag, "1.7.0");
});
