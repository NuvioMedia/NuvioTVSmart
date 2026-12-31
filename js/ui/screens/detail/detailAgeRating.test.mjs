import assert from "node:assert/strict";
import test from "node:test";

globalThis.__NUVIO_ENV__ = { TMDB_API_KEY: "test" };
const rows = new Map();
globalThis.localStorage = {
  getItem: (key) => rows.get(key) ?? null,
  setItem: (key, value) => rows.set(key, String(value)),
  removeItem: (key) => rows.delete(key)
};

const { createMetaDetailsScreenMethods06 } =
  await import("./metaDetailsScreenMethods-06-enrich-meta.js");
const { createMetaDetailsScreenMethods07 } =
  await import("./metaDetailsScreenMethods-07-merge-stream-items.js");
const { TmdbMetadataService } = await import("../../../core/tmdb/tmdbMetadataService.js");
const { selectAgeRating } =
  await import("../../../core/tmdb/tmdbMetadataServiceHelpers-03-fetch-tmdb-images.js");
const { TmdbService } = await import("../../../core/tmdb/tmdbService.js");
const { TmdbSettingsStore } = await import("../../../data/local/tmdbSettingsStore.js");

async function enrich(settings, enrichment, meta = {}) {
  TmdbSettingsStore.set({
    enabled: true,
    useEpisodes: false,
    useSeasonPosters: false,
    ...settings
  });
  TmdbService.ensureTmdbId = async () => "1";
  TmdbMetadataService.fetchEnrichment = async () => enrichment;
  return createMetaDetailsScreenMethods06().enrichMeta.call(
    { params: {} },
    { id: "tt1", type: "movie", ...meta }
  );
}

test("the TMDB age rating and status reach the Details page", async () => {
  const meta = await enrich({ useDetails: true }, { ageRating: "PG-13", status: "Released" });
  const html = createMetaDetailsScreenMethods07().renderHeroMetaRows.call({ episodes: [] }, meta);
  assert.match(html, /detail-meta-badge combined/);
  assert.match(html, /<span>PG-13<\/span>/);
  assert.match(html, /<span class="strong">RELEASED<\/span>/);
});

test("addon values stay when TMDB has none or its details are off", async () => {
  const addon = { ageRating: "T", status: "Ended" };
  const empty = await enrich({ useDetails: true }, { ageRating: null, status: null }, addon);
  const off = await enrich({ useDetails: false }, { ageRating: "R", status: "Released" }, addon);
  for (const meta of [empty, off]) {
    assert.equal(meta.ageRating, "T");
    assert.equal(meta.status, "Ended");
  }
});

test("the age rating follows Android's region order", () => {
  const tv = (...ratings) => ({
    content_ratings: { results: ratings.map(([iso_3166_1, rating]) => ({ iso_3166_1, rating })) }
  });
  const all = tv(["AU", "M"], ["GB", "15"], ["US", "TV-MA"], ["IT", "14+"], ["BR", "16"]);
  assert.equal(selectAgeRating(all, "tv", "en"), "TV-MA");
  assert.equal(selectAgeRating(all, "tv", "it"), "14+");
  assert.equal(selectAgeRating(all, "tv", "pt-BR"), "16");
  assert.equal(selectAgeRating(tv(["AU", "M"], ["US", ""], ["GB", "15"]), "tv", "fr"), "15");

  const movie = {
    release_dates: {
      results: [
        { iso_3166_1: "US", release_dates: [{ certification: "" }] },
        { iso_3166_1: "AU", release_dates: [{ certification: "" }, { certification: "M" }] }
      ]
    }
  };
  assert.equal(selectAgeRating(movie, "movie", "en"), "M");
  assert.equal(selectAgeRating({}, "movie", "en"), null);
});
