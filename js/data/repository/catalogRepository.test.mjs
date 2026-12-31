import assert from "node:assert/strict";
import { test } from "node:test";

if (!globalThis.localStorage) {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key)
  };
}

const [{ catalogRepository }, { CatalogApi }] = await Promise.all([
  import("./catalogRepository.js"),
  import("../remote/api/catalogApi.js")
]);

function descriptor(catalogId) {
  return {
    addonBaseUrl: "https://example.test/addon",
    addonId: "example",
    addonName: "Example",
    catalogId,
    catalogName: "Example Catalog",
    type: "movie",
    skip: 0,
    skipStep: 100,
    supportsSkip: false
  };
}

function stubCatalogResponse(metas) {
  const original = CatalogApi.getCatalog;
  const calls = [];
  CatalogApi.getCatalog = async (url) => {
    calls.push(url);
    return { metas };
  };
  return {
    calls,
    restore() {
      CatalogApi.getCatalog = original;
    }
  };
}

test("a transient empty catalog response is retried on the next request", async (t) => {
  catalogRepository.clearCache();
  const stub = stubCatalogResponse([]);
  t.after(() => stub.restore());

  const query = descriptor("empty");
  const first = await catalogRepository.getCatalog(query);
  const second = await catalogRepository.getCatalog(query);

  assert.equal(first.status, "success");
  assert.equal(second.status, "success");
  assert.equal(stub.calls.length, 2);
});

test("filters containing separators do not share a cached page", async (t) => {
  catalogRepository.clearCache();
  const stub = stubCatalogResponse([{ id: "tt1", name: "One", type: "movie" }]);
  t.after(() => stub.restore());

  const query = descriptor("filters");
  const requestWith = (extraArgs) => catalogRepository.getCatalog({ ...query, extraArgs });
  await requestWith({ genre: "Action", year: "2024" });
  await requestWith({ year: "2024", genre: "Action" });
  assert.equal(stub.calls.length, 1, "the filter order does not matter");

  await requestWith({ genre: "Action&year=2024" });
  assert.deepEqual(stub.calls, [
    "https://example.test/addon/catalog/movie/filters/genre=Action&year=2024.json",
    "https://example.test/addon/catalog/movie/filters/genre=Action%26year%3D2024.json"
  ]);
});

test("the response cache keeps only the most recently used pages", async (t) => {
  catalogRepository.clearCache();
  const stub = stubCatalogResponse([
    { id: "tt1", name: "One", type: "movie", poster: "https://example.test/1.jpg" }
  ]);
  t.after(() => stub.restore());

  // Fill the cache, then keep touching the very first page so it stays hot.
  const first = descriptor("page-0");
  await catalogRepository.getCatalog(first);
  for (let index = 1; index < 96; index += 1) {
    await catalogRepository.getCatalog(descriptor(`page-${index}`));
  }
  assert.equal(catalogRepository.catalogCache.size, 96);
  await catalogRepository.getCatalog(first);
  assert.equal(stub.calls.length, 96, "the hot page is still served from the cache");

  // One more distinct page evicts the least recently used one (page-1), not page-0.
  await catalogRepository.getCatalog(descriptor("page-96"));
  assert.equal(catalogRepository.catalogCache.size, 96);
  await catalogRepository.getCatalog(first);
  assert.equal(stub.calls.length, 97, "page-0 was kept");
  await catalogRepository.getCatalog(descriptor("page-1"));
  assert.equal(stub.calls.length, 98, "page-1 was evicted and fetched again");
});

test("a catalog page with items is still served from the response cache", async (t) => {
  catalogRepository.clearCache();
  const stub = stubCatalogResponse([
    { id: "tt1", name: "One", type: "movie", poster: "https://example.test/1.jpg" }
  ]);
  t.after(() => stub.restore());

  const query = descriptor("filled");
  const first = await catalogRepository.getCatalog(query);
  const second = await catalogRepository.getCatalog(query);

  assert.equal(first.status, "success");
  assert.equal(second.data.items.length, 1);
  assert.equal(stub.calls.length, 1);
});

