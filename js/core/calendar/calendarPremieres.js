import {
  isFollowedLibraryEntry,
  isSeriesLikeContentType,
  isSimklPausedOrDroppedEntry,
  isServerContentId,
  normalizeSiblingKey,
  releaseStartYear,
  validSiblingIds
} from "../tracking/libraryEntryFilters.js";

// Android CalendarPremieres: a library series that was never watched still
// belongs in the calendar, because its first episode is a premiere.
export const CALENDAR_MAX_PREMIERE_CANDIDATES = 50;

function normalizedSet(values) {
  return new Set(Array.from(values || [], (value) => normalizeSiblingKey(value)));
}

function watchedEpisodeCount(watchedEpisodes, id) {
  if (!watchedEpisodes || typeof watchedEpisodes !== "object") {
    return 0;
  }
  const direct = watchedEpisodes[id] || watchedEpisodes[normalizeSiblingKey(id)];
  return direct && typeof direct.size === "number"
    ? direct.size
    : Array.isArray(direct)
      ? direct.length
      : 0;
}

export function calendarPremiereCandidates({
  library = [],
  progressContentIds = [],
  progressSeriesIds = [],
  watchedEpisodes = {},
  siblings = {},
  isDropped = () => false,
  currentYear = new Date().getFullYear(),
  limit = CALENDAR_MAX_PREMIERE_CANDIDATES
} = {}) {
  const progressIds = normalizedSet(progressContentIds);
  const seriesIds = normalizedSet(progressSeriesIds);
  const seen = new Set();
  return (Array.isArray(library) ? library : [])
    .filter((entry) => {
      const id = String(entry?.id || entry?.contentId || "").trim();
      if (
        !id ||
        !isSeriesLikeContentType(entry?.type || entry?.apiType) ||
        isServerContentId(id) ||
        !isFollowedLibraryEntry(entry)
      ) {
        return false;
      }
      const year = releaseStartYear(entry.releaseInfo);
      return year == null || year >= Number(currentYear) - 1;
    })
    .filter((entry) => {
      const id = String(entry?.id || entry?.contentId || "").trim();
      if (seriesIds.has(normalizeSiblingKey(id))) {
        return false;
      }
      return !Array.from(validSiblingIds(siblings, id)).some(
        (sibling) => progressIds.has(sibling) || watchedEpisodeCount(watchedEpisodes, sibling) > 0
      );
    })
    .filter(
      (entry) =>
        !isDropped(String(entry?.id || entry?.contentId || "").trim()) &&
        !isSimklPausedOrDroppedEntry(entry)
    )
    .filter((entry) => {
      const id = String(entry?.id || entry?.contentId || "").trim();
      if (seen.has(id)) {
        return false;
      }
      seen.add(id);
      return true;
    })
    .sort((left, right) => Number(right.listedAt || 0) - Number(left.listedAt || 0))
    .slice(0, Math.max(0, Math.trunc(Number(limit) || 0)))
    .map((entry) => {
      const id = String(entry?.id || entry?.contentId || "").trim();
      return {
        contentId: id,
        contentType: String(entry?.type || entry?.contentType || "series").trim() || "series",
        name: String(entry?.name || entry?.title || id),
        poster: entry?.poster || null,
        background: entry?.background || null,
        logo: entry?.logo || null
      };
    });
}
