import test from "node:test";
import assert from "node:assert/strict";
import { resolveVidaaUpdateInstaller } from "./appUpdatePrompt.js";

test("Vidaa local updater opens the TV update page when the service answers", async () => {
  const calls = [];
  let navigated = "";
  const installer = await resolveVidaaUpdateInstaller({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true };
    },
    navigate: (url) => {
      navigated = url;
    }
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/maj/etat");
  assert.equal(calls[0].options.cache, "no-store");
  assert.ok(installer);

  installer.install();
  assert.equal(navigated, "/maj.html?retour=nuvio");
});

test("Vidaa local updater stays unavailable when the service does not answer", async () => {
  let navigated = "";
  const installer = await resolveVidaaUpdateInstaller({
    fetchImpl: async () => {
      throw new Error("connection refused");
    },
    navigate: (url) => {
      navigated = url;
    }
  });

  assert.equal(installer, null);
  assert.equal(navigated, "");
});

test("Vidaa local updater stays unavailable when the service has no updater", async () => {
  const installer = await resolveVidaaUpdateInstaller({
    fetchImpl: async () => ({ ok: false, status: 404 }),
    navigate: () => {}
  });

  assert.equal(installer, null);
});
