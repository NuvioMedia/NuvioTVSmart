import assert from "node:assert/strict";
import test from "node:test";

const rows = new Map();
globalThis.localStorage = {
  getItem: (key) => (rows.has(key) ? rows.get(key) : null),
  setItem: (key, value) => rows.set(key, String(value)),
  removeItem: (key) => rows.delete(key)
};
globalThis.__NUVIO_ENV__ = { TMDB_API_KEY: "test" };

const { TmdbSettingsStore } = await import("../../data/local/tmdbSettingsStore.js");
const { TmdbMetadataService } = await import("./tmdbMetadataService.js");
const { resolveTrailerCandidates } =
  await import("./tmdbMetadataServiceHelpers-03-fetch-tmdb-images.js");
const { resetTmdbNegativeCacheForTests } = await import("../network/tmdbNegativeCache.js");

// Like Android's TmdbMetadataService, a trailer lookup is optional: when TMDB
// answers 200 with an empty localized list the extra en-US request may still
// fail at the transport level, and that must not discard the enrichment.

const MAIN = {
  title: "Teszt film",
  original_title: "Test Film",
  overview: "Leiras",
  backdrop_path: "/bd.jpg",
  poster_path: "/p.jpg",
  genres: [],
  credits: { cast: [], crew: [] },
  release_dates: { results: [] },
  external_ids: { imdb_id: "tt0000001" },
  images: { logos: [{ file_path: "/logo.png", iso_639_1: "hu", vote_average: 5 }] },
  videos: { results: [] }
};

function installFetch({ videos }) {
  globalThis.fetch = async (url) => {
    const request = String(url);
    if (request.includes("/movie/550/videos?")) {
      return videos();
    }
    if (request.includes("/movie/550?")) {
      return { ok: true, status: 200, json: async () => MAIN };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

test.beforeEach(() => {
  resetTmdbNegativeCacheForTests();
  TmdbSettingsStore.set({ enabled: true, language: "hu-HU" });
});

test("a failed en-US trailer fallback keeps the rest of the enrichment", async () => {
  installFetch({
    videos: async () => {
      throw new TypeError("Failed to fetch");
    }
  });

  const enrichment = await TmdbMetadataService.fetchEnrichment({
    tmdbId: 550,
    contentType: "movie",
    language: "hu-HU",
    includeCredits: false
  });

  assert.ok(enrichment, "the enrichment must not be dropped");
  assert.equal(enrichment.logo, "https://image.tmdb.org/t/p/w500/logo.png");
  assert.equal(enrichment.backdrop, "https://image.tmdb.org/t/p/w1280/bd.jpg");
  assert.equal(enrichment.description, "Leiras");
  assert.deepEqual(enrichment.trailers, []);
  assert.deepEqual(enrichment.trailerYtIds, []);
});

test("a failed localized trailer lookup resolves to no candidates instead of throwing", async () => {
  installFetch({
    videos: async () => {
      throw new TypeError("Failed to fetch");
    }
  });

  const candidates = await resolveTrailerCandidates({
    type: "movie",
    tmdbId: "550",
    apiKey: "test",
    language: "hu-HU"
  });

  assert.deepEqual(candidates, []);
});
