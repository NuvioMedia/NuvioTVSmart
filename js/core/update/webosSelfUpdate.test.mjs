import assert from "node:assert/strict";
import test from "node:test";
import { Platform } from "../../platform/index.js";
import {
  autoUpdateWebos,
  installWebosUpdate,
  setWebosAutomaticUpdates,
  takeWebosAppliedUpdateNotice,
  webosAutomaticUpdatesEnabled
} from "./webosSelfUpdate.js";

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear()
  };
}

globalThis.localStorage = createMemoryStorage();

function resetStorage() {
  globalThis.localStorage.clear();
}

const update = {
  tag: "1.7.1",
  title: "Nuvio 1.7.1",
  notes: "Release notes",
  webosPackage: { url: "https://github.com/NuvioMedia/x.ipk", sha256: "a".repeat(64) }
};

test("webOS automatic update preference persists and notifies listeners", () => {
  resetStorage();
  const events = [];
  globalThis.dispatchEvent = (event) => events.push(event.type);
  try {
    assert.equal(webosAutomaticUpdatesEnabled(), false);
    setWebosAutomaticUpdates(true);
    assert.equal(webosAutomaticUpdatesEnabled(), true);
    assert.deepEqual(events, ["nuvio-update-preference"]);
    setWebosAutomaticUpdates(false);
    assert.equal(webosAutomaticUpdatesEnabled(), false);
    assert.deepEqual(events, ["nuvio-update-preference", "nuvio-update-preference"]);
  } finally {
    delete globalThis.dispatchEvent;
  }
});

test("manual Homebrew install reports progress and does not show the automatic notice", async () => {
  resetStorage();
  const seen = [];
  const installer = {
    install: async (onProgress) => {
      onProgress({ installing: false, percent: 42 });
      onProgress({ installing: true, percent: null });
    }
  };
  await installWebosUpdate(update, {
    onProgress: (progress) => seen.push(progress),
    resolveInstaller: async () => installer
  });
  assert.deepEqual(seen, [
    { installing: false, percent: 42 },
    { installing: true, percent: null }
  ]);
  assert.equal(takeWebosAppliedUpdateNotice("1.7.1"), null);
});

test("a missing Homebrew Channel keeps the installer requirement", async () => {
  resetStorage();
  await assert.rejects(
    installWebosUpdate(update, { resolveInstaller: async () => null }),
    /Nuvio TV Installer/
  );
});

test("automatic install stores a one-time notice for the new version and clears it on failure", async () => {
  resetStorage();
  await installWebosUpdate(update, {
    automatic: true,
    resolveInstaller: async () => ({ install: async () => {} })
  });
  const notice = takeWebosAppliedUpdateNotice("1.7.1");
  assert.equal(notice.tag, "1.7.1");
  assert.equal(notice.title, "Nuvio 1.7.1");
  assert.equal(notice.notes, "Release notes");
  assert.equal(notice.auto, true);
  assert.equal(takeWebosAppliedUpdateNotice("1.7.1"), null);

  await assert.rejects(
    installWebosUpdate(update, {
      automatic: true,
      resolveInstaller: async () => ({
        install: async () => {
          throw new Error("install failed");
        }
      })
    }),
    /install failed/
  );
  assert.equal(takeWebosAppliedUpdateNotice("1.7.1"), null);
});

test("webOS automatic updates wait for the preference, idle app and Homebrew", async () => {
  const previous = Platform.current;
  Platform.current = { name: "webos" };
  try {
    resetStorage();
    assert.equal(await autoUpdateWebos(update, { startDelayMs: 0 }), false);

    setWebosAutomaticUpdates(true);
    let busy = true;
    let resolveInstallerCalls = 0;
    let installed = 0;
    const grants = [];
    const result = autoUpdateWebos(update, {
      startDelayMs: 0,
      isBusy: () => busy,
      sleepFn: async (ms) => {
        grants.push(ms);
        busy = false;
      },
      resolveInstaller: async () => {
        resolveInstallerCalls += 1;
        return {
          install: async () => {
            installed += 1;
          }
        };
      }
    });
    const finished = await result;
    assert.equal(finished, true);
    assert.equal(resolveInstallerCalls, 1);
    assert.equal(installed, 1);
    assert.deepEqual(grants, [5000]);
    assert.equal(takeWebosAppliedUpdateNotice("1.7.1")?.tag, "1.7.1");
  } finally {
    Platform.current = previous;
  }
});
