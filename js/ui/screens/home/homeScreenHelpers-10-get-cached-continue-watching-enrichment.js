import { CloudLibraryPlaybackProgressStore } from "../../../data/local/cloudLibraryPlaybackStore.js";

import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";

import { showHomeRatings } from "../../../core/util/imdbRatingVisibility.js";

import { getTvRuntimePerformanceProfile } from "../../../platform/tvRuntimePerformance.js";

import { LocalStore } from "../../../core/storage/localStore.js";

import { shouldKeepNextUpForAiringSetting } from "./nextUpAiringVisibility.js";

import {
  CW_DISPLAY_SNAPSHOT_KEY,
  CW_DISPLAY_SNAPSHOT_MAX_AGE_MS,
  CW_DISPLAY_SNAPSHOT_MAX_ITEMS,
  CW_DISPLAY_SNAPSHOT_MAX_SCOPES,
  CW_ENRICHMENT_CACHE_KEY,
  CW_ENRICHMENT_CACHE_MAX_AGE_MS
} from "./homeConstants.js";

import { firstNonEmpty } from "./homeUtils.js";

import {
  continueWatchingEnrichmentCacheKey,
  readContinueWatchingEnrichmentCache,
  normalizeContinueWatchingItem,
  isRawContinueWatchingTitle,
  hasContinueWatchingArtwork,
  isCloudContinueWatchingItem
} from "./homeScreenHelpers-09-normalize-continue-watching-item.js";
import { refreshContinueWatchingReleaseState } from "./homeScreenHelpers-07-map-absolute-watched-episode-keys.js";
import { isLiveContinueWatchingItem } from "./liveContinueWatching.js";
import { resolveImdbRating } from "./homeScreenHelpers-01-modern-sidebar-pill-auto-collapse-ms.js";
import { isCollectionFolderItem } from "./homeScreenHelpers-04-animate-hero-logo-swap.js";
import { normalizeCollectionFolderItem } from "./homeScreenHelpers-05-normalize-collection-folder-item.js";
import { getCatalogItemIdentityFields } from "./homeScreenHelpers-08-partition-continue-watching-rows.js";

// Unchanged enrichment is not rewritten within this window, which keeps every
// render pass from bumping cachedAt; older entries are refreshed so the 14-day
// cache age still revalidates their metadata.
const CW_ENRICHMENT_WRITE_DEDUPE_MS = 60 * 60 * 1000;

let cwEnrichmentMemoRaw;
let cwEnrichmentMemoRevision = -1;
let cwEnrichmentMemoCache = null;

function readRawCwEnrichmentText() {
  try {
    const value = globalThis.localStorage?.getItem?.(CW_ENRICHMENT_CACHE_KEY);
    return typeof value === "string" || value === null ? value : undefined;
  } catch (_) {
    return undefined;
  }
}

function getMemoizedContinueWatchingEnrichmentCache() {
  const raw = readRawCwEnrichmentText();
  const revision = LocalStore.revision(CW_ENRICHMENT_CACHE_KEY);
  if (cwEnrichmentMemoCache && raw !== undefined && raw === cwEnrichmentMemoRaw && revision === cwEnrichmentMemoRevision) {
    return cwEnrichmentMemoCache;
  }
  const parsed = readContinueWatchingEnrichmentCache();
  cwEnrichmentMemoCache = parsed && typeof parsed === "object" ? parsed : {};
  cwEnrichmentMemoRaw = raw;
  cwEnrichmentMemoRevision = revision;
  return cwEnrichmentMemoCache;
}

function cwEnrichmentEntryEquals(left, right) {
  if (!left || !right || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  const keys = Object.keys(right);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (key === "cachedAt") {
      continue;
    }
    const a = left[key];
    const b = right[key];
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
        return false;
      }
      for (let j = 0; j < a.length; j += 1) {
        if (a[j] !== b[j]) {
          return false;
        }
      }
    } else if (a !== b) {
      return false;
    }
  }
  return true;
}

function legacyZeroContinueWatchingCacheKey(key) {
  return typeof key === "string" && key.endsWith("::") ? `${key.slice(0, -2)}:0:0` : "";
}

export function getCachedContinueWatchingEnrichment(item = {}) {
  const key = continueWatchingEnrichmentCacheKey(item);
  if (!key) {
    return null;
  }
  const cache = getMemoizedContinueWatchingEnrichmentCache();
  const legacyKey = legacyZeroContinueWatchingCacheKey(key);
  const cached = cache[key] || (legacyKey ? cache[legacyKey] : null);
  if (!cached || typeof cached !== "object") {
    return null;
  }
  if (Date.now() - Number(cached.cachedAt || 0) > CW_ENRICHMENT_CACHE_MAX_AGE_MS) {
    return null;
  }
  return cached;
}

