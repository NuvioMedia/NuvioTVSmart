import { watchProgressRepository } from "../../../data/repository/watchProgressRepository.js";

import { WatchProgressSource } from "../../../data/local/traktSettingsStore.js";

import { LocalStore } from "../../../core/storage/localStore.js";

import { CW_ENRICHMENT_CACHE_KEY } from "./homeConstants.js";

import { firstNonEmpty, prettyId } from "./homeUtils.js";

import { isSeriesTypeForContinueWatching } from "./homeScreenHelpers-06-resolve-trailer-source.js";
import { resolveNextUpReleaseState } from "./homeScreenHelpers-07-map-absolute-watched-episode-keys.js";
import {
  continueWatchingDurationMs,
  buildProgressStatus,
  buildProgressFraction
} from "./homeScreenHelpers-08-partition-continue-watching-rows.js";
import { resolveImdbRating } from "./homeScreenHelpers-01-modern-sidebar-pill-auto-collapse-ms.js";
import { formatEpisodeCode } from "./homeScreenHelpers-05-normalize-collection-folder-item.js";

export const NORMALIZED_CW_SYMBOL = Symbol("nuvio.normalizedContinueWatchingItem");

export function normalizeContinueWatchingItem(item) {
  if (!item) {
    return null;
  }
  if (item[NORMALIZED_CW_SYMBOL] === true) {
    return item;
  }
  const title = firstNonEmpty(item.title, item.name, prettyId(item.contentId));
  const type = String(item.contentType || item.type || "movie").trim() || "movie";
  const isSeries = isSeriesTypeForContinueWatching(type);
  const releaseState = item?.isNextUp ? resolveNextUpReleaseState(item) : null;
  const resolvedItem = releaseState ? { ...item, ...releaseState } : item;
  const normalized = {
    ...resolvedItem,
    heroSource: "continueWatching",
    id: String(item.contentId || item.id || "").trim(),
    contentId: String(item.contentId || item.id || "").trim(),
    videoId: item.videoId || null,
    season: item.season != null && item.season !== "" && Number.isFinite(Number(item.season)) ? Number(item.season) : null,
    episode: item.episode != null && item.episode !== "" && Number.isFinite(Number(item.episode)) ? Number(item.episode) : null,
    positionMs: Number(item.positionMs || 0) || 0,
    durationMs: continueWatchingDurationMs(item),
    type,
    apiType: type,
    name: title,
    title,
    landscapePoster: firstNonEmpty(item.landscapePoster, item.thumbnail, item.backdrop, item.background, item.poster),
    thumbnail: firstNonEmpty(item.thumbnail, item.episodeThumbnail, item.poster, item.backdrop, item.background),
    backdrop: firstNonEmpty(item.backdrop, item.background, item.thumbnail, item.poster, item.episodeThumbnail),
    episodeThumbnail: firstNonEmpty(item.episodeThumbnail, item.thumbnail, item.backdrop, item.background, item.poster),
    poster: isSeries
      ? firstNonEmpty(item.poster, item.episodeThumbnail, item.thumbnail, item.backdrop, item.background)
      : firstNonEmpty(item.poster, item.backdrop, item.background, item.thumbnail, item.episodeThumbnail),
    background: isSeries
      ? firstNonEmpty(item.background, item.backdrop, item.poster, item.episodeThumbnail, item.thumbnail)
      : firstNonEmpty(item.background, item.backdrop, item.poster, item.thumbnail, item.episodeThumbnail),
    logo: firstNonEmpty(item.logo),
    description: firstNonEmpty(item.description),
    episodeDescription: firstNonEmpty(item.episodeDescription, item.episode_description),
    releaseInfo: firstNonEmpty(item.releaseInfo),
    genres: Array.isArray(item.genres) ? item.genres.filter(Boolean) : [],
    runtimeMinutes: Number(item.runtimeMinutes ?? item.runtime ?? 0) || 0,
    imdbRating: resolveImdbRating(item),
    ageRating: firstNonEmpty(item.ageRating, item.age_rating),
    status: firstNonEmpty(item.status),
    language: firstNonEmpty(item.language),
    originalLanguage: firstNonEmpty(item.originalLanguage, item.original_language),
    country: firstNonEmpty(item.country),
    progressStatus: buildProgressStatus(resolvedItem),
    progressFraction: buildProgressFraction(resolvedItem),
    episodeCode: isSeries ? formatEpisodeCode(item.season, item.episode) : "",
    episodeTitle: isSeries ? firstNonEmpty(item.episodeTitle, item.subtitle) : ""
  };
  Object.defineProperty(normalized, NORMALIZED_CW_SYMBOL, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false
  });
  return normalized;
}

export function isCloudContinueWatchingItem(item = {}) {
  return (
    String(item?.contentType || item?.type || "")
      .trim()
      .toLowerCase() === "cloud"
  );
}

export function isRawContinueWatchingTitle(item) {
  const contentId = String(item?.contentId || item?.id || "").trim();
  const title = firstNonEmpty(item?.title, item?.name);
  return Boolean(title) && Boolean(contentId) && title === prettyId(contentId);
}

export function hasContinueWatchingArtwork(item) {
  return Boolean(
    firstNonEmpty(item?.poster, item?.background, item?.backdrop, item?.backdropUrl, item?.thumbnail, item?.episodeThumbnail, item?.logo)
  );
}

