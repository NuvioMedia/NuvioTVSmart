import assert from "node:assert/strict";
import { test } from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key)
};

const [{ addonRepository }, { AddonApi }] = await Promise.all([
  import("./addonRepository.js"),
  import("../remote/api/addonApi.js")
]);

const GOOD = "https://good.example.test/addon";
const MALFORMED = {
  "https://null-catalog.example.test/addon": {
    id: "null-catalog",
    name: "Null catalog",
    types: ["movie"],
    catalogs: [null],
    resources: ["stream"]
  },
  "https://object-catalogs.example.test/addon": {
    id: "object-catalogs",
    name: "Object catalogs",
    types: ["movie"],
    catalogs: {},
    resources: ["stream"]
  },
  "https://number-types.example.test/addon": {
    id: "number-types",
    name: "Number types",
    types: 5,
    catalogs: [],
    resources: ["stream"]
  },
  "https://string-resources.example.test/addon": {
    id: "string-resources",
    name: "String resources",
    types: ["movie"],
    catalogs: [],
    resources: "stream"
  },
  "https://number-catalog-type.example.test/addon": {
    id: "number-catalog-type",
    name: "Number catalog type",
    types: ["movie"],
    catalogs: [{ id: "top", type: 5 }],
    resources: ["stream"]
  },
  "https://null-body.example.test/addon": null
};

function repositoryWithUrls(urls) {
  const repository = new addonRepository.constructor();
  repository.getInstalledAddonUrls = () => urls;
  repository.isAddonEnabled = () => true;
  repository.getAddonEnabledStates = () => ({});
  repository.getAddonDisplayNameOverrides = () => ({});
  repository.getAddonDisplayNameOverride = () => "";
  repository.getActiveStorageProfileId = () => 1;
  return repository;
}

test("one malformed manifest fails only its own add-on", async (t) => {
  const originalGetManifest = AddonApi.getManifest;
  const manifests = {
    [GOOD]: {
      id: "good",
      name: "Good",
      types: ["movie"],
      catalogs: [],
      resources: ["stream"]
    },
    ...MALFORMED
  };
  AddonApi.getManifest = async (url) => {
    const base = String(url).replace(/\/manifest\.json$/, "");
    if (!Object.hasOwn(manifests, base)) {
      throw new Error("HTTP 404");
    }
    return manifests[base];
  };
  t.after(() => {
    AddonApi.getManifest = originalGetManifest;
  });

  const urls = [GOOD, ...Object.keys(MALFORMED)];
  const repository = repositoryWithUrls(urls);
  const addons = await repository.getInstalledAddons({ force: true });
  // The malformed add-ons stay installed as placeholders (Android parity), but
  // none of them resolves to a usable manifest.
  assert.equal(addons[0].id, "good");
  assert.deepEqual(
    addons.slice(1).map((addon) => addon.baseUrl),
    Object.keys(MALFORMED)
  );
  addons.slice(1).forEach((addon) => {
    assert.deepEqual(addon.resources, []);
    assert.deepEqual(addon.catalogs, []);
  });

  for (const url of Object.keys(MALFORMED)) {
    const result = await repository.fetchAddon(url, { force: true });
    assert.equal(result.status, "error", url);
  }
});
