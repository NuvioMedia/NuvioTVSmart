import { MediaServerRepository, parseServerItem } from "../mediaserver/mediaServerRepository.js";
import { safeApiCall } from "../../core/network/safeApiCall.js";
import { addonRepository } from "./addonRepository.js";
import { MetaApi } from "../remote/api/metaApi.js";
import { normalizeTmdbLogoUrl } from "../../core/tmdb/tmdbImageUrl.js";
import { BoundedCache } from "../../core/util/boundedCache.js";

const INSTALLED_ADDONS_WAIT_MS = 750;
// Android keeps 32 entries per meta cache; each title is stored under its
// requested and inferred types, so 200 keys hold a comparable working set.
const MAX_META_CACHE_ENTRIES = 200;

function normalizeDisplayText(value) {
  return String(value ?? "")
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"');
}

function firstNonBlank(...values) {
  for (const value of values) {
    const normalized = String(value ?? "").trim();
    if (normalized) {
      return normalized;
    }
  }
  return null;
}

// Android's MetaMapper reads castMembers from app_extras.cast, which is where
// add-ons such as AIOMetadata put the people list.
function mapAppExtrasCast(people) {
  return (Array.isArray(people) ? people : [])
    .map((person) => {
      const name = String(person?.name ?? "").trim();
      if (!name) {
        return null;
      }
      return {
        name,
        character: String(person?.character ?? "").trim(),
        photo: String(person?.photo ?? "").trim(),
        tmdbId: person?.tmdbId ?? null
      };
    })
    .filter(Boolean);
}

class MetaRepository {
  constructor() {
    this.metaCache = new BoundedCache(MAX_META_CACHE_ENTRIES);
    this.inFlightMeta = new Map();
    this.inFlightMetaAll = new Map();
  }

  async getMeta(addonBaseUrl, type, id, options = {}) {
    const useCache = options?.bypassCache !== true;
    if (String(addonBaseUrl || "").startsWith("nuvio-server://")) {
      if (!parseServerItem(id)) return { status: "error", message: "servers_failure_not_found" };
      try {
        const data = await MediaServerRepository.meta(id);
        return data
          ? { status: "success", data }
          : { status: "error", message: "servers_failure_not_found" };
      } catch (_) {
        return { status: "error", message: "servers_failure_unreachable" };
      }
    }
    const requestedType = String(type || "").trim();
    const normalizedId = String(id || "").trim();
    const inferredType = this.inferCanonicalType(requestedType, normalizedId);
    const addonKey = addonRepository.canonicalizeUrl(addonBaseUrl);
    const probeTypes = [requestedType, inferredType].filter(
      (candidate, index, values) =>
        candidate &&
        values.findIndex((value) => value.toLowerCase() === candidate.toLowerCase()) === index
    );
    for (const probeType of probeTypes) {
      const probeKey = `${addonKey}:${probeType}:${normalizedId}`;
      if (useCache && this.metaCache.has(probeKey)) {
        return { status: "success", data: this.metaCache.get(probeKey) };
      }
    }

    const effectiveType = await this.resolveDirectMetaType(
      addonBaseUrl,
      requestedType,
      inferredType,
      normalizedId
    );
    const cacheKey = `${addonKey}:${effectiveType}:${normalizedId}`;
    if (useCache && this.metaCache.has(cacheKey)) {
      return { status: "success", data: this.metaCache.get(cacheKey) };
    }
    const inFlightKey = useCache ? cacheKey : `${cacheKey}:fresh`;
    if (this.inFlightMeta.has(inFlightKey)) {
      return this.inFlightMeta.get(inFlightKey);
    }

    const request = (async () => {
      const url = this.buildMetaUrl(addonBaseUrl, effectiveType, normalizedId);
      const result = await safeApiCall(() => MetaApi.getMeta(url));
      if (result.status !== "success") {
        return result;
      }

      const meta = this.mapMeta(result.data?.meta || null);
      if (!meta) {
        return { status: "error", message: "Meta not found", code: 404 };
      }

      if (useCache) {
        [effectiveType, requestedType, inferredType].forEach((cacheType) => {
          if (cacheType) {
            this.metaCache.set(`${addonKey}:${cacheType}:${normalizedId}`, meta);
          }
        });
      }
      return { status: "success", data: meta };
    })();

    this.inFlightMeta.set(inFlightKey, request);
    try {
      return await request;
    } finally {
      this.inFlightMeta.delete(inFlightKey);
    }
  }

