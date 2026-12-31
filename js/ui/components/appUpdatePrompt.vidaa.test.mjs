import test from "node:test";
import assert from "node:assert/strict";
import { resolveVidaaUpdateInstaller } from "./appUpdatePrompt.js";

test("Vidaa local updater opens the TV update page when the service answers", async () => {
  const calls = [];
  let navigated = "";
  const installer = await resolveVidaaUpdateInstaller({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, json: async () => ({ ok: true }) };
    },
    navigate: (url) => {
      navigated = url;
    },
    token: "session-token"
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/update/status");
  assert.equal(calls[0].options.cache, "no-store");
  assert.equal(calls[0].options.headers["x-nuvio-session"], "session-token");
  assert.ok(installer);

  installer.install();
  assert.equal(navigated, "/update.html?from=nuvio");
});

test("Vidaa local updater stays unavailable without a session token", async () => {
  let called = false;
  const installer = await resolveVidaaUpdateInstaller({
    fetchImpl: async () => {
      called = true;
      return { ok: true, json: async () => ({ ok: true }) };
    },
    navigate: () => {},
    token: ""
  });

  assert.equal(installer, null);
  assert.equal(called, false);
});

test("Vidaa local updater stays unavailable when the service does not answer", async () => {
  let navigated = "";
  const installer = await resolveVidaaUpdateInstaller({
    fetchImpl: async () => {
      throw new Error("connection refused");
    },
    navigate: (url) => {
      navigated = url;
    },
    token: "session-token"
  });

  assert.equal(installer, null);
  assert.equal(navigated, "");
});

test("Vidaa local updater stays unavailable when the service has no updater", async () => {
  const installer = await resolveVidaaUpdateInstaller({
    fetchImpl: async () => ({ ok: false, status: 404 }),
    navigate: () => {},
    token: "session-token"
  });

  assert.equal(installer, null);
});

test("Vidaa local updater stays unavailable when the status JSON is not ok", async () => {
  const installer = await resolveVidaaUpdateInstaller({
    fetchImpl: async () => ({ ok: true, json: async () => ({ ok: false, error: "missing tool" }) }),
    navigate: () => {},
    token: "session-token"
  });

  assert.equal(installer, null);
});

test("Vidaa local updater stays unavailable when the status body is unreadable", async () => {
  const installer = await resolveVidaaUpdateInstaller({
    fetchImpl: async () => ({
      ok: true,
      json: async () => {
        throw new Error("not json");
      }
    }),
    navigate: () => {},
    token: "session-token"
  });

  assert.equal(installer, null);
});
