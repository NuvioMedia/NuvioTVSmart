import {
  isWatchProgressCompleted,
  isWatchProgressInProgress
} from "../../domain/model/watchProgress.js";

// Android TV TrackingListStatus: wire values stored in Supabase `library.status`.
export const LIBRARY_STATUS = {
  WATCHING: "watching",
  PLAN_TO_WATCH: "plantowatch",
  ON_HOLD: "hold",
  COMPLETED: "completed",
  DROPPED: "dropped"
};

// Same order and content types as Android's enum entries.
export const LIBRARY_STATUSES = [
  {
    status: LIBRARY_STATUS.WATCHING,
    types: ["series", "anime"],
    labelKey: "library_status_watching",
    label: "Watching"
  },
  {
    status: LIBRARY_STATUS.PLAN_TO_WATCH,
    types: ["movie", "series", "anime"],
    labelKey: "library_status_plan_to_watch",
    label: "Plan to Watch"
  },
  {
    status: LIBRARY_STATUS.ON_HOLD,
    types: ["series", "anime"],
    labelKey: "library_status_on_hold",
    label: "On Hold"
  },
  {
    status: LIBRARY_STATUS.COMPLETED,
    types: ["movie", "series", "anime"],
    labelKey: "library_status_completed",
    label: "Completed"
  },
  {
    status: LIBRARY_STATUS.DROPPED,
    types: ["movie", "series", "anime"],
    labelKey: "library_status_dropped",
    label: "Dropped"
  }
];

export const LOCAL_LIBRARY_ALL_KEY = "local:all";
export const LOCAL_LIBRARY_STATUS_GROUP = "local:status";

export function localLibraryStatusKey(status) {
  return `${LOCAL_LIBRARY_STATUS_GROUP}:${status}`;
}

export function libraryStatusFromWire(value) {
  const wanted = String(value || "")
    .trim()
    .toLowerCase();
  return LIBRARY_STATUSES.some((entry) => entry.status === wanted) ? wanted : null;
}

export function effectiveLibraryStatus(item = {}) {
  return libraryStatusFromWire(item?.status) || LIBRARY_STATUS.PLAN_TO_WATCH;
}

export function isSeriesLikeLibraryType(type = "") {
  return ["series", "tv", "show", "tvshow", "anime"].includes(
    String(type || "")
      .trim()
      .toLowerCase()
  );
}

/** Android LibraryStatusRules.change: the status the watch activity implies, or null. */
function statusChange(item, progress, watched, isSeriesFullyWatched) {
  const type = String(item?.contentType || "").toLowerCase();
  const isMovie = type === "movie";
  if (!isMovie && !isSeriesLikeLibraryType(type)) return null;

  const lastCompletedAt = Math.max(
    0,
    ...watched.map((entry) => Number(entry?.watchedAt) || 0),
    ...progress.filter(isWatchProgressCompleted).map((entry) => Number(entry?.updatedAt) || 0)
  );
  const lastPlayedAt = Math.max(
    0,
    ...progress.filter(isWatchProgressInProgress).map((entry) => Number(entry?.updatedAt) || 0)
  );
  const lastActivityAt = Math.max(lastCompletedAt, lastPlayedAt);
  if (lastActivityAt <= 0) return null;

  let target;
  if (isMovie) {
    target = lastCompletedAt >= lastPlayedAt ? LIBRARY_STATUS.COMPLETED : null;
  } else {
    target = isSeriesFullyWatched ? LIBRARY_STATUS.COMPLETED : LIBRARY_STATUS.WATCHING;
  }
  if (!target || target === effectiveLibraryStatus(item)) return null;

  const currentUpdatedAt = Number(item?.statusUpdatedAt) || 0;
  let statusUpdatedAt;
  if (lastActivityAt > currentUpdatedAt) {
    statusUpdatedAt = lastActivityAt;
  } else if (
    lastActivityAt === currentUpdatedAt &&
    effectiveLibraryStatus(item) === LIBRARY_STATUS.WATCHING &&
    target === LIBRARY_STATUS.COMPLETED
  ) {
    statusUpdatedAt = lastActivityAt + 1;
  } else {
    return null;
  }
  return {
    contentId: item.contentId,
    contentType: item.contentType,
    status: target,
    statusUpdatedAt
  };
}

function groupByContentId(entries = []) {
  const map = new Map();
  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    const id = String(entry?.contentId || "").trim();
    if (!id) return;
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(entry);
  });
  return map;
}

export function libraryStatusChanges(
  items = [],
  progress = [],
  watched = [],
  fullyWatchedSeriesIds = new Set()
) {
  if (!Array.isArray(items) || !items.length) return [];
  const progressById = groupByContentId(progress);
  const watchedById = groupByContentId(watched);
  return items
    .map((item) =>
      statusChange(
        item,
        progressById.get(item.contentId) || [],
        watchedById.get(item.contentId) || [],
        fullyWatchedSeriesIds.has(item.contentId)
      )
    )
    .filter(Boolean);
}

export function initialLibraryStatus(item, progress, watched, fullyWatchedSeriesIds) {
  const [change] = libraryStatusChanges(
    [{ ...item, status: null, statusUpdatedAt: 0 }],
    progress,
    watched,
    fullyWatchedSeriesIds
  );
  return change?.status || LIBRARY_STATUS.PLAN_TO_WATCH;
}

/** Android withPreservedLocalFields: a remote row without a status keeps the local one. */
export function withPreservedLocalStatus(remoteItem, localItem) {
  if (
    !localItem ||
    libraryStatusFromWire(remoteItem?.status) ||
    !libraryStatusFromWire(localItem.status)
  ) {
    return remoteItem;
  }
  return {
    ...remoteItem,
    status: localItem.status,
    statusUpdatedAt: Number(localItem.statusUpdatedAt) || 0
  };
}

/** Android withNewerStatusFrom: a pending local item adopts a newer remote status. */
export function withNewerStatusFrom(localItem, remoteItem) {
  const remoteStatus = libraryStatusFromWire(remoteItem?.status);
  if (!remoteStatus) return localItem;
  return Number(remoteItem.statusUpdatedAt) > (Number(localItem?.statusUpdatedAt) || 0)
    ? { ...localItem, status: remoteStatus, statusUpdatedAt: Number(remoteItem.statusUpdatedAt) }
    : localItem;
}

/** Fully watched series: the root watched markers (no season/episode) of series-like titles. */
export function fullyWatchedSeriesIdsFrom(watched = []) {
  const ids = new Set();
  (Array.isArray(watched) ? watched : []).forEach((entry) => {
    if (
      entry?.season == null &&
      entry?.episode == null &&
      isSeriesLikeLibraryType(entry?.contentType)
    ) {
      const id = String(entry?.contentId || "").trim();
      if (id) ids.add(id);
    }
  });
  return ids;
}

/** Android Context.libraryToggleMessage. `t` is the app's translator. */
export function libraryToggleMessage(t, wasInLibrary, addedStatus) {
  const entry = LIBRARY_STATUSES.find((candidate) => candidate.status === addedStatus);
  if (entry) {
    const statusTitle = t(entry.labelKey, {}, entry.label);
    return t("library_added_to_status", [statusTitle], `Added to ${statusTitle}`);
  }
  return wasInLibrary
    ? t("detail_removed_from_library", {}, "Removed from library")
    : t("detail_added_to_library", {}, "Added to library");
}