  async getMetaFromAllAddons(type, id, sourceAddonBaseUrl = null, options = {}) {
    const bypassCache = options?.bypassCache === true;
    if (parseServerItem(id)) {
      try {
        const data = await MediaServerRepository.meta(id);
        return data
          ? { status: "success", data }
          : { status: "error", message: "servers_failure_not_found" };
      } catch (_) {
        return { status: "error", message: "servers_failure_unreachable" };
      }
    }
    const requestedType = String(type || "").trim();
    const inferredType = this.inferCanonicalType(requestedType, id);
    const cacheKey = `all:${inferredType.toLowerCase()}:${String(id || "").trim()}`;
    if (!bypassCache && this.metaCache.has(cacheKey)) {
      return { status: "success", data: this.metaCache.get(cacheKey) };
    }

    const normalizedSourceUrl = sourceAddonBaseUrl
      ? addonRepository.canonicalizeUrl(sourceAddonBaseUrl)
      : "";
    // A lookup that may stop at the source addon neither waits for nor answers a full one;
    // getMeta still shares the request to the same addon.
    const inFlightKey = `${cacheKey}${bypassCache ? ":fresh" : ""}${normalizedSourceUrl ? `:${normalizedSourceUrl}` : ""}`;
    if (this.inFlightMetaAll.has(inFlightKey)) {
      return this.inFlightMetaAll.get(inFlightKey);
    }

    const request = (async () => {
      const addons = await addonRepository.getInstalledAddons({ includeMediaServers: true });
      const candidates = [];
      const seenCandidates = new Set();
      const addCandidate = (addon, candidateType) => {
        const cleanType = String(candidateType || "").trim();
        if (!addon || !cleanType) {
          return;
        }
        const key = `${addon.baseUrl}::${cleanType}`;
        if (seenCandidates.has(key)) {
          return;
        }
        seenCandidates.add(key);
        candidates.push({ addon, type: cleanType });
      };

      // Prefer addons whose explicit idPrefixes identify them as the owner.
      // This also safely recovers `tv` when a secondary catalog forwarded a
      // broader row type such as `channel`.
      addons.forEach((addon) => {
        const hasMatchingPrefix = (addon?.resources || []).some((resource) => {
          if (String(resource?.name || "").toLowerCase() !== "meta") {
            return false;
          }
          return (
            addonRepository.getResourceIdPrefixes(addon, resource).length > 0 &&
            addonRepository.resourceSupportsId(addon, resource, id, {
              caseInsensitive: true
            })
          );
        });
        if (!hasMatchingPrefix) {
          return;
        }
        const ownerType = addonRepository.resolveResourceRequestType(
          addon,
          "meta",
          requestedType,
          id,
          { caseInsensitive: true }
        );
        if (ownerType) {
          addCandidate(addon, ownerType);
        }
      });

      addons.forEach((addon) => {
        const candidateType = addonRepository.resolveResourceRequestType(
          addon,
          "meta",
          requestedType,
          id,
          { caseInsensitive: true }
        );
        if (candidateType) {
          addCandidate(addon, candidateType);
        }
      });
      if (inferredType.toLowerCase() !== requestedType.toLowerCase()) {
        addons.forEach((addon) => {
          const candidateType = addonRepository.resolveResourceRequestType(
            addon,
            "meta",
            inferredType,
            id,
            { caseInsensitive: true }
          );
          if (candidateType) {
            addCandidate(addon, candidateType);
          }
        });
      }

      // Android: a series meta without numbered episodes keeps its details but takes the
      // episodes from the next addon that has them.
      const isSeries = inferredType.toLowerCase() === "series";
      let metaWithoutEpisodes = null;
      let hadFailure = false;
      const attemptedAddonNames = new Set();
      const failures = [];
      const addonsWithoutEpisodes = new Set();
      for (const { addon, type: candidateType } of candidates) {
        const addonKey = addonRepository.canonicalizeUrl(addon.baseUrl);
        if (addonsWithoutEpisodes.has(addonKey)) {
          continue;
        }
        // Android treats the catalog/source addon as sufficient for a
        // recommendation candidate: it uses the candidate preview metadata
        // instead of issuing a second detail request to that same addon.
        if (normalizedSourceUrl && !metaWithoutEpisodes && addonKey === normalizedSourceUrl) {
          return {
            status: "source-sufficient",
            message: "Source addon metadata is sufficient"
          };
        }
        const addonName = addon.displayName || addon.name || addonKey;
        attemptedAddonNames.add(addonName);
        const result = await this.getMeta(addon.baseUrl, candidateType, id, options);
        if (result.status === "success") {
          if (options?.requireName && !String(result.data?.name || "").trim()) {
            continue;
          }
          if (isSeries && !hasNumberedEpisodes(result.data)) {
            metaWithoutEpisodes = metaWithoutEpisodes || result.data;
            addonsWithoutEpisodes.add(addonKey);
            continue;
          }
          const data = metaWithoutEpisodes
            ? withEpisodesFrom(metaWithoutEpisodes, result.data)
            : result.data;
          if (!bypassCache) {
            this.metaCache.set(cacheKey, data);
          }
          return { ...result, data };
        }
        if (Number(result.code) !== 404) {
          hadFailure = true;
          failures.push({ addonName, detail: result.message });
        }
      }
      if (
        metaWithoutEpisodes &&
        (!options?.requireName || String(metaWithoutEpisodes.name || "").trim())
      ) {
        if (!bypassCache) {
          this.metaCache.set(cacheKey, metaWithoutEpisodes);
        }
        return { status: "success", data: metaWithoutEpisodes };
      }

      return {
        status: "error",
        message: "Meta not found in installed addons",
        code: hadFailure ? 500 : 404,
        attemptedAddonNames: [...attemptedAddonNames],
        failures
      };
    })();

    this.inFlightMetaAll.set(inFlightKey, request);
    try {
      return await request;
    } finally {
      this.inFlightMetaAll.delete(inFlightKey);
    }
  }

