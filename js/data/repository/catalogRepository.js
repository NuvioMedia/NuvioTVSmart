import { MediaServerRepository, isMediaServerBase } from "../mediaserver/mediaServerRepository.js";
import { safeApiCall } from "../../core/network/safeApiCall.js";
import { selectCatalogEntries } from "../../core/util/catalogEntryMapper.js";
import { CatalogApi } from "../remote/api/catalogApi.js";
import { normalizeTmdbLogoUrl } from "../../core/tmdb/tmdbImageUrl.js";
import { addonRepository } from "./addonRepository.js";

// Each cached page holds up to a hundred mapped metas. Browsing Discover and
// paginating rows used to grow the map for the life of the app; keep the most
// recently used pages only (issue #1250).
const MAX_CACHED_CATALOG_PAGES = 96;

// Android has no catalog-response cache: every Home refresh re-requests page
// one. On Smart TV the page cache exists to keep navigation cheap, so it is
// bounded by the same freshness window Home uses; a page older than that is a
// miss and Home's stale refresh bypasses the cache outright (issue #1905).
const CATALOG_PAGE_CACHE_TTL_MS = 15 * 60 * 1000;

class CatalogRepository {
  constructor() {
    this.catalogCache = new Map();
    this.inFlightCatalogs = new Map();
    this.cacheGeneration = 0;
  }

  readCachedCatalog(cacheKey) {
    const cached = this.catalogCache.get(cacheKey);
    if (cached === undefined) {
      return undefined;
    }
    if (cached.expiresAt <= Date.now()) {
      this.catalogCache.delete(cacheKey);
      return undefined;
    }
    // Re-insert so Map iteration order doubles as least-recently-used order.
    this.catalogCache.delete(cacheKey);
    this.catalogCache.set(cacheKey, cached);
    return cached.row;
  }

  writeCachedCatalog(cacheKey, row) {
    this.catalogCache.delete(cacheKey);
    this.catalogCache.set(cacheKey, { row, expiresAt: Date.now() + CATALOG_PAGE_CACHE_TTL_MS });
    while (this.catalogCache.size > MAX_CACHED_CATALOG_PAGES) {
      const oldestKey = this.catalogCache.keys().next().value;
      this.catalogCache.delete(oldestKey);
    }
  }

  async getCatalog({
    addonBaseUrl,
    addonId,
    addonName,
    catalogId,
    catalogName,
    type,
    skip = 0,
    skipStep = 100,
    extraArgs = {},
    supportsSkip = false,
    signal = null,
    forceRefresh = false
  }) {
    if (isMediaServerBase(addonBaseUrl))
      return MediaServerRepository.catalog({
        addonBaseUrl,
        catalogId,
        type,
        skip,
        extraArgs,
        signal
      });
    const normalizedSkipStep = this.normalizeSkipStep(skipStep);
    const cacheKey = this.buildCacheKey({
      addonBaseUrl,
      addonId,
      type,
      catalogId,
      skip,
      skipStep: normalizedSkipStep,
      extraArgs,
      supportsSkip
    });

    // Share an in-flight request between identical concurrent calls, like
    // metaRepository does. A caller that passes a signal keeps its own request
    // so aborting it cannot affect anyone else.
    const inFlightKey = signal ? null : cacheKey;
    if (inFlightKey) {
      const inFlight = this.inFlightCatalogs.get(inFlightKey);
      if (inFlight) {
        return inFlight;
      }
    }

    if (!forceRefresh) {
      const cached = this.readCachedCatalog(cacheKey);
      if (cached) {
        return {
          status: "success",
          data: cached
        };
      }
    }

    const url = this.buildCatalogUrl({
      baseUrl: addonBaseUrl,
      type,
      catalogId,
      skip,
      extraArgs
    });

    const cacheGeneration = this.cacheGeneration;
    const request = safeApiCall(() =>
      CatalogApi.getCatalog(url, signal ? { signal } : {}).then((dto) => {
        const { metas, rawItemCount } = selectCatalogEntries(dto?.metas);
        const items = metas.map((meta) => ({
          ...this.mapMeta(meta),
          addonBaseUrl,
          addonId,
          addonName,
          catalogType: type
        }));

        const hasMore = Boolean(supportsSkip && rawItemCount > 0);
        const row = {
          addonId,
          addonName,
          addonBaseUrl,
          catalogId,
          catalogName,
          apiType: type,
          items,
          isLoading: false,
          hasMore,
          currentPage: Math.floor(skip / normalizedSkipStep),
          supportsSkip,
          skipStep: normalizedSkipStep,
          nextSkip: hasMore ? skip + rawItemCount : skip
        };

        // An empty page is usually a transient addon or upstream failure. Keep
        // it out of the response cache so the next Home request retries it,
        // matching Android, which has no catalog-response cache.
        if (cacheGeneration === this.cacheGeneration && items.length) {
          this.writeCachedCatalog(cacheKey, row);
        }
        return row;
      })
    );
    if (inFlightKey) {
      this.inFlightCatalogs.set(inFlightKey, request);
      void request.then(() => {
        if (this.inFlightCatalogs.get(inFlightKey) === request) {
          this.inFlightCatalogs.delete(inFlightKey);
        }
      });
    }
    return request;
  }

