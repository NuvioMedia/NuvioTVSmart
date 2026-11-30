import assert from "node:assert/strict";
import test from "node:test";

import {
  DEBRID_DEVICE_AUTH_STATUS,
  DebridDeviceAuthService,
  parsePremiumizeDeviceTokenResult,
  parseTorboxDeviceTokenResult
} from "../../../core/debrid/debridDeviceAuthService.js";

const originalFetch = globalThis.fetch;
const flushTasks = () => new Promise((resolve) => setImmediate(resolve));

test("debrid requests abort a stalled fetch and settle with a timeout error", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  let requestSignal = null;
  globalThis.fetch = (_url, init) => {
    requestSignal = init.signal;
    return new Promise(() => {});
  };
  const { DebridApi } = await import("./debridApi.js");

  const pending = DebridApi.torboxListCloudItems("api-key", "v1/api/torrents/mylist");
  await flushTasks();
  t.mock.timers.tick(30000);
  const response = await pending;

  assert.equal(response.ok, false);
  assert.equal(response.status, 0);
  assert.equal(response.data, null);
  assert.equal(response.error?.name, "TimeoutError");
  assert.equal(requestSignal?.aborted, true);
});

test("debrid requests settle when only the response body stalls", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () => ({ ok: true, status: 200, text: () => new Promise(() => {}) });
  const { DebridApi } = await import("./debridApi.js");

  const pending = DebridApi.torboxListCloudItems("api-key", "v1/api/torrents/mylist");
  await flushTasks();
  t.mock.timers.tick(30000);
  const response = await pending;

  assert.equal(response.ok, false);
  assert.equal(response.status, 0);
  assert.equal(response.error?.name, "TimeoutError");
});

test("device authorization keeps parsing successful responses", async (t) => {
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ success: true, data: { device_code: "code" } }), { status: 200 });
  const { DebridApi } = await import("./debridApi.js");

  const response = await DebridApi.startTorboxDeviceAuthorization("Nuvio");

  assert.equal(response.ok, true);
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, { success: true, data: { device_code: "code" } });
});

test("device sign-in keeps polling when a redeem request has no provider answer", () => {
  const response = { ok: false, status: 0, data: null, text: "", error: new Error("timeout") };
  assert.deepEqual(parseTorboxDeviceTokenResult(response), {
    status: DEBRID_DEVICE_AUTH_STATUS.PENDING
  });
  assert.deepEqual(parsePremiumizeDeviceTokenResult(response), {
    status: DEBRID_DEVICE_AUTH_STATUS.PENDING
  });
});

test("a failed network request keeps the torbox device sign-in alive", async (t) => {
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };

  const result = await DebridDeviceAuthService.redeem("torbox", "DEVICE-CODE");

  assert.equal(result.status, DEBRID_DEVICE_AUTH_STATUS.PENDING);
});

test("device sign-in still ends on a definitive provider answer", () => {
  assert.equal(
    parseTorboxDeviceTokenResult({ ok: false, status: 410, data: { detail: "expired" } }).status,
    DEBRID_DEVICE_AUTH_STATUS.EXPIRED
  );
  assert.equal(
    parseTorboxDeviceTokenResult({ ok: false, status: 500, data: { detail: "provider down" } })
      .status,
    DEBRID_DEVICE_AUTH_STATUS.FAILED
  );
  assert.equal(
    parsePremiumizeDeviceTokenResult({
      ok: false,
      status: 403,
      data: { error: "access_denied", error_description: "Denied" }
    }).status,
    DEBRID_DEVICE_AUTH_STATUS.FAILED
  );
});
