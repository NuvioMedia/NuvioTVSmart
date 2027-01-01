import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  get length() {
    return storage.size;
  },
  key: (index) => [...storage.keys()][index] ?? null,
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

globalThis.__NUVIO_ALLOW_BROWSER_PLUGIN_RUNTIME__ = true;
globalThis.Worker = class {};

const { PluginManager } = await import("./pluginManager.js");
const { PluginStore } = await import("../../data/local/pluginStore.js");
const { PluginCodeStore } = await import("../../data/local/pluginCodeStore.js");
const { PluginServiceClient } = await import("../../platform/pluginServiceClient.js");
const { ProfileManager } = await import("../profile/profileManager.js");

const repository = (id) => ({
  id,
  name: id,
  url: `https://${id}.example/manifest.json`,
  type: "NUVIO_JS",
  enabled: true,
  lastUpdated: 0,
  scraperCount: 1
});
const provider = (id, repositoryId) => ({
  id,
  repositoryId,
  manifestId: "provider",
  name: id,
  filename: "provider.js",
  type: "NUVIO_JS",
  codeAvailable: true
});
const ids = (profileId) => {
  const state = PluginStore.get(profileId);
  return [state.repositories, state.scrapers].map((list) => list.map(({ id }) => id));
};

/** Answers like a repository, running `during` while the provider code downloads. */
function serve(t, during) {
  const requests = [];
  t.mock.method(PluginServiceClient, "fetch", async ({ url }) => {
    requests.push(url);
    if (!url.endsWith(".js")) {
      const body = JSON.stringify({
        name: "Renamed",
        version: "2",
        scrapers: [{ id: "provider", name: "Provider", version: "2", filename: "provider.js" }]
      });
      return { ok: true, status: 200, body };
    }
    await during();
    return { ok: true, status: 200, body: "module.exports = {}" };
  });
  return requests;
}

async function start(t, profiles) {
  storage.clear();
  const list = Object.keys(profiles).map((id) => ({ id, name: id, profileIndex: Number(id) }));
  await ProfileManager.replaceProfiles(list);
  for (const [id, state] of Object.entries(profiles)) PluginStore.replace(state, id);
  await ProfileManager.setActiveProfile("2");
}

test("a refresh that crosses a profile switch keeps the plugins of both profiles", async (t) => {
  await start(t, {
    1: { repositories: [repository("first")], scrapers: [provider("p1", "first")] },
    2: { repositories: [repository("second")], scrapers: [provider("p2", "second")] }
  });
  serve(t, () => ProfileManager.setActiveProfile("1"));
  await PluginManager.refreshInstalledRepositories();
  assert.equal(ProfileManager.getActiveProfileId(), "1");
  assert.deepEqual(ids("1"), [["first"], ["p1"]]);
  assert.deepEqual(ids("2"), [["second"], ["p2"]]);
  assert.equal(PluginStore.get("2").repositories[0].name, "Renamed");
  assert.equal(PluginStore.get("1").repositories[0].name, "first");
});

test("deleting the profile during a refresh stops it and leaves no plugin data behind", async (t) => {
  // A new profile starts from the primary list, so both hold the same repositories.
  const shared = {
    repositories: [repository("one"), repository("two")],
    scrapers: [provider("a", "one"), provider("b", "two")]
  };
  await start(t, { 1: shared, 2: shared });
  const requests = serve(t, () =>
    ProfileManager.replaceProfiles([{ id: "1", name: "1", profileIndex: 1 }])
  );
  const results = await PluginManager.refreshInstalledRepositories();
  assert.deepEqual(
    results.map(({ ok }) => ok),
    [false]
  );
  assert.ok(!requests.some((url) => url.includes("two.example")));
  assert.ok(![...storage].some(([, value]) => value.includes("Renamed")));
});

test("providers whose repository is gone are removed with their code", async (t) => {
  await start(t, {
    1: { repositories: [], scrapers: [] },
    2: {
      repositories: [{ ...repository("kept"), lastUpdated: Date.now() }],
      scrapers: [provider("good", "kept"), provider("orphan", "gone")]
    }
  });
  await PluginCodeStore.save("orphan", "code", {}, { maxBytes: 1000, profile: "2" });
  const requests = serve(t, () => {});
  await PluginManager.refreshInstalledRepositories();
  assert.deepEqual(ids("2"), [["kept"], ["good"]]);
  assert.equal(await PluginCodeStore.get("orphan", "2"), null);
  assert.deepEqual(requests, [], "a recent complete repository is not read again");
});
