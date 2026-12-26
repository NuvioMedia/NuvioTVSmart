import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
// Make the shared runtime profile detect a TV runtime so the default
// constrained request budgets are exercised in Node.
globalThis.__NUVIO_PLATFORM__ = "tizen";

const { addonRepository } = await import("./addonRepository.js");
const { streamRepository } = await import("./streamRepository.js");
const { getTvRuntimePerformanceProfile, resetTvRuntimePerformanceProfile } =
  await import("../../platform/tvRuntimePerformance.js");
resetTvRuntimePerformanceProfile();

test("constrained addon manifest reads and refreshes run through the bounded queue", async () => {
  const urls = Array.from({ length: 8 }, (_, index) => `https://addon-${index}.example.test`);
  let active = 0;
  let maxActive = 0;
  const finish = () => {
    active -= 1;
  };
  const makeRepository = () => {
    const repository = new addonRepository.constructor();
    repository.getInstalledAddonUrls = () => urls;
    repository.isAddonEnabled = () => true;
    repository.getAddonEnabledStates = () => ({});
    repository.getAddonDisplayNameOverrides = () => ({});
    repository.getAddonDisplayNameOverride = () => "";
    repository.getActiveStorageProfileId = () => 1;
    repository.fetchAddon = async (url) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      finish();
      return {
        status: "success",
        data: {
          id: url,
          name: url,
          baseUrl: url,
          types: ["movie"],
          catalogs: [],
          resources: [{ name: "stream", types: ["movie"] }]
        }
      };
    };
    return repository;
  };

  const constrained = makeRepository();
  const addons = await constrained.getInstalledAddons({ force: true });
  assert.equal(addons.length, urls.length);
  assert.equal(constrained.getManifestRequestConcurrency(), 4);
  assert.equal(maxActive, 4, "manifest load should keep four requests in flight");

  active = 0;
  maxActive = 0;
  const refreshed = makeRepository();
  await refreshed.refreshInstalledAddons();
  assert.equal(maxActive, 4, "manifest refresh should keep four requests in flight");

  active = 0;
  maxActive = 0;
  const unbounded = makeRepository();
  unbounded.getManifestRequestConcurrency = () => 0;
  await unbounded.getInstalledAddons({ force: true });
  assert.equal(maxActive, urls.length, "non-constrained runtimes keep the existing fan-out");
});

test("slow add-ons do not hold back a fast one on constrained runtimes", async () => {
  const sourceAddons = Array.from({ length: 8 }, (_, index) => ({
    id: `addon-${index}`,
    baseUrl: `https://stream-${index}.example.test`,
    name: `Addon ${index}`,
    displayName: `Addon ${index}`,
    orderIndex: index * 2 + 2,
    types: ["movie"],
    catalogs: [],
    resources: [{ name: "stream", types: ["movie"] }]
  }));
  const fastUrl = sourceAddons[7].baseUrl;
  let releaseSlow;
  const slowGate = new Promise((resolve) => {
    releaseSlow = resolve;
  });
  const requested = [];
  const announced = [];
  const chunks = [];
  let onFirstChunk;
  const firstChunk = new Promise((resolve) => {
    onFirstChunk = resolve;
  });

  assert.equal(getTvRuntimePerformanceProfile().isPerformanceConstrained, true);
  const repository = new streamRepository.constructor();
  repository.getPluginStreams = async () => [];
  repository.getStreamsFromAddon = async (baseUrl) => {
    requested.push(baseUrl);
    if (baseUrl !== fastUrl) await slowGate;
    return { status: "success", data: [{ name: "Source", url: `${baseUrl}/movie.mkv` }] };
  };
  const search = repository.fetchStreamsFromAllSources(
    "movie",
    "tt1234567",
    {
      onAddon: (addon) => announced.push(addon.name),
      onChunk: (chunk) => {
        chunks.push(chunk.data[0].addonName);
        onFirstChunk();
      }
    },
    sourceAddons
  );
  // Release the slow add-ons anyway, so a regression fails instead of hanging.
  const fallback = setTimeout(releaseSlow, 500);
  await firstChunk;
  clearTimeout(fallback);
  assert.deepEqual(chunks, ["Addon 7"]);
  assert.equal(requested.length, sourceAddons.length);
  assert.equal(announced.length, sourceAddons.length);

  releaseSlow();
  const result = await search;
  assert.equal(result.status, "success");
  assert.equal(result.data.length, sourceAddons.length);
});