export function applyCachedContinueWatchingEnrichment(item = {}) {
  const cached = getCachedContinueWatchingEnrichment(item);
  if (!cached) {
    return refreshContinueWatchingReleaseState(item);
  }
  return refreshContinueWatchingReleaseState({
    ...item,
    ...cached,
    contentId: item.contentId,
    contentType: item.contentType,
    videoId: firstNonEmpty(item.videoId, cached.videoId),
    // The cache is keyed by episode, so its title is the one last shown for this
    // episode; preferring the remote progress title (Trakt, Simkl) swapped it on
    // every launch (Android 5924f3c95).
    episodeTitle: cached.episodeTitle ?? item.episodeTitle,
    episodeThumbnail: item.episodeThumbnail ?? cached.episodeThumbnail,
    thumbnail: item.thumbnail ?? cached.thumbnail,
    episodeDescription: item.episodeDescription ?? cached.episodeDescription,
    ...(item.episodeImdbRating != null ? { episodeImdbRating: item.episodeImdbRating } : {}),
    imdbRating: item.imdbRating ?? cached.imdbRating,
    genres: item.genres?.length ? item.genres : cached.genres,
    releaseInfo: item.releaseInfo ?? cached.releaseInfo,
    language: item.language ?? cached.language,
    originalLanguage: firstNonEmpty(item.originalLanguage, cached.originalLanguage),
    season: item.season,
    episode: item.episode,
    positionMs: item.positionMs,
    durationMs: item.durationMs,
    progressPercent: item.progressPercent,
    updatedAt: item.updatedAt,
    source: item.source
  });
}

function continueWatchingEnrichmentCacheLimit() {
  return getTvRuntimePerformanceProfile().isPerformanceConstrained ? 50 : 200;
}

function buildContinueWatchingEnrichmentEntry(normalized, now) {
  return {
    cachedAt: now,
    title: normalized.title,
    name: normalized.name,
    landscapePoster: normalized.landscapePoster,
    episodeThumbnail: normalized.episodeThumbnail,
    poster: normalized.poster,
    background: normalized.background,
    backdrop: normalized.backdrop,
    thumbnail: normalized.thumbnail,
    logo: normalized.logo,
    description: normalized.description,
    releaseInfo: normalized.releaseInfo,
    imdbRating: normalized.imdbRating,
    episodeImdbRating: normalized.episodeImdbRating ?? null,
    genres: normalized.genres,
    runtimeMinutes: normalized.runtimeMinutes,
    ageRating: normalized.ageRating,
    status: normalized.status,
    language: normalized.language,
    originalLanguage: normalized.originalLanguage,
    country: normalized.country,
    videoId: normalized.videoId,
    episodeTitle: normalized.episodeTitle,
    episodeDescription: normalized.episodeDescription,
    continueWatchingMetaResolved: true,
    serverSeriesIdentityChecked: normalized.serverSeriesIdentityChecked === true
  };
}

function stageContinueWatchingEnrichment(cache, item, now, enrichmentCacheLimit) {
  const normalized = normalizeContinueWatchingItem(item);
  if (!normalized?.contentId || isRawContinueWatchingTitle(normalized) || !hasContinueWatchingArtwork(normalized)) {
    return false;
  }
  const key = continueWatchingEnrichmentCacheKey(normalized);
  if (!key) {
    return false;
  }
  const cacheSize = Object.keys(cache).length;
  const prev = cache[key];
  const nextEntry = buildContinueWatchingEnrichmentEntry(normalized, now);
  if (
    prev &&
    cacheSize <= enrichmentCacheLimit &&
    now - Number(prev.cachedAt || 0) < CW_ENRICHMENT_WRITE_DEDUPE_MS &&
    cwEnrichmentEntryEquals(prev, nextEntry)
  ) {
    return false;
  }
  const legacyKey = legacyZeroContinueWatchingCacheKey(key);
  if (legacyKey && legacyKey !== key && Object.prototype.hasOwnProperty.call(cache, legacyKey)) {
    delete cache[legacyKey];
  }
  cache[key] = nextEntry;
  return true;
}

function writeContinueWatchingEnrichmentCache(cache, enrichmentCacheLimit) {
  let nextCache = cache;
  if (Object.keys(cache).length > enrichmentCacheLimit) {
    const entries = Object.entries(cache)
      .sort(([, left], [, right]) => Number(right?.cachedAt || 0) - Number(left?.cachedAt || 0))
      .slice(0, enrichmentCacheLimit);
    nextCache = Object.fromEntries(entries);
  }
  LocalStore.set(CW_ENRICHMENT_CACHE_KEY, nextCache);
  cwEnrichmentMemoCache = nextCache;
  cwEnrichmentMemoRaw = readRawCwEnrichmentText();
  cwEnrichmentMemoRevision = LocalStore.revision(CW_ENRICHMENT_CACHE_KEY);
}

export function saveContinueWatchingEnrichment(item = {}) {
  const cache = getMemoizedContinueWatchingEnrichmentCache();
  const enrichmentCacheLimit = continueWatchingEnrichmentCacheLimit();
  if (!stageContinueWatchingEnrichment(cache, item, Date.now(), enrichmentCacheLimit)) {
    return;
  }
  writeContinueWatchingEnrichmentCache(cache, enrichmentCacheLimit);
}

