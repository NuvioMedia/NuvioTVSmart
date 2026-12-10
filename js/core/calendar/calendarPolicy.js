import { localDateKey, parseEpisodeReleaseInstant } from "../util/episodeReleaseDate.js";

// Android CalendarPolicy: one cached series never holds more than 60 episodes,
// and the refresh time follows the episodes it already knows.
export const CALENDAR_MAX_EPISODES = 60;
export const CALENDAR_PAST_WINDOW_MS = 62 * 24 * 60 * 60 * 1000;
export const CALENDAR_STALE_MS = 60 * 24 * 60 * 60 * 1000;
export const CALENDAR_AFTER_AIR_MS = 3 * 60 * 60 * 1000;
export const CALENDAR_MAX_WAIT_MS = 7 * 24 * 60 * 60 * 1000;
export const CALENDAR_AIRING_RECHECK_MS = 2 * 24 * 60 * 60 * 1000;
export const CALENDAR_RECENT_AIR_MS = 14 * 24 * 60 * 60 * 1000;
export const CALENDAR_IDLE_RECHECK_MS = 14 * 24 * 60 * 60 * 1000;
export const CALENDAR_ENDED_RECHECK_MS = 30 * 24 * 60 * 60 * 1000;
export const CALENDAR_MISSING_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;

const FIRST_RETRY_MS = 30 * 60 * 1000;
const MAX_RETRY_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function isIsoDayBefore(value, day) {
  const raw = String(value || "");
  return (
    raw.length >= day.length &&
    raw[4] === "-" &&
    raw[7] === "-" &&
    /^\d{4}-\d{2}-\d{2}/.test(raw) &&
    raw.slice(0, 10) < day
  );
}

export function trimCalendarEpisodes(episodes = [], nowMs = Date.now()) {
  const now = Number(nowMs || 0);
  const cutoff = now - CALENDAR_PAST_WINDOW_MS;
  // Skip obviously old strings before parsing them all.
  const skipBefore = new Date(cutoff - DAY_MS).toISOString().slice(0, 10);
  const seen = new Set();
  const dated = [];
  (Array.isArray(episodes) ? episodes : []).forEach((episode) => {
    if (!episode || isIsoDayBefore(episode.released, skipBefore)) {
      return;
    }
    const releasedAt = parseEpisodeReleaseInstant(episode.released);
    if (releasedAt == null || releasedAt < cutoff) {
      return;
    }
    dated.push({ releasedAt, episode });
  });
  dated.sort((left, right) => left.releasedAt - right.releasedAt);
  const unique = dated.filter(({ episode }) => {
    const key = `${Number(episode.season)}|${Number(episode.episode)}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  let split = unique.findIndex(({ releasedAt }) => releasedAt > now);
  if (split < 0) {
    split = unique.length;
  }
  const upcoming = Math.min(
    unique.length - split,
    Math.max(CALENDAR_MAX_EPISODES / 2, CALENDAR_MAX_EPISODES - split)
  );
  const aired = Math.min(split, CALENDAR_MAX_EPISODES - upcoming);
  return unique.slice(split - aired, split + upcoming).map(({ episode }) => episode);
}

export function nextCalendarRefreshAt(episodes = [], nowMs = Date.now(), hasOlderEpisodes = false) {
  const now = Number(nowMs || 0);
  let upcoming = Number.POSITIVE_INFINITY;
  let latestAired = Number.NEGATIVE_INFINITY;
  (Array.isArray(episodes) ? episodes : []).forEach((episode) => {
    const releasedAt = parseEpisodeReleaseInstant(episode?.released);
    if (releasedAt == null) {
      return;
    }
    if (releasedAt > now) {
      if (releasedAt < upcoming) {
        upcoming = releasedAt;
      }
    } else if (releasedAt > latestAired) {
      latestAired = releasedAt;
    }
  });
  if (upcoming !== Number.POSITIVE_INFINITY) {
    return Math.min(upcoming + CALENDAR_AFTER_AIR_MS, now + CALENDAR_MAX_WAIT_MS);
  }
  if (latestAired >= now - CALENDAR_RECENT_AIR_MS) {
    return now + CALENDAR_AIRING_RECHECK_MS;
  }
  if (latestAired !== Number.NEGATIVE_INFINITY) {
    return now + CALENDAR_MAX_WAIT_MS;
  }
  if (hasOlderEpisodes) {
    return now + CALENDAR_ENDED_RECHECK_MS;
  }
  return now + CALENDAR_IDLE_RECHECK_MS;
}

export function calendarRetryAt(failures = 1, nowMs = Date.now()) {
  const shift = Math.min(6, Math.max(0, Math.trunc(Number(failures || 1)) - 1));
  return Number(nowMs || 0) + Math.min(FIRST_RETRY_MS * 2 ** shift, MAX_RETRY_MS);
}

export function isCalendarDue(series, retryAt, nowMs = Date.now()) {
  const now = Number(nowMs || 0);
  if (retryAt != null && Number(retryAt) > now) {
    return false;
  }
  return !series || Number(series.nextRefreshAt || 0) <= now;
}

export function isCalendarStale(series, nowMs = Date.now()) {
  return Number(series?.fetchedAt || 0) < Number(nowMs || 0) - CALENDAR_STALE_MS;
}
