import { TmdbService } from "../../../core/tmdb/tmdbService.js";

import { TmdbMetadataService } from "../../../core/tmdb/tmdbMetadataService.js";

import { TmdbSettingsStore } from "../../../data/local/tmdbSettingsStore.js";

import { watchProgressCompletedThreshold } from "../../../domain/model/watchProgress.js";

import { getTvRuntimePerformanceProfile } from "../../../platform/tvRuntimePerformance.js";

import { TMDB_API_KEY } from "../../../config.js";

import { CW_META_TIMEOUT_MS, CW_META_TIMEOUT_TV_MS } from "./homeConstants.js";

import { findAbsoluteEpisodeAnchorIndex } from "./nextUpEpisodeAnchor.js";

import { firstNonEmpty } from "./homeUtils.js";

import { buildYoutubeEmbedUrl, homeTrailerCaptionOptions } from "./homeScreenHelpers-05-normalize-collection-folder-item.js";
import { parseRuntimeMinutes } from "./homeScreenHelpers-04-animate-hero-logo-swap.js";
import { collectTrailerEntries } from "../../../core/media/trailerMetadata.js";

export function resolveTrailerSource(meta = {}) {
  const entries = collectTrailerEntries(meta);
  const first = entries[0];
  if (!first) {
    return null;
  }
  if (!first.ytId) {
    return {
      kind: "video",
      url: first.url,
      ytId: "",
      name: first.name || "",
      thumbnail: first.thumbnail || null,
      candidates: []
    };
  }
  const embedUrl = buildYoutubeEmbedUrl(first.ytId, homeTrailerCaptionOptions());
  if (!embedUrl) {
    return null;
  }
  // Keep the ranked rest so a video that refuses embedding can fall through
  // to the next candidate instead of leaving the preview empty (Android tries 3).
  return {
    kind: "youtube",
    ytId: first.ytId,
    embedUrl,
    name: first.name || "",
    thumbnail: first.thumbnail || null,
    candidates: entries
      .slice(1)
      .map((entry) => entry.ytId)
      .filter(Boolean)
  };
}

export function applyTrailerAudioPreferences(source, prefs = {}) {
  if (!source) {
    return null;
  }
  const muted = Boolean(prefs.focusedPosterBackdropTrailerMuted);
  if (source.kind === "youtube") {
    const embedUrl = buildYoutubeEmbedUrl(source.ytId, { muted, ...homeTrailerCaptionOptions() });
    if (!embedUrl) {
      return null;
    }
    return {
      ...source,
      embedUrl,
      muted
    };
  }
  if (source.kind === "video") {
    return {
      ...source,
      muted
    };
  }
  return source;
}

export function withTimeout(promise, ms, fallbackValue) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallbackValue), ms);
    })
  ]).finally(() => {
    if (timer) {
      clearTimeout(timer);
    }
  });
}

export async function fetchModernHeroTmdbEnrichment(hero = {}, itemType = "movie") {
  const settings = TmdbSettingsStore.get();
  if (!settings.enabled || !settings.modernHomeEnabled || !TMDB_API_KEY || !hero?.id) {
    return null;
  }
  try {
    const tmdbId = await withTimeout(TmdbService.ensureTmdbId(hero.id, itemType), 1800, null);
    if (!tmdbId) {
      return null;
    }
    return await withTimeout(
      TmdbMetadataService.fetchEnrichment({
        tmdbId,
        contentType: itemType,
        language: settings.language,
        includeCredits: false
      }),
      2200,
      null
    );
  } catch (_) {
    return null;
  }
}

export async function resolveTrailerMetaWithTmdbFallback(meta = {}, itemType = "movie") {
  const fallbackSource = resolveTrailerSource(meta);
  const settings = TmdbSettingsStore.get();
  if (!settings.enabled || !settings.useTrailers || !TMDB_API_KEY) {
    return fallbackSource;
  }
  try {
    const tmdbId = await withTimeout(TmdbService.ensureTmdbId(meta?.id, itemType), 1800, null);
    if (!tmdbId) {
      return fallbackSource;
    }
    const trailers = await withTimeout(
      TmdbMetadataService.fetchTrailerCandidates({
        tmdbId,
        contentType: itemType,
        language: settings.language
      }),
      2200,
      []
    );
    const tmdbSource = resolveTrailerSource({ trailers });
    return tmdbSource || fallbackSource;
  } catch (_) {
    return fallbackSource;
  }
}

