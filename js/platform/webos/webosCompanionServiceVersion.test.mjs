import assert from "node:assert/strict";
import test from "node:test";
import { supportsWebOsCompanionService } from "./webosCompanionService.js";

test("the webOS companion service requires the Node 8 runtime", () => {
  assert.equal(supportsWebOsCompanionService(3), false);
  assert.equal(supportsWebOsCompanionService(4), false);
  assert.equal(supportsWebOsCompanionService(5), true);
  assert.equal(supportsWebOsCompanionService(6), true);
});

test("webOS 4 exposes only updater and Developer Mode requests", async (t) => {
  const { Platform } = await import("../index.js");
  const { WebOsLunaService } = await import("./webosLunaService.js");
  const { requestWebOsCompanionService } = await import("./webosCompanionService.js");
  t.mock.method(Platform, "getName", () => "webos");
  const version = t.mock.method(Platform, "getWebOsMajorVersion", () => 4);
  t.mock.method(WebOsLunaService, "isAvailable", () => true);
  t.mock.method(WebOsLunaService, "request", async (_, { method }) => ({ method }));
  for (const method of [
    "startAppUpdate",
    "appUpdateStatus",
    "devModeRenewalConfigure",
    "devModeRenewalTick"
  ]) {
    assert.equal((await requestWebOsCompanionService({ method })).payload.method, method);
  }
  await assert.rejects(requestWebOsCompanionService({ method: "ping" }));
  await assert.rejects(requestWebOsCompanionService({ method: "playbackServiceKeepAlive" }));
  version.mock.mockImplementation(() => 3);
  await assert.rejects(requestWebOsCompanionService({ method: "startAppUpdate" }));
});