test("a cached catalog page expires after the freshness window (#1905)", async (t) => {
  catalogRepository.clearCache();
  const stub = stubCatalogResponse([
    { id: "tt1", name: "One", type: "movie", poster: "https://example.test/1.jpg" }
  ]);
  const realNow = Date.now;
  t.after(() => {
    Date.now = realNow;
    stub.restore();
  });

  const query = descriptor("expiring");
  await catalogRepository.getCatalog(query);
  await catalogRepository.getCatalog(query);
  assert.equal(stub.calls.length, 1);

  // Home re-requests page one after 15 minutes; the cached page must not answer it.
  Date.now = () => realNow() + 15 * 60 * 1000;
  const refreshed = await catalogRepository.getCatalog(query);
  assert.equal(refreshed.status, "success");
  assert.equal(stub.calls.length, 2);
});

test("a forced refresh bypasses the response cache (#1905)", async (t) => {
  catalogRepository.clearCache();
  const stub = stubCatalogResponse([
    { id: "tt1", name: "One", type: "movie", poster: "https://example.test/1.jpg" }
  ]);
  t.after(() => stub.restore());

  const query = descriptor("forced");
  await catalogRepository.getCatalog(query);
  await catalogRepository.getCatalog({ ...query, forceRefresh: true });

  assert.equal(stub.calls.length, 2);
});

test("identical concurrent requests share one network call (#1905)", async (t) => {
  catalogRepository.clearCache();
  const original = CatalogApi.getCatalog;
  let calls = 0;
  CatalogApi.getCatalog = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { metas: [{ id: "tt1", name: "One", type: "movie" }] };
  };
  t.after(() => {
    CatalogApi.getCatalog = original;
  });

  const query = descriptor("concurrent");
  const [first, second] = await Promise.all([
    catalogRepository.getCatalog(query),
    catalogRepository.getCatalog(query)
  ]);

  assert.equal(calls, 1);
  assert.equal(first, second);
  assert.equal(catalogRepository.inFlightCatalogs.size, 0);
});

test("addon metas never hand the TV a TMDB logo original (#1362)", async () => {
  const { metaRepository } = await import("./metaRepository.js");
  const { normalizeTmdbLogoUrl } = await import("../../core/tmdb/tmdbImageUrl.js");
  const original = "https://image.tmdb.org/t/p/original/dGMb0iSnNp7UMAHkKX63Kh6AJvy.png";
  const clamped = "https://image.tmdb.org/t/p/w500/dGMb0iSnNp7UMAHkKX63Kh6AJvy.png";

  assert.equal(normalizeTmdbLogoUrl(original), clamped);
  assert.equal(normalizeTmdbLogoUrl(clamped), clamped);
  assert.equal(
    normalizeTmdbLogoUrl("https://artworks.thetvdb.com/banners/v4/movie/1/logo.png"),
    "https://artworks.thetvdb.com/banners/v4/movie/1/logo.png"
  );
  assert.equal(normalizeTmdbLogoUrl(null), "");
  assert.equal(catalogRepository.mapMeta({ logo: original }).logo, clamped);
  assert.equal(metaRepository.mapMeta({ logo: original }).logo, clamped);
  assert.equal(catalogRepository.mapMeta({}).logo, null);
  assert.equal(metaRepository.mapMeta({}), null);
});

test("a catalog keeps its landscape artwork apart from the hero background (#1999)", () => {
  const meta = catalogRepository.mapMeta({ background: "hero.jpg", landscapePoster: "wide.jpg" });
  assert.equal(meta.background, "hero.jpg");
  assert.equal(meta.landscapePoster, "wide.jpg");
  assert.equal(catalogRepository.mapMeta({}).landscapePoster, null);
});