  // Android MetaRepository.getEpisodeSchedule: a light /meta request that only
  // reads the episodes and never poisons the detail cache.
  async getEpisodeSchedule(type, id) {
    if (parseServerItem(id)) {
      return { status: "missing" };
    }
    const result = await this.getMetaFromAllAddons(type, id, null, {
      bypassCache: true,
      requireName: true
    });
    if (result?.status === "success" && result.data) {
      const meta = result.data;
      const episodes = (Array.isArray(meta.videos) ? meta.videos : [])
        .map((video) => {
          const videoId = String(video?.id || video?.videoId || "").trim();
          const season = Number(video?.season);
          const episode = Number(video?.episode ?? video?.number);
          const released = String(video?.released || "").trim();
          if (!videoId || !(season > 0) || !(episode > 0) || !released) {
            return null;
          }
          return {
            videoId,
            season,
            episode,
            title: String(video?.name || video?.title || "").trim() || null,
            released,
            thumbnail: String(video?.thumbnail || "").trim() || null
          };
        })
        .filter(Boolean);
      return {
        status: "found",
        schedule: {
          name: String(meta.name || "").trim() || null,
          poster: meta.poster || null,
          background: meta.background || null,
          logo: meta.logo || null,
          episodes
        }
      };
    }
    if (Number(result?.code) === 404) {
      return { status: "missing" };
    }
    return { status: "failed" };
  }

  getCachedMeta(type, id) {
    const requestedType = String(type || "").trim();
    const normalizedId = String(id || "").trim();
    if (!normalizedId) {
      return null;
    }
    const inferredType = this.inferCanonicalType(requestedType, normalizedId);
    const allKey = `all:${inferredType.toLowerCase()}:${normalizedId}`;
    if (this.metaCache.has(allKey)) {
      return this.metaCache.get(allKey);
    }

    const candidateTypes = [requestedType, inferredType]
      .filter(Boolean)
      .filter(
        (candidate, index, values) =>
          values.findIndex((value) => value.toLowerCase() === candidate.toLowerCase()) === index
      );
    for (const candidateType of candidateTypes) {
      const suffix = `:${candidateType}:${normalizedId}`;
      for (const [cacheKey, meta] of this.metaCache.entries()) {
        if (cacheKey.endsWith(suffix)) {
          this.metaCache.get(cacheKey);
          return meta;
        }
      }
    }
    return null;
  }

  buildMetaUrl(baseUrl, type, id) {
    const cleanBaseUrl = addonRepository.canonicalizeUrl(baseUrl);
    const queryStart = cleanBaseUrl.indexOf("?");
    const basePath =
      queryStart >= 0 ? cleanBaseUrl.slice(0, queryStart).replace(/\/+$/, "") : cleanBaseUrl;
    const baseQuery = queryStart >= 0 ? cleanBaseUrl.slice(queryStart) : "";
    return `${basePath}/meta/${this.encode(type)}/${this.encode(id)}.json${baseQuery}`;
  }

