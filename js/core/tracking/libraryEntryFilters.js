import { readOnlyMdbListKey } from "../../data/repository/mdbListLibraryCodec.js";

// Android CalendarTargets / LibraryEntry filters, shared by the calendar and
// the Home library premieres so both exclude the same lists and statuses.

export const AMBIGUOUS_SIBLING = "__ambiguous__";

const SERIES_TYPES = new Set(["series", "tv", "show", "tvshow", "anime"]);
const VIDEO_SERIES_NAMESPACES = new Set([
  "kitsu",
  "mal",
  "anilist",
  "anidb",
  "tmdb",
  "tvdb",
  "trakt",
  "simkl"
]);
const SIMKL_STATUS = /^simkl:status:(watching|plantowatch|hold|completed|dropped)$/i;

export function isSeriesLikeContentType(type) {
  return SERIES_TYPES.has(
    String(type || "")
      .trim()
      .toLowerCase()
  );
}

export function isServerContentId(id) {
  return /^srv\d*:/i.test(String(id || "").trim());
}

export function isTrackableContentId(id) {
  const value = String(id || "").trim();
  return Boolean(value) && !isServerContentId(value);
}

export function isFollowedLibraryEntry(entry = {}) {
  const keys = Array.isArray(entry.listKeys) ? entry.listKeys : [];
  return !keys.length || keys.some((key) => !readOnlyMdbListKey(key));
}

export function simklStatusKey(entry = {}) {
  const keys = Array.isArray(entry.listKeys) ? entry.listKeys : [];
  for (const key of keys) {
    const match = String(key || "").match(SIMKL_STATUS);
    if (match) {
      return match[1].toLowerCase();
    }
  }
  return null;
}

// Android isPausedOrDropped: On Hold and Dropped, on Simkl or in the Nuvio library, are both opt-outs.
const PAUSED_OR_DROPPED_LOCAL_KEYS = new Set(["local:status:hold", "local:status:dropped"]);

export function isPausedOrDroppedEntry(entry = {}) {
  const status = simklStatusKey(entry);
  if (status === "hold" || status === "dropped") return true;
  const keys = Array.isArray(entry.listKeys) ? entry.listKeys : [];
  return keys.some((key) => PAUSED_OR_DROPPED_LOCAL_KEYS.has(String(key || "").toLowerCase()));
}

export function simklFollowRank(entry = {}) {
  const status = simklStatusKey(entry);
  if (status === "watching") return 0;
  if (!status) return 1;
  if (status === "plantowatch") return 2;
  return 3;
}

export function releaseStartYear(value) {
  const match = String(value || "").match(/\b(?:19|20)\d{2}\b/);
  return match ? Number(match[0]) : null;
}

// Android videoSeriesId: the series part of a progress video id.
export function videoSeriesId(videoId) {
  const raw = String(videoId || "");
  const first = raw.indexOf(":");
  if (first <= 0) {
    return null;
  }
  if (raw.startsWith("tt") && first > 2 && /^\d+$/.test(raw.slice(2, first))) {
    return raw.slice(0, first);
  }
  const second = raw.indexOf(":", first + 1);
  if (second <= first + 1) {
    return null;
  }
  const namespace = raw.slice(0, first).toLowerCase();
  if (!VIDEO_SERIES_NAMESPACES.has(namespace)) {
    return null;
  }
  return raw.slice(0, second);
}

export function normalizeSiblingKey(id) {
  return String(id || "")
    .trim()
    .toLowerCase();
}

function siblingGroup(siblings, id) {
  if (!siblings || typeof siblings !== "object") {
    return null;
  }
  const key = normalizeSiblingKey(id);
  const direct = siblings[key] || siblings[id];
  if (!direct) {
    return null;
  }
  return direct instanceof Set ? direct : new Set(direct);
}

// Android validSiblingIds: an id mapped as ambiguous never groups seasons.
export function validSiblingIds(siblings, id) {
  const normalizedId = normalizeSiblingKey(id);
  const known = siblingGroup(siblings, id);
  if (!known || known.has(AMBIGUOUS_SIBLING)) {
    return new Set([normalizedId]);
  }
  const result = new Set();
  for (const sibling of known) {
    const siblingKey = normalizeSiblingKey(sibling);
    if (!siblingKey || siblingKey === AMBIGUOUS_SIBLING) {
      continue;
    }
    const ownGroup = siblingGroup(siblings, siblingKey);
    if (!ownGroup?.has(AMBIGUOUS_SIBLING)) {
      result.add(siblingKey);
    }
  }
  result.add(normalizedId);
  return result;
}