function isPresentableNormalizedContinueWatchingItem(normalized, { requireArtwork = false } = {}) {
  if (!normalized) {
    return false;
  }
  const hasMeaningfulTitle = Boolean(firstNonEmpty(normalized.title, normalized.name)) && !isRawContinueWatchingTitle(normalized);
  const hasArtwork = hasContinueWatchingArtwork(normalized);
  return requireArtwork ? hasMeaningfulTitle && hasArtwork : hasMeaningfulTitle || hasArtwork;
}

export function isPresentableContinueWatchingItem(item, options = {}) {
  return isPresentableNormalizedContinueWatchingItem(normalizeContinueWatchingItem(item), options);
}

export function buildVisibleContinueWatchingItems(items = [], options = {}) {
  const visible = [];
  for (const item of items || []) {
    const normalized = normalizeContinueWatchingItem(item);
    if (normalized && isPresentableNormalizedContinueWatchingItem(normalized, options)) {
      visible.push(normalized);
    }
  }
  return visible;
}

export function buildCompleteContinueWatchingDisplay(items = []) {
  const display = [];
  for (const item of items || []) {
    const normalized = normalizeContinueWatchingItem(item);
    if (normalized?.contentId) {
      display.push(normalized);
    }
  }
  return display;
}

export function selectContinueWatchingDisplayItems(items = []) {
  const strict = [];
  const loose = [];
  const fallback = [];
  for (const item of items || []) {
    const normalized = normalizeContinueWatchingItem(item);
    if (!normalized) {
      continue;
    }
    if (normalized.contentId) {
      fallback.push(normalized);
    }
    const hasMeaningfulTitle = Boolean(firstNonEmpty(normalized.title, normalized.name)) && !isRawContinueWatchingTitle(normalized);
    const hasArtwork = hasContinueWatchingArtwork(normalized);
    if (hasMeaningfulTitle && hasArtwork) {
      strict.push(normalized);
      loose.push(normalized);
    } else if (hasMeaningfulTitle || hasArtwork) {
      loose.push(normalized);
    }
  }
  if (strict.length === fallback.length) {
    return strict;
  }
  return loose.length >= fallback.length ? loose : fallback;
}

function hasNormalizedContinueWatchingHeroMetadata(normalized) {
  if (!normalized) {
    return false;
  }
  const hasDescription = Boolean(firstNonEmpty(normalized.description, normalized.episodeDescription));
  const hasDetails = Boolean(
    resolveImdbRating(normalized) ||
    normalized.genres?.length ||
    firstNonEmpty(normalized.releaseInfo, normalized.ageRating, normalized.status, normalized.language, normalized.country) ||
    Number(normalized.runtimeMinutes || 0) > 0
  );
  return hasDescription && hasDetails;
}

export function hasContinueWatchingHeroMetadata(item = {}) {
  return hasNormalizedContinueWatchingHeroMetadata(normalizeContinueWatchingItem(item));
}

export function needsContinueWatchingMetadataRefresh(items = []) {
  return (items || []).some((item) => {
    const normalized = normalizeContinueWatchingItem(item);
    return (
      normalized?.contentId &&
      (isRawContinueWatchingTitle(normalized) ||
        !hasContinueWatchingArtwork(normalized) ||
        (!normalized.continueWatchingMetaResolved && !hasNormalizedContinueWatchingHeroMetadata(normalized)))
    );
  });
}

export function buildNextUpSeedFromWatchedItem(item = {}) {
  const contentId = String(item?.contentId || "").trim();
  const contentType = String(item?.contentType || "series")
    .trim()
    .toLowerCase();
  const season = Number(item?.season || 0);
  const episode = Number(item?.episode || 0);
  if (!contentId || !isSeriesTypeForContinueWatching(contentType) || season <= 0 || episode <= 0) {
    return null;
  }
  const watchedAt = Number(item?.watchedAt || 0) || Date.now();
  return {
    contentId,
    contentType,
    videoId: item?.videoId || contentId,
    season,
    episode,
    title: firstNonEmpty(item?.title, prettyId(contentId)),
    episodeTitle: firstNonEmpty(item?.episodeTitle),
    positionMs: 100,
    durationMs: 100,
    progressPercent: 100,
    updatedAt: watchedAt,
    source: "watched_items",
    isSimklAbsoluteEpisode: item?.isSimklAbsoluteEpisode === true
  };
}

export function getContinueWatchingNextUpSeedOptions() {
  const source = watchProgressRepository.getContinueWatchingSource?.() || WatchProgressSource.NUVIO_SYNC;
  const useLocalWatchedItemSeeds = source === WatchProgressSource.NUVIO_SYNC;
  return {
    applyDaysCap: source === WatchProgressSource.TRAKT,
    includeProgressSeeds: !useLocalWatchedItemSeeds,
    includeWatchedItemSeeds: useLocalWatchedItemSeeds
  };
}

export function continueWatchingEnrichmentCacheKey(item = {}) {
  const type =
    String(item.contentType || item.type || "movie")
      .trim()
      .toLowerCase() || "movie";
  const contentId = String(item.contentId || item.id || "").trim();
  const hasSeason = item.season != null && item.season !== "" && Number.isFinite(Number(item.season));
  const hasEpisode = item.episode != null && item.episode !== "" && Number.isFinite(Number(item.episode));
  const season = hasSeason ? String(Number(item.season)) : "";
  const episode = hasEpisode ? String(Number(item.episode)) : "";
  return contentId ? `${type}:${contentId}:${season}:${episode}` : "";
}

export function readContinueWatchingEnrichmentCache() {
  const cache = LocalStore.get(CW_ENRICHMENT_CACHE_KEY, {});
  return cache && typeof cache === "object" ? cache : {};
}
