import { I18n } from "../../../i18n/index.js";

import { firstNonEmpty } from "./homeUtils.js";

import { mapAbsoluteEpisodeKey, normalizeEpisodeEntry } from "./homeScreenHelpers-06-resolve-trailer-source.js";
import { CW_RELEASE_ALERT_MAX_AGE_MS, t } from "./homeScreenHelpers-01-modern-sidebar-pill-auto-collapse-ms.js";
import { partitionContinueWatchingRows } from "./homeScreenHelpers-08-partition-continue-watching-rows.js";

export function mapAbsoluteWatchedEpisodeKeys(episodes, watchedEpisodeKeys) {
  const mapped = new Set(watchedEpisodeKeys || []);
  Array.from(mapped).forEach((key) => {
    const mappedKey = mapAbsoluteEpisodeKey(episodes, key);
    if (mappedKey) {
      mapped.add(mappedKey);
    }
  });
  return mapped;
}

export function mapAbsoluteEpisodeProgress(episodes, progressByEpisode) {
  const mapped = new Map(progressByEpisode);
  progressByEpisode.forEach((entry, key) => {
    const mappedKey = mapAbsoluteEpisodeKey(episodes, key);
    if (!mappedKey) {
      return;
    }
    const existing = mapped.get(mappedKey);
    if (!existing || Number(entry?.updatedAt || 0) > Number(existing?.updatedAt || 0)) {
      mapped.set(mappedKey, entry);
    }
  });
  return mapped;
}

export function findEpisodeEntry(videos = [], season = null, episode = null) {
  const targetSeason = Number(season);
  const targetEpisode = Number(episode || 0);
  if (season == null || !Number.isFinite(targetSeason) || targetSeason < 0 || targetEpisode <= 0) {
    return null;
  }
  return (
    (Array.isArray(videos) ? videos : [])
      .filter((video) => video?.season != null || video?.seasonNumber != null)
      .map((video) => normalizeEpisodeEntry(video))
      .find((entry) => entry.season === targetSeason && entry.episode === targetEpisode) || null
  );
}

export function hasEpisodeAiredForContinueWatching(released) {
  const parsedTime = parseEpisodeReleaseDateForContinueWatching(released);
  return parsedTime == null || parsedTime <= Date.now();
}

export function parseEpisodeReleaseDateForContinueWatching(released) {
  const raw = String(released || "").trim();
  if (!raw) {
    return null;
  }
  // Only a strict ISO 8601 date-time parses identically across engines, so keep
  // its exact time. For any other string, use the extracted ISO date portion:
  // Date.parse on non-ISO / space separated / locale date strings is
  // implementation and timezone dependent, and on some TV browsers resolved a
  // day or more off, which made Continue Watching treat episodes as aired
  // before their real release date.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) {
    const exactTime = Date.parse(raw);
    if (Number.isFinite(exactTime)) {
      return exactTime;
    }
  }
  const datePortion = raw.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const parsedTime = datePortion ? Date.parse(datePortion) : NaN;
  return Number.isFinite(parsedTime) ? parsedTime : null;
}

export function resolveNextUpReleaseState(item = {}) {
  const releaseTimestamp = parseEpisodeReleaseDateForContinueWatching(firstNonEmpty(item?.released, item?.releaseInfo));
  const seedUpdatedAt = Number(item?.seedUpdatedAt ?? item?.updatedAt ?? 0) || 0;
  const hasAired = releaseTimestamp == null ? item?.hasAired !== false : releaseTimestamp <= Date.now();
  const isReleaseAlert = Boolean(
    hasAired && releaseTimestamp != null && releaseTimestamp > seedUpdatedAt && Date.now() - releaseTimestamp < CW_RELEASE_ALERT_MAX_AGE_MS
  );
  const seedSeason = Number(item?.seedSeason || 0);
  const nextSeason = Number(item?.season || 0);

  return {
    hasAired,
    releaseTimestamp,
    isReleaseAlert,
    isNewSeasonRelease: Boolean(isReleaseAlert && seedSeason > 0 && nextSeason > 0 && nextSeason !== seedSeason),
    sortTimestamp: isReleaseAlert ? releaseTimestamp : seedUpdatedAt
  };
}

