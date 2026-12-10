// Android EpisodeReleaseDateParser. Date-only values have no timezone: the
// calendar keeps them on the supplied day, while "has aired" uses UTC midnight.
// Everything is parsed by hand because Date.parse on the TV browsers is loose
// with fractional seconds and space separated timestamps.

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const EMBEDDED_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/;

function validDateParts(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function matchRelease(raw) {
  const value = String(raw ?? "").trim();
  if (!value) {
    return null;
  }
  const match = value.match(ISO_DATE_TIME);
  if (match) {
    return {
      year: Number(match[1]),
      month: Number(match[2]),
      day: Number(match[3]),
      hour: match[4] == null ? null : Number(match[4]),
      minute: match[5] == null ? null : Number(match[5]),
      second: match[6] == null ? 0 : Number(match[6]),
      millisecond: match[7] ? Number(match[7].slice(0, 3).padEnd(3, "0")) : 0,
      offset: match[8] || ""
    };
  }
  const embedded = value.match(EMBEDDED_DATE);
  if (!embedded) {
    return null;
  }
  return {
    year: Number(embedded[1]),
    month: Number(embedded[2]),
    day: Number(embedded[3]),
    hour: null,
    minute: null,
    second: 0,
    millisecond: 0,
    offset: ""
  };
}

function offsetMinutes(value) {
  if (!value || value === "Z") {
    return 0;
  }
  const sign = value[0] === "-" ? -1 : 1;
  const digits = value.slice(1).replace(":", "");
  const hours = Number(digits.slice(0, 2));
  const minutes = Number(digits.slice(2, 4));
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes > 59) {
    return null;
  }
  return sign * (hours * 60 + minutes);
}

function utcInstant(parts) {
  const offset = offsetMinutes(parts.offset);
  if (offset == null) {
    return null;
  }
  const utc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second,
    parts.millisecond
  );
  return utc - offset * 60 * 1000;
}

export function parseEpisodeReleaseInstant(raw) {
  const parts = matchRelease(raw);
  if (!parts || !validDateParts(parts.year, parts.month, parts.day)) {
    return null;
  }
  if (parts.hour == null) {
    // Date-only releases air at UTC midnight (Android's parseEpisodeReleaseInstant).
    return Date.UTC(parts.year, parts.month - 1, parts.day);
  }
  if (parts.hour > 23 || parts.minute > 59 || parts.second > 59) {
    return null;
  }
  if (parts.offset) {
    return utcInstant(parts);
  }
  // A timestamp without a zone belongs to the viewer's timezone.
  const local = new Date(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    parts.millisecond
  );
  return Number.isFinite(local.getTime()) ? local.getTime() : null;
}

export function parseEpisodeReleaseLocalDate(raw) {
  const parts = matchRelease(raw);
  if (!parts || !validDateParts(parts.year, parts.month, parts.day)) {
    return null;
  }
  if (parts.hour == null) {
    // Date-only releases keep their calendar date in every timezone.
    return new Date(parts.year, parts.month - 1, parts.day);
  }
  const instant = parseEpisodeReleaseInstant(raw);
  if (instant == null) {
    return null;
  }
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) {
    return null;
  }
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function isEpisodeReleaseAired(raw, nowMs = Date.now()) {
  const instant = parseEpisodeReleaseInstant(raw);
  return instant == null ? null : instant <= Number(nowMs || 0);
}

export function localDateKey(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    return "";
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function localDateFromKey(key) {
  const match = String(key || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return null;
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function addLocalDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + Number(days || 0));
}

export function calendarDayNumber(date) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

export function parseIsoTimestamp(value) {
  const instant = parseEpisodeReleaseInstant(value);
  return instant == null ? null : instant;
}
