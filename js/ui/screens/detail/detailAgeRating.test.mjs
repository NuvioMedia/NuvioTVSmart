import assert from "node:assert/strict";
import test from "node:test";

globalThis.__NUVIO_ENV__ = { TMDB_API_KEY: "test" };
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

const { TmdbService, TmdbMetadataService, TmdbSettingsStore } =
  await import("./metaDetailsScreenContext.js");
const { createMetaDetailsScreenMethods06 } =
  await import("./metaDetailsScreenMethods-06-enrich-meta.js");

async function enrichedAgeRating(t, ageRating, { useDetails = true, tmdb = "PG-13" } = {}) {
  t.mock.method(TmdbSettingsStore, "get", () => ({ enabled: true, useDetails }));
  t.mock.method(TmdbService, "ensureTmdbId", async () => "603");
  t.mock.method(TmdbMetadataService, "fetchEnrichment", async () => ({ ageRating: tmdb }));
  const screen = { ...createMetaDetailsScreenMethods06(), episodes: [] };
  return (await screen.enrichMeta({ id: "tt1", type: "movie", name: "One", ageRating })).ageRating;
}

test("Details takes the age rating from TMDB when the addon gives none", async (t) => {
  assert.equal(await enrichedAgeRating(t, null), "PG-13");
  assert.equal(await enrichedAgeRating(t, null, { tmdb: null }), null);
});

test("the addon's age rating and the TMDB details setting are respected", async (t) => {
  assert.equal(await enrichedAgeRating(t, "FSK 12"), "FSK 12");
  assert.equal(await enrichedAgeRating(t, null, { useDetails: false }), null);
});
