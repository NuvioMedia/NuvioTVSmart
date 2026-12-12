import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// buildHeroIdentity runs several times per D-pad press on Home. It must only
// read the identity fields, not copy the whole catalog item: on webOS 3.x
// (Chromium 38) the object spread runs through core-js and cost about 40 ms
// per press on an LG webOS 3.9 TV.
async function loadHelpers() {
  const normalizeSource = await readFile(
    new URL("./homeScreenHelpers-08-partition-continue-watching-rows.js", import.meta.url),
    "utf8"
  );
  const identitySource = await readFile(
    new URL("./homeScreenHelpers-10-get-cached-continue-watching-enrichment.js", import.meta.url),
    "utf8"
  );
  const start = identitySource.indexOf("export function buildHeroIdentity");
  const end = identitySource.indexOf("\nexport function", start + 1);
  const context = vm.createContext({
    firstNonEmpty: (...values) =>
      values.find((value) => typeof value === "string" && value.trim()) || "",
    prettyId: (value) => String(value || ""),
    parseRuntimeMinutes: Number,
    resolveImdbRating: () => null,
    isCollectionFolderItem: () => false,
    normalizeCollectionFolderItem: () => null
  });
  vm.runInContext(
    normalizeSource
      .slice(normalizeSource.indexOf("export function normalizeCatalogItem"))
      .replace(/^export /gm, ""),
    context
  );
  vm.runInContext(identitySource.slice(start, end).replace(/^export /gm, ""), context);
  return context;
}

function identityFromNormalized(normalized) {
  if (!normalized) return "";
  return [
    normalized.id ||
      normalized.videoId ||
      normalized.contentId ||
      normalized.title ||
      normalized.name ||
      "",
    normalized.type || normalized.apiType || "",
    normalized.season ?? "",
    normalized.episode ?? ""
  ].join("|");
}

test("hero identity matches the identity of the normalized catalog item", async () => {
  const { buildHeroIdentity, normalizeCatalogItem } = await loadHelpers();
  const items = [
    null,
    { id: " tt0111161 ", type: "movie", name: "A" },
    { id: "", videoId: "v1", apiType: "series", season: 2, episode: 0 },
    { contentId: "c1", title: "Title only" },
    { name: "Name only", type: "" },
    { id: "tmdb:42", type: "series", season: 0, episode: null },
    { title: "", name: "", id: null }
  ];
  for (const item of items) {
    assert.equal(
      buildHeroIdentity(item),
      identityFromNormalized(normalizeCatalogItem(item, "movie")),
      JSON.stringify(item)
    );
  }
});

test("hero identity reads only the identity fields of the item", async () => {
  const { buildHeroIdentity } = await loadHelpers();
  const reads = [];
  const item = { id: "tt1", type: "movie" };
  for (const key of ["description", "poster", "background", "genres", "logo"]) {
    Object.defineProperty(item, key, {
      enumerable: true,
      get() {
        reads.push(key);
        return "";
      }
    });
  }
  assert.equal(buildHeroIdentity(item), "tt1|movie||");
  assert.deepEqual(reads, []);
});
