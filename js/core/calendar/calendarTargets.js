import {
  isFollowedLibraryEntry,
  isSeriesLikeContentType,
  isSimklPausedOrDroppedEntry,
  isTrackableContentId,
  normalizeSiblingKey,
  simklFollowRank,
  simklStatusKey,
  validSiblingIds
} from "../tracking/libraryEntryFilters.js";

// Android CalendarTargets: follow the library and the recent watch history,
// but never a dropped/on-hold show or a read-only MDBList list.
export const CALENDAR_MAX_TARGETS = 150;
export const CALENDAR_RECENT_PROGRESS_MS = 90 * 24 * 60 * 60 * 1000;

function contentIdOf(item = {}) {
  return String(item.contentId || item.id || item.itemId || "").trim();
}

function contentTypeOf(item = {}) {
  return String(item.contentType || item.type || item.itemType || "series").trim() || "series";
}

function targetFromProgress(item = {}) {
  const contentId = contentIdOf(item);
  return {
    contentId,
    contentType: contentTypeOf(item),
    name: String(item.name || item.title || contentId),
    poster: item.poster || null,
    background: item.background || item.backdrop || null,
    logo: item.logo || null
  };
}

function targetFromWatched(item = {}) {
  const contentId = contentIdOf(item);
  return {
    contentId,
    contentType: contentTypeOf(item),
    name: String(item.title || item.name || contentId),
    poster: item.poster || null,
    background: null,
    logo: null
  };
}

function targetFromLibrary(entry = {}) {
  const contentId = contentIdOf(entry);
  return {
    contentId,
    contentType: contentTypeOf(entry),
    name: String(entry.name || entry.title || contentId),
    poster: entry.poster || null,
    background: entry.background || null,
    logo: entry.logo || null
  };
}

function progressAt(item = {}) {
  return Number(item.lastWatched ?? item.updatedAt ?? item.watchedAt ?? 0) || 0;
}

export function calendarTargets({
  library = [],
  progress = [],
  watched = [],
  seeds = [],
  now = Date.now(),
  isDropped = () => false,
  siblings = {},
  upcomingIds = new Set(),
  limit = CALENDAR_MAX_TARGETS
} = {}) {
  const nowMs = Number(now || 0);
  const targets = [];
  const followedIds = new Set();
  const follow = (target) => {
    if (!target?.contentId) {
      return;
    }
    const ids = validSiblingIds(siblings, target.contentId);
    if (Array.from(ids).some((id) => followedIds.has(id))) {
      return;
    }
    ids.forEach((id) => followedIds.add(id));
    targets.push(target);
  };

  const recentCutoff = nowMs - CALENDAR_RECENT_PROGRESS_MS;
  const droppedInLibrary = new Set(
    (Array.isArray(library) ? library : [])
      .filter(isSimklPausedOrDroppedEntry)
      .map((entry) => contentIdOf(entry))
      .filter(Boolean)
  );
  const isLeftOut = (contentId) =>
    Boolean(isDropped(contentId)) || droppedInLibrary.has(String(contentId || "").trim());

  const recentProgress = (Array.isArray(progress) ? progress : [])
    .filter(
      (item) =>
        isSeriesLikeContentType(contentTypeOf(item)) &&
        progressAt(item) >= recentCutoff &&
        isTrackableContentId(contentIdOf(item))
    )
    .map((item) => ({ at: progressAt(item), target: targetFromProgress(item) }));
  const recentWatches = (Array.isArray(watched) ? watched : [])
    .filter(
      (item) =>
        isSeriesLikeContentType(contentTypeOf(item)) &&
        progressAt(item) >= recentCutoff &&
        isTrackableContentId(contentIdOf(item))
    )
    .map((item) => ({ at: progressAt(item), target: targetFromWatched(item) }));

  [...recentProgress, ...recentWatches]
    .filter(({ target }) => !isLeftOut(target.contentId))
    .sort((left, right) => right.at - left.at)
    .forEach(({ target }) => follow(target));

  const libraryEntries = (Array.isArray(library) ? library : [])
    .filter(
      (entry) =>
        isSeriesLikeContentType(contentTypeOf(entry)) &&
        isTrackableContentId(contentIdOf(entry)) &&
        isFollowedLibraryEntry(entry)
    )
    .filter((entry) => !isDropped(contentIdOf(entry)) && !isSimklPausedOrDroppedEntry(entry))
    .sort(
      (left, right) =>
        simklFollowRank(left) - simklFollowRank(right) ||
        Number(right.listedAt || 0) - Number(left.listedAt || 0)
    );
  const completedLibrary = libraryEntries.filter((entry) => simklStatusKey(entry) === "completed");
  const activeLibrary = libraryEntries.filter((entry) => simklStatusKey(entry) !== "completed");
  activeLibrary.forEach((entry) => follow(targetFromLibrary(entry)));

  (Array.isArray(seeds) ? seeds : [])
    .filter(
      (item) =>
        isSeriesLikeContentType(contentTypeOf(item)) &&
        isTrackableContentId(contentIdOf(item)) &&
        !isLeftOut(contentIdOf(item))
    )
    .sort((left, right) => progressAt(right) - progressAt(left))
    .forEach((item) => follow(targetFromProgress(item)));

  completedLibrary.forEach((entry) => follow(targetFromLibrary(entry)));

  const safeLimit = Math.max(0, Math.trunc(Number(limit) || 0));
  const upcoming = new Set(
    Array.from(upcomingIds instanceof Set ? upcomingIds : upcomingIds || [], (id) =>
      normalizeSiblingKey(id)
    )
  );
  const upcomingPastLimit = targets
    .slice(safeLimit)
    .filter((target) =>
      Array.from(validSiblingIds(siblings, target.contentId)).some((id) => upcoming.has(id))
    );
  return targets.slice(0, safeLimit).concat(upcomingPastLimit);
}