export function refreshContinueWatchingReleaseState(item = {}) {
  if (!item?.isNextUp) {
    return item;
  }
  const releaseTimestamp = parseEpisodeReleaseDateForContinueWatching(firstNonEmpty(item?.released, item?.releaseInfo));
  if (releaseTimestamp == null) {
    return item;
  }
  const releaseState = resolveNextUpReleaseState(item);
  return {
    ...item,
    ...releaseState,
    airDateLabel: releaseState.hasAired ? null : buildNextUpAirDateStatus(item)
  };
}

export function parseEpisodeReleaseCalendarDateForContinueWatching(released) {
  const raw = String(released || "").trim();
  if (!raw) {
    return null;
  }
  const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    return new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]));
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed;
  }
  const embeddedDate = raw.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  return embeddedDate ? new Date(Number(embeddedDate[1]), Number(embeddedDate[2]) - 1, Number(embeddedDate[3])) : null;
}

/**
 * Android isNextUpEpisodeUnaired: a plain date counts for its whole calendar day in the
 * viewer's time zone, a timestamp has to reach its airtime. A missing date is unaired.
 */
export function isNextUpEpisodeUnaired(released, nowMs = Date.now()) {
  const releaseDate = parseEpisodeReleaseCalendarDateForContinueWatching(released);
  if (!releaseDate) {
    return true;
  }
  const daysUntil = continueWatchingCalendarDayNumber(releaseDate) - continueWatchingCalendarDayNumber(new Date(nowMs));
  if (daysUntil !== 0) {
    return daysUntil > 0;
  }
  return /T\d{2}:\d{2}/.test(String(released)) && releaseDate.getTime() > nowMs;
}

export function continueWatchingCalendarDayNumber(date) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / (24 * 60 * 60 * 1000));
}

export function buildNextUpAirDateStatus(item = {}) {
  const releaseValue = firstNonEmpty(item?.released, item?.releaseInfo);
  const releaseDate = parseEpisodeReleaseCalendarDateForContinueWatching(releaseValue);
  if (!releaseDate || Number.isNaN(releaseDate.getTime())) {
    return "";
  }
  const daysUntil = continueWatchingCalendarDayNumber(releaseDate) - continueWatchingCalendarDayNumber(new Date());
  if (daysUntil < 0) {
    return "";
  }
  if (daysUntil === 0) {
    return t("cw_airs_today", {}, "Airs Today");
  }
  if (daysUntil === 1) {
    return t("cw_airs_tomorrow", {}, "Airs Tomorrow");
  }
  if (daysUntil <= 7) {
    return t("cw_airs_in_days", [daysUntil], "Airs in %1$d Days");
  }
  let dateLabel = "";
  try {
    dateLabel = releaseDate.toLocaleDateString(I18n.getLocale(), {
      month: "long",
      day: "numeric",
      year: "numeric"
    });
  } catch (_) {
    dateLabel = String(releaseValue || "").match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] || "";
  }
  return dateLabel ? t("cw_airs_date", [dateLabel], "Airs %1$s") : "";
}

export function continueWatchingSortTimestamp(item = {}) {
  return Number(item?.sortTimestamp || item?.updatedAt || item?.watchedAt || 0);
}

export function nextUpReleaseTimestamp(item = {}) {
  return parseEpisodeReleaseDateForContinueWatching(firstNonEmpty(item?.released, item?.releaseInfo));
}

export function sortContinueWatchingItemsForDisplay(items = [], mode = "default") {
  const normalizedMode = String(mode || "default")
    .trim()
    .toLowerCase();
  if (normalizedMode !== "streaming_style") {
    const sorted = [...items].sort((left, right) => continueWatchingSortTimestamp(right) - continueWatchingSortTimestamp(left));
    if (normalizedMode !== "split_upcoming") {
      return sorted;
    }
    const { main, upcoming } = partitionContinueWatchingRows(sorted, normalizedMode);
    return [...main, ...upcoming];
  }

  const released = [];
  const unreleased = [];
  (items || []).forEach((item) => {
    if (!item?.isNextUp || item?.hasAired !== false) {
      released.push(item);
    } else {
      unreleased.push(item);
    }
  });

  released.sort((left, right) => continueWatchingSortTimestamp(right) - continueWatchingSortTimestamp(left));
  unreleased.sort((left, right) => {
    const leftTime = nextUpReleaseTimestamp(left);
    const rightTime = nextUpReleaseTimestamp(right);
    if (leftTime == null && rightTime == null) {
      return 0;
    }
    if (leftTime == null) {
      return 1;
    }
    if (rightTime == null) {
      return -1;
    }
    return leftTime - rightTime;
  });

  return [...released, ...unreleased];
}
