import { I18n } from "../../../i18n/index.js";
import { calendarDayNumber, localDateKey } from "../../../core/util/episodeReleaseDate.js";

function t(key, params = {}, fallback = key) {
  return I18n.t(key, params, { fallback });
}

function safeLocaleDate(date, locale, options, fallback) {
  try {
    return date.toLocaleDateString(locale, options);
  } catch (_) {
    return fallback;
  }
}

export function formatMonthTitle(monthKey, locale = I18n.getLocale()) {
  const match = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return String(monthKey || "");
  const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  return safeLocaleDate(
    date,
    locale,
    { month: "long", year: "numeric" },
    `${match[2]}/${match[1]}`
  );
}

export function formatPanelDate(date, locale = I18n.getLocale(), today = new Date()) {
  const options = {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" })
  };
  return safeLocaleDate(date, locale, options, localDateKey(date));
}

export function formatShortDate(date, locale = I18n.getLocale(), today = new Date()) {
  const options = {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" })
  };
  return safeLocaleDate(date, locale, options, localDateKey(date));
}

// Android formatEpisodeAirDateLabel: the badge's "10 Dec" text.
export function formatAirDateLabel(date, locale = I18n.getLocale(), today = new Date()) {
  const options = {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" })
  };
  return safeLocaleDate(date, locale, options, localDateKey(date));
}

export function formatWeekdayLabels(firstDayOfWeek, locale = I18n.getLocale()) {
  const labels = [];
  const start = new Date(2021, 0, 3); // A known Sunday.
  for (let index = 0; index < 7; index += 1) {
    const date = new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate() + ((Number(firstDayOfWeek) || 0) + index)
    );
    const label = safeLocaleDate(date, locale, { weekday: "short" }, "");
    const fallback = date.toLocaleDateString("en", { weekday: "short" });
    labels.push(String(label || fallback).toLocaleUpperCase(locale));
  }
  return labels;
}

export function dateBadgeParts(date, today, locale = I18n.getLocale()) {
  const isToday = localDateKey(date) === localDateKey(today);
  return {
    isToday,
    weekday: isToday
      ? t("calendar_today", {}, "Today").toLocaleUpperCase(locale)
      : String(safeLocaleDate(date, locale, { weekday: "short" }, "")).toLocaleUpperCase(locale),
    day: String(date.getDate()),
    month: String(safeLocaleDate(date, locale, { month: "short" }, "")).toLocaleUpperCase(locale)
  };
}

function daysUntilDate(date, today) {
  return calendarDayNumber(date) - calendarDayNumber(today);
}

export function calendarAirDateText(item = {}, today = new Date()) {
  const released = String(item.released || "").trim();
  if (!released) {
    return item.airDateLabel ? t("cw_airs_date_short", [item.airDateLabel], "Airs %1$s") : "";
  }
  const releaseDate = item.releaseDate;
  if (!releaseDate) {
    return item.airDateLabel ? t("cw_airs_date_short", [item.airDateLabel], "Airs %1$s") : "";
  }
  const days = daysUntilDate(releaseDate, today);
  if (days < 0) {
    return "";
  }
  if (days === 0) {
    return t("cw_airs_today_short", {}, "Today");
  }
  if (days === 1) {
    return t("cw_airs_tomorrow_short", {}, "Tomorrow");
  }
  if (days <= 7) {
    return I18n.getQuantityString("cw_airs_in_days_short", days, [days]);
  }
  return item.airDateLabel ? t("cw_airs_date_short", [item.airDateLabel], "Airs %1$s") : "";
}

export function calendarPremiereBadgeText(item = {}, today = new Date()) {
  if (item.hasAired !== false) {
    return t("cw_premiere", {}, "Premiere");
  }
  const releaseDate = item.releaseDate;
  if (!releaseDate) {
    return item.airDateLabel
      ? t("cw_premiere_date", [item.airDateLabel], "Premieres %1$s")
      : t("cw_premiere", {}, "Premiere");
  }
  const days = daysUntilDate(releaseDate, today);
  if (days < 0) return t("cw_premiere", {}, "Premiere");
  if (days === 0) return t("cw_premiere_today", {}, "Premieres Today");
  if (days === 1) return t("cw_premiere_tomorrow", {}, "Premieres Tomorrow");
  if (days <= 7) return t("cw_premiere_in_days", [days], "Premieres in %1$d Days");
  return item.airDateLabel
    ? t("cw_premiere_date", [item.airDateLabel], "Premieres %1$s")
    : t("cw_premiere", {}, "Premiere");
}

export function calendarBadgeText(item = {}, today = new Date()) {
  if (item.isPremiere) {
    return calendarPremiereBadgeText(item, today);
  }
  if (item.isReleaseAlert) {
    return item.isNewSeasonRelease
      ? t("cw_new_season", {}, "New Season")
      : t("cw_new_episode", {}, "New Episode");
  }
  if (item.hasAired === false) {
    return calendarAirDateText(item, today) || t("cw_upcoming", {}, "Upcoming");
  }
  return "";
}

export function calendarChipText(item = {}, today = new Date()) {
  if (item.isPremiere) {
    return t("calendar_premiere", {}, "Premiere");
  }
  if (item.isNewSeasonRelease) {
    return item.hasAired
      ? t("cw_new_season", {}, "New Season")
      : calendarAirDateText(item, today) || t("calendar_upcoming", {}, "Upcoming");
  }
  if (item.hasAired === false) {
    return calendarAirDateText(item, today) || t("calendar_upcoming", {}, "Upcoming");
  }
  return t("calendar_aired", {}, "Aired");
}

export function calendarEpisodeLine(item = {}) {
  const code = t(
    "season_episode_format",
    [Number(item.season), Number(item.episode)],
    "S%1$d E%2$d"
  );
  const title = String(item.episodeTitle || "").trim();
  return title ? `${code} · ${title}` : code;
}

export function calendarPanelSubtitle(date, today, count, isLoading = false) {
  const countText =
    Number(count) > 0
      ? I18n.getQuantityString("calendar_episode_count", Number(count), [Number(count)])
      : isLoading
        ? t("calendar_updating", {}, "Updating…")
        : t("calendar_day_empty", {}, "Nothing airing");
  const key = localDateKey(date);
  if (key === localDateKey(today)) {
    return `${t("calendar_today", {}, "Today")} · ${countText}`;
  }
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (key === localDateKey(tomorrow)) {
    return `${t("calendar_tomorrow", {}, "Tomorrow")} · ${countText}`;
  }
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (key === localDateKey(yesterday)) {
    return `${t("calendar_yesterday", {}, "Yesterday")} · ${countText}`;
  }
  return countText;
}