  async resolveDirectMetaType(addonBaseUrl, requestedType, inferredType, id) {
    const candidates = [requestedType, inferredType].filter(
      (candidate, index, values) =>
        candidate &&
        values.findIndex((value) => value.toLowerCase() === candidate.toLowerCase()) === index
    );
    if (!candidates.length) {
      return requestedType;
    }
    try {
      const addons = await addonRepository.getInstalledAddons({
        includeMediaServers: true,
        timeoutMs: INSTALLED_ADDONS_WAIT_MS
      });
      const target = addonRepository.canonicalizeUrl(addonBaseUrl);
      const addon = addons.find(
        (entry) => addonRepository.canonicalizeUrl(entry?.baseUrl) === target
      );
      if (!addon) {
        return requestedType;
      }
      for (const candidate of candidates) {
        const supported = addonRepository.resolveResourceRequestType(addon, "meta", candidate, id, {
          caseInsensitive: true
        });
        if (supported) {
          return supported;
        }
      }
    } catch (_) {
      // A manifest lookup must not prevent the direct requested-type fallback.
    }
    return requestedType;
  }

  inferCanonicalType(type, id) {
    const normalizedType = String(type || "").trim();
    const lowerType = normalizedType.toLowerCase();
    // `tv` is Nuvio's internal synonym for episodic content. Metadata addons
    // advertise that resource as `series`; live TV remains `channel`.
    if (lowerType === "tv") {
      return "series";
    }
    const known = new Set(["movie", "series", "channel", "anime"]);
    if (known.has(lowerType)) {
      return normalizedType;
    }
    const normalizedId = String(id || "").toLowerCase();
    if (normalizedId.includes(":movie:")) return "movie";
    if (normalizedId.includes(":series:")) return "series";
    if (normalizedId.includes(":tv:")) return "series";
    if (normalizedId.includes(":anime:")) return "anime";
    return normalizedType;
  }

  encode(value) {
    return encodeURIComponent(String(value || "")).replace(/\+/g, "%20");
  }

  mapMeta(meta) {
    if (
      !meta ||
      typeof meta !== "object" ||
      Array.isArray(meta) ||
      Object.keys(meta).length === 0
    ) {
      return null;
    }

    const appExtras =
      meta.app_extras && typeof meta.app_extras === "object" && !Array.isArray(meta.app_extras)
        ? meta.app_extras
        : meta.appExtras && typeof meta.appExtras === "object" && !Array.isArray(meta.appExtras)
          ? meta.appExtras
          : {};
    const appExtrasCast = mapAppExtrasCast(appExtras.cast);

    return {
      ...meta,
      id: meta.id || "",
      type: meta.type || "",
      name: normalizeDisplayText(meta.name || "Untitled"),
      poster: meta.poster || null,
      background: meta.background || null,
      logo: normalizeTmdbLogoUrl(meta.logo) || null,
      description: normalizeDisplayText(meta.description || ""),
      genres: Array.isArray(meta.genres)
        ? meta.genres.map((genre) => normalizeDisplayText(genre))
        : [],
      videos: Array.isArray(meta.videos) ? meta.videos : [],
      releaseInfo: normalizeDisplayText(meta.releaseInfo || ""),
      castMembers:
        Array.isArray(meta.castMembers) && meta.castMembers.length
          ? meta.castMembers
          : appExtrasCast,
      ageRating: firstNonBlank(
        appExtras.certificationLocal,
        appExtras.certification_local,
        appExtras.certification,
        meta.ageRating,
        meta.age_rating
      )
    };
  }

  clearCache() {
    this.metaCache.clear();
    this.inFlightMeta.clear();
    this.inFlightMetaAll.clear();
  }
}

function hasNumberedEpisodes(meta = {}) {
  return (Array.isArray(meta?.videos) ? meta.videos : []).some(
    (video) => video?.season != null || video?.episode != null
  );
}

function firstFilled(value, fallback) {
  return typeof value === "string" ? (value.trim() ? value : fallback) : (value ?? fallback);
}

// The first addon's details win; the episodes, and what it lacks, come from the addon that has them.
function withEpisodesFrom(meta = {}, source = {}) {
  return {
    ...meta,
    name: firstFilled(meta.name, source.name),
    poster: firstFilled(meta.poster, source.poster),
    background: firstFilled(meta.background, source.background),
    logo: firstFilled(meta.logo, source.logo),
    description: firstFilled(meta.description, source.description),
    imdbId: firstFilled(meta.imdbId, source.imdbId),
    videos: source.videos
  };
}

export const metaRepository = new MetaRepository();
