import {
  addLocalDays,
  calendarDayNumber,
  localDateKey,
  parseEpisodeReleaseInstant,
  parseEpisodeReleaseLocalDate
} from "../util/episodeReleaseDate.js";
import { validSiblingIds } from "../tracking/libraryEntryFilters.js";

// Android CalendarDays: episodes are grouped by the viewer's calendar date.
export const CALENDAR_PAST_DAYS = 7;
export const CALENDAR_FUTURE_DAYS = 120;
export const CALENDAR_GRID_CELLS = 42;
export const CALENDAR_CELL_ARTWORK = 3;

const MONTH_KEY = /^(\d{4})-(\d{2})$/;

function monthKeyOf(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function monthStartDate(monthKey) {
  const match = String(monthKey || "").match(MONTH_KEY);
  if (!match) {
    return null;
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, 1);
}

export function addMonthsToMonthKey(monthKey, delta) {
  const start = monthStartDate(monthKey);
  if (!start) {
    return "";
  }
  return monthKeyOf(new Date(start.getFullYear(), start.getMonth() + Number(delta || 0), 1));
}

export function compareMonthKeys(left, right) {
  return String(left || "").localeCompare(String(right || ""));
}

export function firstDayOfWeekForLocale(locale = "") {
  // Old Tizen/webOS engines have no Intl.Locale weekInfo. CLDR only varies the
  // first day between Saturday, Sunday and Monday; keep the common regions
  // stable across ICU versions and fall back to Monday elsewhere.
  const region = String(locale || "")
    .split(/[-_]/)
    .slice(1)
    .find((part) => /^[a-z]{2}$/i.test(part))
    ?.toLowerCase();
  const saturday = new Set([
    "ae",
    "af",
    "bh",
    "dz",
    "eg",
    "iq",
    "jo",
    "kw",
    "ly",
    "om",
    "qa",
    "sa",
    "sd",
    "sy",
    "ye"
  ]);
  const sunday = new Set([
    "us",
    "ca",
    "jp",
    "il",
    "kr",
    "cn",
    "tw",
    "hk",
    "mo",
    "ph",
    "mx",
    "br",
    "co",
    "pe",
    "ve",
    "pr",
    "do",
    "gt",
    "hn",
    "ni",
    "pa",
    "py",
    "sv",
    "bo",
    "ec"
  ]);
  if (region && saturday.has(region)) {
    return 6;
  }
  if (region && sunday.has(region)) {
    return 0;
  }
  try {
    const weekInfo = new Intl.Locale(locale).getWeekInfo?.();
    if (weekInfo && Number.isFinite(weekInfo.firstDay)) {
      return weekInfo.firstDay === 7 ? 0 : weekInfo.firstDay;
    }
  } catch (_) {}
  return 1;
}

function calendarRelease(raw) {
  const date = parseEpisodeReleaseLocalDate(raw);
  const releaseTimestamp = parseEpisodeReleaseInstant(raw);
  if (!date || releaseTimestamp == null) {
    return null;
  }
  return { date, releaseTimestamp };
}

function episodeIdentity(series, episode) {
  return [
    String(series?.name || "").toLowerCase(),
    Number(episode?.season),
    Number(episode?.episode),
    String(episode?.released || "")
  ].join("|");
}

function calendarItem(series, episode, release, now, date, formatAirDate) {
  const contentType = String(series.contentType || "series");
  const season = Number(episode.season);
  const number = Number(episode.episode);
  const hasAired = release.releaseTimestamp <= now;
  const isNewSeason = number === 1 && season > 1;
  const name = String(series.name || "");
  const thumbnail = episode.thumbnail || null;
  return {
    contentId: series.contentId,
    contentType,
    type: contentType,
    apiType: contentType,
    name,
    title: name,
    poster: series.poster || null,
    backdrop: series.background || null,
    background: series.background || null,
    landscapePoster: series.background || series.poster || null,
    logo: series.logo || null,
    description: "",
    episodeDescription: "",
    releaseInfo: "",
    genres: [],
    runtimeMinutes: 0,
    videoId: episode.videoId,
    season,
    episode: number,
    episodeTitle: episode.title || "",
    thumbnail,
    episodeThumbnail: thumbnail,
    released: String(episode.released || ""),
    hasAired,
    airDateLabel: hasAired ? null : formatAirDate(date),
    lastWatched: 0,
    updatedAt: 0,
    date: release.date,
    releaseDate: release.date,
    sortTimestamp: release.releaseTimestamp,
    releaseTimestamp: release.releaseTimestamp,
    isNextUp: true,
    isReleaseAlert: hasAired && isNewSeason,
    isNewSeasonRelease: isNewSeason,
    isPremiere: number === 1 && season === 1
  };
}

export function buildCalendarDays({
  series = [],
  now = Date.now(),
  from,
  to,
  formatAirDate = () => ""
} = {}) {
  const nowMs = Number(now || 0);
  const fromDay = from ? calendarDayNumber(from) : Number.NEGATIVE_INFINITY;
  const toDay = to ? calendarDayNumber(to) : Number.POSITIVE_INFINITY;
  const buckets = new Map();
  const seen = new Set();

  (Array.isArray(series) ? series : []).forEach((entry) => {
    if (!entry?.contentId) {
      return;
    }
    (Array.isArray(entry.episodes) ? entry.episodes : []).forEach((episode) => {
      const release = calendarRelease(episode?.released);
      if (!release) {
        return;
      }
      const day = calendarDayNumber(release.date);
      if (day < fromDay || day > toDay) {
        return;
      }
      const identity = episodeIdentity(entry, episode);
      if (seen.has(identity)) {
        return;
      }
      seen.add(identity);
      const key = localDateKey(release.date);
      if (!buckets.has(key)) {
        buckets.set(key, { date: release.date, items: [] });
      }
      buckets
        .get(key)
        .items.push(calendarItem(entry, episode, release, nowMs, release.date, formatAirDate));
    });
  });

  return Array.from(buckets.values())
    .sort((left, right) => localDateKey(left.date).localeCompare(localDateKey(right.date)))
    .map((day) => ({
      ...day,
      items: day.items.sort(
        (left, right) =>
          left.sortTimestamp - right.sortTimestamp ||
          left.name.toLowerCase().localeCompare(right.name.toLowerCase()) ||
          left.season - right.season ||
          left.episode - right.episode
      )
    }));
}

export function buildMonthGrid({
  monthKey,
  firstDayOfWeek = 0,
  today,
  daysByDate = new Map()
} = {}) {
  const firstDay = monthStartDate(monthKey);
  if (!firstDay) {
    return [];
  }
  const firstWeekday = Number.isFinite(Number(firstDayOfWeek)) ? Number(firstDayOfWeek) : 0;
  const leading = (firstDay.getDay() - firstWeekday + 7) % 7;
  const start = addLocalDays(firstDay, -leading);
  const todayKey = today ? localDateKey(today) : "";
  const lookup = daysByDate instanceof Map ? daysByDate : new Map(Object.entries(daysByDate || {}));
  return Array.from({ length: CALENDAR_GRID_CELLS }, (_, index) => {
    const date = addLocalDays(start, index);
    const key = localDateKey(date);
    const day = lookup.get(key) || null;
    const shows = [];
    const seen = new Set();
    (day?.items || []).forEach((item) => {
      if (!item?.contentId || seen.has(item.contentId)) {
        return;
      }
      seen.add(item.contentId);
      shows.push(item);
    });
    return {
      date,
      inMonth: monthKeyOf(date) === monthKey,
      isToday: key === todayKey,
      day,
      artwork: shows.slice(0, CALENDAR_CELL_ARTWORK).map((item) => item.poster || null),
      overflow: Math.max(0, shows.length - CALENDAR_CELL_ARTWORK)
    };
  });
}

export function calendarItemKey(item = {}) {
  return `${String(item.contentId || "")}|${String(item.videoId || "")}`;
}

export function calendarWatchedKeys(days = [], watchedEpisodes = {}, siblings = {}) {
  if (!watchedEpisodes || typeof watchedEpisodes !== "object") {
    return new Set();
  }
  const keys = new Set();
  days.forEach((day) => {
    (day?.items || []).forEach((item) => {
      const episodeKey = `${Number(item.season)}:${Number(item.episode)}`;
      const ids = validSiblingIds(siblings, item.contentId);
      ids.add(
        String(item.contentId || "")
          .trim()
          .toLowerCase()
      );
      const watched = Array.from(ids).some((id) => {
        const set = watchedEpisodes[id] || watchedEpisodes[item.contentId];
        return set instanceof Set
          ? set.has(episodeKey)
          : Array.isArray(set) && set.includes(episodeKey);
      });
      if (watched) {
        keys.add(calendarItemKey(item));
      }
    });
  });
  return keys;
}

export function calendarFocusDayIndex(days = [], today) {
  if (!Array.isArray(days) || !days.length) {
    return 0;
  }
  const todayDay = today ? calendarDayNumber(today) : calendarDayNumber(new Date());
  const index = days.findIndex((day) => calendarDayNumber(day.date) >= todayDay);
  return index >= 0 ? index : Math.max(0, days.length - 1);
}
