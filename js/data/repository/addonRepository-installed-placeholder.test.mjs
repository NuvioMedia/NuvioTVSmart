import assert from "node:assert/strict";
import { test } from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key)
};

const A = "https://a.example.test/alpha";
const B = "https://b.example.test/beta";
let bDown = false;

function manifest(id) {
  return {
    id,
    name: id,
    version: "1.0.0",
    types: ["movie"],
    catalogs: [{ id: "top", type: "movie", name: "Top" }],
    resources: ["stream"]
  };
}

globalThis.fetch = async (url) => {
  const target = String(url);
  if (target === `${B}/manifest.json`) {
    return bDown
      ? new Response("down", { status: 503 })
      : new Response(JSON.stringify(manifest("b")));
  }
  const id = target.replace(/^https:\/\//, "").split("/")[0];
  return new Response(JSON.stringify(manifest(id)));
};

const { addonRepository: repo } = await import("./addonRepository.js");

async function installBoth() {
  await repo.addAddon(A);
  await repo.addAddon(B);
  await repo.getInstalledAddons({ includeDisabled: true });
}

function resetManifestState() {
  repo.manifestCache.clear();
  repo.manifestCacheTimestamps.clear();
  repo.manifestErrorCache.clear();
  repo.invalidateInstalledAddonsCache();
}

test("an add-on whose manifest fails to load stays in the installed list", async () => {
  await installBoth();
  bDown = true;
  resetManifestState();

  const draft = await repo.getInstalledAddons({ includeDisabled: true });
  const urls = draft.map((addon) => addon.baseUrl);
  assert.ok(urls.includes(B), "unresolved add-on is listed with a placeholder");
  assert.ok(urls.indexOf(A) < urls.indexOf(B), "placeholder keeps the installed position");

  const placeholder = draft.find((addon) => addon.baseUrl === B);
  assert.equal(placeholder.name, "beta");
  assert.deepEqual(placeholder.catalogs, []);
  assert.deepEqual(placeholder.resources, []);

  // The add-on manager page saves the draft URLs as the new installed order.
  await repo.setAddonOrder(urls, { silent: true });
  assert.ok(repo.getInstalledAddonUrls().includes(B), "Save keeps the unresolved add-on installed");
});

test("saving keeps the enabled state of an unresolved disabled add-on", async () => {
  await installBoth();
  repo.setAddonEnabledStates([{ url: B, enabled: false }]);
  bDown = true;
  resetManifestState();

  const draft = await repo.getInstalledAddons({ includeDisabled: true });
  assert.ok(draft.some((addon) => addon.baseUrl === B));

  await repo.setAddonOrder(
    draft.map((addon) => addon.baseUrl),
    { silent: true }
  );
  assert.equal(repo.isAddonEnabled(B), false, "disabled state survives the Save");
});

test("removing an unresolved add-on from the draft still uninstalls it", async () => {
  await installBoth();
  bDown = true;
  resetManifestState();

  const draft = await repo.getInstalledAddons({ includeDisabled: true });
  await repo.setAddonOrder(
    draft.map((addon) => addon.baseUrl).filter((url) => url !== B),
    { silent: true }
  );
  assert.equal(repo.getInstalledAddonUrls().includes(B), false);
});
