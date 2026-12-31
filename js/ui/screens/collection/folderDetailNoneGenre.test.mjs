import assert from "node:assert/strict";
import test from "node:test";
import { addonRepository } from "../../../data/repository/addonRepository.js";
import { catalogRepository } from "../../../data/repository/catalogRepository.js";
import {
  buildAddonTabLabel,
  fetchAddonSourceItems
} from "./folderDetailScreenHelpers-02-build-fallback-streaming-sources.js";

const source = (genre) => ({
  provider: "addon",
  addonId: "addon",
  catalogId: "popular",
  type: "movie",
  genre
});
const addons = [
  {
    id: "addon",
    baseUrl: "https://addon.example",
    catalogs: [{ id: "popular", apiType: "movie", name: "Popular" }]
  }
];

test("a source without a genre is not labelled or requested as None, as on Android", async (t) => {
  const requests = [];
  t.mock.method(addonRepository, "getInstalledAddons", async () => addons);
  t.mock.method(catalogRepository, "getCatalog", async (request) => {
    requests.push(request);
    return { status: "success", data: { items: [] } };
  });

  for (const genre of ["None", "none", " ", "", null, undefined]) {
    assert.equal(buildAddonTabLabel(source(genre), addons), "Popular", String(genre));
    await fetchAddonSourceItems(source(genre));
    assert.deepEqual(requests.at(-1).extraArgs, {}, String(genre));
    assert.equal(requests.at(-1).catalogName, "Popular", String(genre));
  }

  assert.equal(buildAddonTabLabel(source("Action"), addons), "Popular · Action");
  await fetchAddonSourceItems(source("Action"));
  assert.deepEqual(requests.at(-1).extraArgs, { genre: "Action" });
});