  clearCache() {
    this.cacheGeneration += 1;
    this.catalogCache.clear();
    this.inFlightCatalogs.clear();
  }

  buildCatalogUrl({ baseUrl, type, catalogId, skip = 0, extraArgs = {} }) {
    const cleanBaseUrl = addonRepository.canonicalizeUrl(baseUrl);
    const queryStart = cleanBaseUrl.indexOf("?");
    const basePath =
      queryStart >= 0 ? cleanBaseUrl.slice(0, queryStart).replace(/\/+$/, "") : cleanBaseUrl;
    const baseQuery = queryStart >= 0 ? cleanBaseUrl.slice(queryStart) : "";
    const args = { ...extraArgs };

    if (Object.keys(args).length === 0) {
      return skip > 0
        ? `${basePath}/catalog/${type}/${catalogId}/skip=${skip}.json${baseQuery}`
        : `${basePath}/catalog/${type}/${catalogId}.json${baseQuery}`;
    }

    if (skip > 0 && !Object.prototype.hasOwnProperty.call(args, "skip")) {
      args.skip = String(skip);
    }

    const query = Object.entries(args)
      .map(([key, value]) => `${this.encodeArg(key)}=${this.encodeArg(String(value))}`)
      .join("&");

    return `${basePath}/catalog/${type}/${catalogId}/${query}.json${baseQuery}`;
  }

  buildCacheKey({
    addonBaseUrl = "",
    addonId,
    type,
    catalogId,
    skip = 0,
    skipStep = 100,
    extraArgs = {},
    supportsSkip = false
  }) {
    // Kept as pairs: a value may itself contain "&" or "=" (issue #2671).
    const normalizedArgs = Object.entries(extraArgs).sort(([left], [right]) =>
      left.localeCompare(right)
    );

    return JSON.stringify([
      addonRepository.canonicalizeUrl(addonBaseUrl),
      addonId,
      type,
      catalogId,
      skip,
      skipStep,
      supportsSkip,
      normalizedArgs
    ]);
  }

  normalizeSkipStep(value = 100) {
    const numericValue = Number(value);
    return Number.isFinite(numericValue) && numericValue > 0 ? Math.trunc(numericValue) : 100;
  }

  encodeArg(value) {
    return encodeURIComponent(value).replace(/\+/g, "%20");
  }

  mapMeta(meta = {}) {
    const posterShape = String(meta.posterShape || "")
      .trim()
      .toLowerCase();
    return {
      id: meta.id || "",
      name: meta.name || "Untitled",
      type: meta.type || "",
      poster: meta.poster || null,
      posterShape: posterShape === "landscape" || posterShape === "square" ? posterShape : "poster",
      rawPosterUrl: meta._rawPosterUrl || meta.rawPosterUrl || null,
      background: meta.background || null,
      landscapePoster: meta.landscapePoster || null,
      logo: normalizeTmdbLogoUrl(meta.logo) || null,
      description: meta.description || "",
      releaseInfo: meta.releaseInfo || "",
      released: meta.released || null,
      runtime: meta.runtime ?? null,
      status: String(meta.status || "").trim() || null,
      country: meta.country || null,
      genres: Array.isArray(meta.genres) ? meta.genres : [],
      imdbId: meta.imdbId || meta.imdb_id || null,
      imdbRating: mapImdbRating(meta.imdbRating),
      ageRating: mapAgeRating(meta)
    };
  }
}

// Android's CatalogMapper keeps imdbRating as toFloatOrNull(); blank or
// non-numeric values must not become 0 or NaN for the card and hero rating.
function mapImdbRating(value) {
  if (value == null || String(value).trim() === "") {
    return null;
  }
  const rating = Number(value);
  return Number.isFinite(rating) ? rating : null;
}

// Same fields and order as metaRepository, so Home and Details name the same rating.
function mapAgeRating(meta) {
  const appExtras = meta.app_extras || meta.appExtras || {};
  const ratings = [
    appExtras.certificationLocal,
    appExtras.certification_local,
    appExtras.certification,
    meta.ageRating,
    meta.age_rating
  ];
  return ratings.map((value) => String(value ?? "").trim()).find(Boolean) || null;
}

export const catalogRepository = new CatalogRepository();