export function getContinueWatchingMetaTimeout(timeoutMs) {
  const requestedTimeout = Math.max(500, Number(timeoutMs || 0) || CW_META_TIMEOUT_MS);
  if (getTvRuntimePerformanceProfile().isPerformanceConstrained) {
    return Math.max(requestedTimeout, CW_META_TIMEOUT_TV_MS);
  }
  return requestedTimeout;
}

export function progressFractionForContinueWatching(item = {}) {
  const explicitPercent = Number(item.progressPercent);
  if (Number.isFinite(explicitPercent) && explicitPercent > 0) {
    return Math.max(0, Math.min(1, explicitPercent / 100));
  }
  const durationMs = Number(item.durationMs || 0);
  const positionMs = Number(item.positionMs || 0);
  if (!Number.isFinite(durationMs) || durationMs <= 0 || !Number.isFinite(positionMs) || positionMs <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, positionMs / durationMs));
}

export function isSeriesTypeForContinueWatching(type) {
  const normalized = String(type || "").toLowerCase();
  return ["series", "tv", "anime"].includes(normalized);
}

export function isPosterWatchedType(type) {
  const normalized = String(type || "").toLowerCase();
  return normalized === "movie" || isSeriesTypeForContinueWatching(normalized);
}

export function isCompletedForContinueWatching(item = {}) {
  return progressFractionForContinueWatching(item) >= watchProgressCompletedThreshold(item);
}

export function isInProgressForContinueWatching(item = {}) {
  if (isCompletedForContinueWatching(item)) {
    return false;
  }
  // Android/mobile rule: any saved progress counts, with no 2% start threshold.
  return Number(item.positionMs || 0) > 0 || Number(item.progressPercent || 0) > 0;
}

export function shouldTreatAsInProgressForContinueWatching(item = {}) {
  return isInProgressForContinueWatching(item);
}

export function episodeKey(season, episode) {
  return `${Number(season || 0)}:${Number(episode || 0)}`;
}

export function episodeSortKey(season, episode) {
  return Number(season || 0) * 1000 + Number(episode || 0);
}

export function normalizeEpisodeEntry(video = {}) {
  return {
    id: String(video?.id || "").trim(),
    season: Number(video?.season ?? video?.seasonNumber ?? 0),
    episode: Number(video?.episode ?? video?.episodeNumber ?? 0),
    title: String(video?.title || video?.name || "").trim(),
    thumbnail: firstNonEmpty(video?.thumbnail, video?.thumbnailUrl, video?.still, video?.stillUrl, video?.image, video?.poster),
    overview: firstNonEmpty(video?.overview, video?.description),
    imdbRating: video?.imdbRating ?? video?.imdb_rating ?? video?.rating ?? null,
    released: firstNonEmpty(video?.released, video?.releaseInfo),
    runtimeMinutes: parseRuntimeMinutes(video?.runtimeMinutes ?? video?.runtime ?? 0),
    available: typeof video?.available === "boolean" ? video.available : null
  };
}

export function normalizeEpisodeEntries(videos = []) {
  return (Array.isArray(videos) ? videos : [])
    .map((video) => normalizeEpisodeEntry(video))
    .filter((entry) => entry.season > 0 && entry.episode > 0)
    .sort((left, right) => {
      if (left.season !== right.season) {
        return left.season - right.season;
      }
      return left.episode - right.episode;
    });
}

export function mapAbsoluteEpisodeKey(episodes, key) {
  const [season, episode] = String(key || "")
    .split(":")
    .map(Number);
  if (season !== 1 || episode <= 0) {
    return null;
  }
  const index = findAbsoluteEpisodeAnchorIndex(episodes, { season, episode });
  const target = index >= 0 ? episodes[index] : null;
  return target ? episodeKey(target.season, target.episode) : null;
}