// One enrichment pass stages every item in memory and persists the map once, so
// Smart TV localStorage serialization runs per pass instead of per item.
export function saveContinueWatchingEnrichments(items = []) {
  const cache = getMemoizedContinueWatchingEnrichmentCache();
  const enrichmentCacheLimit = continueWatchingEnrichmentCacheLimit();
  const now = Date.now();
  let changed = false;
  for (const item of items) {
    changed = stageContinueWatchingEnrichment(cache, item, now, enrichmentCacheLimit) || changed;
  }
  if (changed) {
    writeContinueWatchingEnrichmentCache(cache, enrichmentCacheLimit);
  }
}

export function readContinueWatchingDisplaySnapshot(scopeKey) {
  const key = String(scopeKey || "").trim();
  if (!key) {
    return [];
  }
  const store = LocalStore.get(CW_DISPLAY_SNAPSHOT_KEY, {});
  const entry = store && typeof store === "object" ? store[key] : null;
  if (!entry || !Array.isArray(entry.items)) {
    return [];
  }
  if (Date.now() - Number(entry.savedAt || 0) > CW_DISPLAY_SNAPSHOT_MAX_AGE_MS) {
    return [];
  }
  const showUnairedNextUp = LayoutPreferences.get()?.showUnairedNextUp !== false;
  return entry.items
    .map((item) => refreshContinueWatchingReleaseState(item))
    .filter((item) => !isLiveContinueWatchingItem(item))
    .filter((item) => shouldKeepNextUpForAiringSetting(item, showUnairedNextUp))
    .filter((item) => {
      if (!isCloudContinueWatchingItem(item)) {
        return true;
      }
      return Boolean(CloudLibraryPlaybackProgressStore.findForContinueWatching(item.contentId, item.videoId));
    });
}

export function writeContinueWatchingDisplaySnapshot(scopeKey, items = []) {
  const key = String(scopeKey || "").trim();
  const persistableItems = (Array.isArray(items) ? items : []).filter((item) => !isLiveContinueWatchingItem(item));
  if (!key || !persistableItems.length) {
    return;
  }
  const store = LocalStore.get(CW_DISPLAY_SNAPSHOT_KEY, {});
  const next = store && typeof store === "object" ? { ...store } : {};
  next[key] = { savedAt: Date.now(), items: persistableItems.slice(0, CW_DISPLAY_SNAPSHOT_MAX_ITEMS) };
  const entries = Object.entries(next)
    .sort(([, left], [, right]) => Number(right?.savedAt || 0) - Number(left?.savedAt || 0))
    .slice(0, CW_DISPLAY_SNAPSHOT_MAX_SCOPES);
  LocalStore.set(CW_DISPLAY_SNAPSHOT_KEY, Object.fromEntries(entries));
}

export function buildContinueWatchingSignature(items = []) {
  return (items || [])
    .map((item) => {
      const normalized = normalizeContinueWatchingItem(item);
      if (!normalized) {
        return "";
      }
      const position = Math.round(Number(normalized.positionMs || 0) / 1000);
      const duration = Math.round(Number(normalized.durationMs || 0) / 1000);
      return [
        normalized.contentId,
        normalized.videoId || "",
        normalized.season ?? "",
        normalized.episode ?? "",
        normalized.title || normalized.name || "",
        normalized.poster || "",
        normalized.background || normalized.backdrop || normalized.thumbnail || "",
        normalized.logo || "",
        normalized.episodeTitle || "",
        normalized.episodeThumbnail || "",
        normalized.description || normalized.episodeDescription || "",
        resolveImdbRating(normalized) || "",
        normalized.episodeImdbRating ?? "",
        (normalized.genres || []).join(","),
        normalized.releaseInfo || "",
        normalized.runtimeMinutes || "",
        normalized.ageRating || "",
        normalized.status || "",
        normalized.language || "",
        normalized.country || "",
        normalized.continueWatchingMetaResolved ? "resolved" : "",
        position,
        duration,
        normalized.progressStatus || "",
        normalized.progressFraction ?? "",
        normalized.hasAired === false ? "upcoming" : "aired",
        normalized.isReleaseAlert ? "release-alert" : "",
        normalized.airDateLabel || ""
      ].join("|");
    })
    .join("::");
}

export function buildSidebarProfileSignature(profile = null) {
  if (!profile || typeof profile !== "object") {
    return "";
  }
  return [
    profile.id || "",
    profile.name || "",
    profile.avatarColorHex || "",
    profile.avatarId || "",
    profile.avatarUrl || profile.activeProfileAvatarUrl || ""
  ].join("|");
}

export function buildHeroIdentity(item = null) {
  const normalized = isCollectionFolderItem(item)
    ? normalizeCollectionFolderItem(item)
    : getCatalogItemIdentityFields(item || null, "movie");
  if (!normalized) {
    return "";
  }
  return [
    normalized.id || normalized.videoId || normalized.contentId || normalized.title || normalized.name || "",
    normalized.type || normalized.apiType || "",
    normalized.season ?? "",
    normalized.episode ?? ""
  ].join("|");
}

export function hideHomeHeroRatings() {
  return !showHomeRatings(LayoutPreferences.get()?.homeImdbRatingsVisibility);
}
