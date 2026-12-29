import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { javaStringHash } from "../../../core/util/javaStringHash.js";
import { selectHeroItems } from "./homeHeroSelection.js";
import { selectHeroOnlyCatalogDescriptors } from "../../../core/addons/homeCatalogs.js";

const descriptor = (catalogId, addonBaseUrl = "https://a") => ({
  addonBaseUrl,
  addonId: "a",
  type: "movie",
  catalogId
});

test("only selected catalogs missing from the Home rows are requested for the hero", () => {
  const [shown, hidden, other] = ["shown", "hidden", "other"].map((id) => descriptor(id));
  const all = [shown, hidden, other, descriptor("hidden", "https://b")];
  assert.deepEqual(
    selectHeroOnlyCatalogDescriptors(all, [shown], ["a_movie_shown", "a_movie_hidden"]),
    [hidden]
  );
  assert.deepEqual(selectHeroOnlyCatalogDescriptors(all, [shown], []), []);
});

const source = (
  await readFile(
    new URL("./homeScreenMethods-27-enrich-continue-watching.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");
let tmdbSettings = { enabled: false };
const tmdbRequests = [];
const factory = source.match(/function (createHomeScreenMethods\w+)/)[1];
const methods = new Function("internals", "selectHeroItems", `${source}\nreturn ${factory}();`)(
  {
    normalizeHomeRowItem: (_row, item) => item,
    normalizeCatalogItem: (item) => item,
    isCollectionFolderItem: () => false,
    parseRuntimeMinutes: (value) => parseInt(value, 10) || 0,
    withTimeout: (promise) => promise,
    Router: { getCurrent: () => "home" },
    TMDB_API_KEY: "key",
    TmdbSettingsStore: { get: () => tmdbSettings },
    TmdbService: { ensureTmdbId: async (id) => id },
    TmdbMetadataService: {
      fetchEnrichment: async ({ tmdbId }) => {
        tmdbRequests.push(tmdbId);
        return { localizedTitle: `${tmdbId} localized`, runtime: "90 min", ageRating: "14+" };
      }
    }
  },
  selectHeroItems
);
const row = (key, count = 6, background = "art") => ({
  homeCatalogKey: key,
  addonId: "addon",
  type: "movie",
  catalogId: key,
  result: {
    status: "success",
    data: {
      items: Array.from({ length: count }, (_, index) => ({ id: `${key}${index}`, background }))
    }
  }
});
const candidates = (rows, heroOnlyRows = [], heroCatalogKeys = [], layoutMode = "classic") =>
  methods.collectHeroCandidates
    .call({ ...methods, layoutMode, heroOnlyRows, layoutPrefs: { heroCatalogKeys } }, rows)
    .map((item) => item.id);
const perRow = (ids) =>
  ids.reduce((counts, id) => ({ ...counts, [id[0]]: (counts[id[0]] || 0) + 1 }), {});

test("seven slots are split between the catalogs, the first ones take the rest", () => {
  assert.deepEqual(perRow(candidates([row("a", 20)])), { a: 7 });
  assert.deepEqual(perRow(candidates([row("a"), row("b"), row("c")])), { a: 3, b: 2, c: 2 });
  const many = Array.from("abcdefghij", (key) => row(key));
  assert.deepEqual(Object.keys(perRow(candidates(many))), Array.from("abcdefg"));
});

test("titles follow the order of Java's hashCode, as on Android", () => {
  assert.equal(javaStringHash("hello"), 99162322);
  assert.equal(javaStringHash("polygenelubricants"), -2147483648);
  // One character apart, the hashes only differ by the last digit.
  assert.deepEqual(candidates([row("a", 3)]), ["a0", "a1", "a2"]);
  const reversed = row("a", 3);
  reversed.result.data.items.reverse();
  assert.deepEqual(candidates([reversed]), ["a0", "a1", "a2"]);
});

test("a title already offered by an earlier catalog is not repeated", () => {
  const repeated = row("a", 2);
  repeated.homeCatalogKey = "b";
  assert.deepEqual(candidates([row("a", 2), repeated]), ["a0", "a1"]);
});

test("titles without artwork are used only when the selected catalogs have nothing else", () => {
  const plain = row("p", 3, null);
  assert.deepEqual(candidates([plain]), []);
  assert.deepEqual(candidates([plain], [], ["p"]), ["p0", "p1", "p2"]);
  assert.deepEqual(candidates([plain, row("a", 1)], [], ["p", "a"]), ["a0"]);
});

test("a hidden catalog feeds the hero after the visible ones", () => {
  const ids = candidates([row("v", 2), row("x")], [row("h", 2)], ["h", "v"]);
  assert.deepEqual(ids, ["v0", "v1", "h0", "h1"]);
  assert.deepEqual(candidates([row("v", 2)], [row("h", 2)]), ["v0", "v1"]);
});

test("collections feed the hero only when selected", () => {
  const collection = { ...row("c", 2), rowKind: "collection" };
  assert.deepEqual(candidates([collection, row("a", 1)]), ["a0"]);
  assert.deepEqual(candidates([collection, row("a", 1)], [], ["c"]), ["c0", "c1"]);
});

test("no other title stands in while the selected hero catalog loads", () => {
  const loading = { ...row("s"), result: { status: "loading" } };
  assert.deepEqual(candidates([row("v"), loading], [], ["s"]), []);
  assert.equal(methods.pickHeroItem.call({ layoutMode: "classic" }, [row("v")]), null);
});

test("the Modern hero starts from the first card", () => {
  const first = row("z", 3);
  first.result.data.items.reverse();
  assert.deepEqual(candidates([first, row("a")], [], ["a"], "modern"), ["z2"]);
});

const heroScreen = (rows) => ({
  ...methods,
  layoutMode: "classic",
  layoutPrefs: {},
  rows,
  heroIndex: 0,
  applyHeroToDom() {}
});
const ids = (screen) => screen.heroCandidates.map((item) => item.id);
const withItems = (source, items) => ({
  ...source,
  result: { ...source.result, data: { items } }
});

test("a refreshed catalog keeps the current titles first only while TMDB is active", () => {
  const catalog = row("a", 10);
  const { items } = catalog.result.data;
  const refreshed = () => {
    const screen = heroScreen([withItems(catalog, items.slice(3))]);
    screen.refreshHeroCandidates();
    screen.rows = [catalog];
    screen.refreshHeroCandidates();
    return ids(screen);
  };
  tmdbSettings = { enabled: true, useBasicInfo: true };
  assert.deepEqual(refreshed(), ["a3", "a4", "a5", "a6", "a7", "a8", "a9"]);
  tmdbSettings = { enabled: false };
  assert.deepEqual(refreshed(), ["a0", "a1", "a2", "a3", "a4", "a5", "a6"]);
});

test("the hero keeps the slide position when its titles change", () => {
  const screen = heroScreen([row("a")]);
  screen.refreshHeroCandidates();
  screen.heroIndex = 4;
  screen.rows = [row("a"), row("b", 1)];
  screen.refreshHeroCandidates();
  assert.equal(screen.heroItem.id, ids(screen)[4]);
  screen.rows = [row("b", 2)];
  screen.refreshHeroCandidates();
  assert.equal(screen.heroIndex, 1);
  assert.equal(screen.heroItem.id, ids(screen)[1]);
});

test("TMDB enriches the shown title and prepares the next one, once each", async () => {
  tmdbSettings = { enabled: true, useBasicInfo: true, useDetails: true };
  tmdbRequests.length = 0;
  const screen = heroScreen([row("a", 3)]);
  screen.refreshHeroCandidates();
  await screen.enrichShownHero();
  assert.equal(screen.heroItem.name, "a0 localized");
  assert.equal(screen.heroItem.runtimeMinutes, 90);
  assert.equal(screen.heroItem.ageRating, "14+");
  await screen.enrichHeroTitle(screen.heroCandidates[1]);
  assert.equal(screen.getEnrichedHero(screen.heroCandidates[1]).name, "a1 localized");
  screen.refreshHeroCandidates();
  await screen.enrichShownHero();
  assert.deepEqual(tmdbRequests, ["a0", "a1"]);
  // Turning TMDB off brings the add-on data back.
  tmdbSettings = { enabled: false };
  await screen.enrichShownHero();
  assert.equal(screen.heroItem.name, undefined);
});