test("catalog items keep their posterShape for landscape cards", () => {
  assert.equal(catalogRepository.mapMeta({ posterShape: "landscape" }).posterShape, "landscape");
  assert.equal(catalogRepository.mapMeta({ posterShape: "SQUARE" }).posterShape, "square");
  assert.equal(catalogRepository.mapMeta({ posterShape: "nope" }).posterShape, "poster");
  assert.equal(catalogRepository.mapMeta({}).posterShape, "poster");
});

test("catalog meta keeps imdbId for MDBList hero ratings (#5075)", () => {
  assert.equal(
    catalogRepository.mapMeta({ id: "kitsu:1", imdb_id: "tt1234567" }).imdbId,
    "tt1234567"
  );
  assert.equal(catalogRepository.mapMeta({ imdbId: "tt7654321" }).imdbId, "tt7654321");
  assert.equal(catalogRepository.mapMeta({}).imdbId, null);
});

test("catalog meta keeps the addon's IMDb rating for Home (#2478)", () => {
  assert.equal(catalogRepository.mapMeta({ id: "tt1", imdbRating: "7.4" }).imdbRating, 7.4);
  assert.equal(catalogRepository.mapMeta({ id: "tt1", imdbRating: 8 }).imdbRating, 8);
  assert.equal(catalogRepository.mapMeta({ id: "tt1", imdbRating: "" }).imdbRating, null);
  assert.equal(catalogRepository.mapMeta({ id: "tt1", imdbRating: "N/A" }).imdbRating, null);
  assert.equal(catalogRepository.mapMeta({ id: "tt1" }).imdbRating, null);
});

test("a catalog row hands Home the rating that came with the list (#2478)", async (t) => {
  catalogRepository.clearCache();
  const stub = stubCatalogResponse([
    { id: "tt1", name: "One", type: "movie", imdbRating: "7.4" },
    { id: "tt2", name: "Two", type: "movie" }
  ]);
  t.after(() => stub.restore());

  const result = await catalogRepository.getCatalog(descriptor("rated"));
  const { normalizeCatalogItem } =
    await import("../../ui/screens/home/homeScreenHelpers-08-partition-continue-watching-rows.js");
  const [rated, unrated] = result.data.items.map((item) => normalizeCatalogItem(item));

  assert.equal(rated.imdbRating, "7.4");
  assert.equal(unrated.imdbRating, null);
});

test("catalog meta keeps the addon's age rating for Home, chosen as for Details", async () => {
  const { metaRepository } = await import("./metaRepository.js");
  for (const [meta, expected] of [
    [{ app_extras: { certificationLocal: "FSK 12", certification: "PG-13" } }, "FSK 12"],
    [{ appExtras: { certification: "PG-13" }, ageRating: "12" }, "PG-13"],
    [{ app_extras: { certification: " " }, age_rating: "16" }, "16"],
    [{ app_extras: null, ageRating: "" }, null],
    [{}, null]
  ]) {
    assert.equal(catalogRepository.mapMeta({ id: "tt1", ...meta }).ageRating, expected);
    assert.equal(metaRepository.mapMeta({ id: "tt1", ...meta }).ageRating, expected);
  }
});

test("catalog meta keeps the addon raw poster for fallback (#2212)", () => {
  const withRaw = catalogRepository.mapMeta({
    id: "tt1",
    name: "One",
    poster: "https://poster.example/generated/tt1.jpg",
    _rawPosterUrl: "https://image.tmdb.org/t/p/original/raw.jpg",
    background: "https://image.tmdb.org/t/p/original/bg.jpg"
  });
  assert.equal(withRaw.poster, "https://poster.example/generated/tt1.jpg");
  assert.equal(withRaw.rawPosterUrl, "https://image.tmdb.org/t/p/original/raw.jpg");
  assert.equal(catalogRepository.mapMeta({ id: "tt2", name: "Two" }).rawPosterUrl, null);
});
