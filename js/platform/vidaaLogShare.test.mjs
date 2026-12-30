import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getVidaaLogShareState,
  startVidaaLogShare,
  stopVidaaLogShare,
  subscribeToVidaaLogShare
} from "./vidaa/logShare.js";

const origin = "http://127.0.0.1:8810";

test("VIDAA log share sends the app buffer and streams new app events to the service", async (t) => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.__NUVIO_PLATFORM__ = "vidaa";
  globalThis.__NUVIO_VIDAA_SESSION__ = "a".repeat(64);
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: { hostname: "127.0.0.1", origin }
  });
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "/_vidaa/rpc");
    const body = JSON.parse(init.body);
    calls.push(body);
    if (body.method === "startLogShare") {
      return Response.json({
        returnValue: true,
        code: "123456",
        port: 8812,
        address: "192.168.1.50",
        expiresAt: Date.now() + 60000
      });
    }
    if (body.method === "pushLogShareLogs") {
      return Response.json({ returnValue: true, accepted: true, active: true });
    }
    if (body.method === "stopLogShare") {
      return Response.json({ returnValue: true, stopped: true });
    }
    return Response.json({ returnValue: false, errorText: "Unexpected method" });
  };
  t.after(() => {
    stopVidaaLogShare({ notify: false });
    globalThis.fetch = originalFetch;
    delete globalThis.__NUVIO_PLATFORM__;
    delete globalThis.__NUVIO_VIDAA_SESSION__;
    delete globalThis.location;
  });

  const changes = [];
  const unsubscribe = subscribeToVidaaLogShare(() => changes.push(getVidaaLogShareState()));
  t.after(unsubscribe);
  console.warn("app buffer warning before share");
  const state = await startVidaaLogShare();
  assert.deepEqual(state.code, "123456");
  assert.equal(state.port, 8812);
  assert.deepEqual(getVidaaLogShareState(), state);
  const startCall = calls.find((call) => call.method === "startLogShare");
  assert.ok(
    startCall.parameters.logs.some((entry) => entry.message.includes("app buffer warning"))
  );
  assert.ok(startCall.parameters.logs.every((entry) => entry.source === "app"));

  console.warn("app warning while sharing");
  await new Promise((resolve) => setTimeout(resolve, 450));
  const pushCall = calls.find((call) => call.method === "pushLogShareLogs");
  assert.ok(pushCall, "new app logs are pushed to the TV service");
  assert.ok(
    pushCall.parameters.logs.some((entry) => entry.message.includes("app warning while sharing"))
  );

  stopVidaaLogShare();
  assert.equal(getVidaaLogShareState(), null);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(calls.some((call) => call.method === "stopLogShare"));
  assert.equal(changes.length, 2);
  assert.equal(changes[0].code, "123456");
  assert.equal(changes[1], null);
});
