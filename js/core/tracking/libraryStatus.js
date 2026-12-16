import {
  isWatchProgressCompleted,
  isWatchProgressInProgress
} from "../../domain/model/watchProgress.js";

// Android TrackingListStatus wire values and declaration order.
export const LIBRARY_STATUS = Object.freeze({
  WATCHING: "watching",
  PLAN_TO_WATCH: "plantowatch",
  ON_HOLD: "hold",
  COMPLETED: "completed",
  DROPPED: "dropped"
});

export const LIBRARY_STATUS_ORDER = Object.freeze([
  LIBRARY_STATUS.WATCHING,
  LIBRARY_STATUS.PLAN_TO_WATCH,
  LIBRARY_STATUS.ON_HOLD,
  LIBRARY_STATUS.COMPLETED,
  LIBRARY_STATUS.DROPPED
]);

export const LOCAL_LIBRARY_ALL_KEY = "local:all";
export const LOCAL_LIBRARY_STATUS_GROUP = "local:status";
export const LOCAL_LIBRARY_STATUS_KEY_PREFIX = `${LOCAL_LIBRARY_STATUS_GROUP}:`;

const SERIES_CONTENT_TYPES = Object.freeze(["series", "tv", "show", "tvshow", "anime"]);

const STATUS_DEFINITIONS = Object.freeze({
  [LIBRARY_STATUS.WATCHING]: Object.freeze({
    status: LIBRARY_STATUS.WATCHING,
    wireValue: "watching",
    label: "Watching",
    titleKey: "library_status_watching",
    supportedContentTypes: Object.freeze(["series", "anime"])
  }),
  [LIBRARY_STATUS.PLAN_TO_WATCH]: Object.freeze({
    status: LIBRARY_STATUS.PLAN_TO_WATCH,
    wireValue: "plantowatch",
    label: "Plan to Watch",
    titleKey: "library_status_plan_to_watch",
    supportedContentTypes: Object.freeze(["movie", "series", "anime"])
  }),
  [LIBRARY_STATUS.ON_HOLD]: Object.freeze({
    status: LIBRARY_STATUS.ON_HOLD,
    wireValue: "hold",
    label: "On Hold",
    titleKey: "library_status_on_hold",
    supportedContentTypes: Object.freeze(["series", "anime"])
  }),
  [LIBRARY_STATUS.COMPLETED]: Object.freeze({
    status: LIBRARY_STATUS.COMPLETED,
    wireValue: "completed",
    label: "Completed",
    titleKey: "library_status_completed",
    supportedContentTypes: Object.freeze(["movie", "series", "anime"])
  }),
  [LIBRARY_STATUS.DROPPED]: Object.freeze({
    status: LIBRARY_STATUS.DROPPED,
    wireValue: "dropped",
    label: "Dropped",
    titleKey: "library_status_dropped",
    supportedContentTypes: Object.freeze(["movie", "series", "anime"])
  })
});

export function normalizeLibraryStatus(value) {
  if (value == null) {
    return null;
  }
  const normalized = String(value)
    .trim()
    .toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized === "plan_to_watch" || normalized === "plan-to-watch") {
    return LIBRARY_STATUS.PLAN_TO_WATCH;
  }
  if (normalized === "on_hold" || normalized === "on-hold") {
    return LIBRARY_STATUS.ON_HOLD;
  }
  return (
    LIBRARY_STATUS_ORDER.find(
      (status) => STATUS_DEFINITIONS[status].wireValue === normalized
    ) || null
  );
}

export function libraryStatusDefinition(status) {
  const normalized = normalizeLibraryStatus(status);
  return normalized ? STATUS_DEFINITIONS[normalized] : null;
}

export function libraryStatusWireValue(status) {
  return libraryStatusDefinition(status)?.wireValue || null;
}

export function libraryStatusTitleKey(status) {
  return libraryStatusDefinition(status)?.titleKey || null;
}

export function libraryStatusFallbackLabel(status) {
  return libraryStatusDefinition(status)?.label || "";
}

export function libraryStatusSupportedContentTypes(status) {
  return libraryStatusDefinition(status)?.supportedContentTypes || [];
}

export function effectiveLibraryStatus(item = {}) {
  return normalizeLibraryStatus(item?.status) || LIBRARY_STATUS.PLAN_TO_WATCH;
}

export function localLibraryStatusKey(status) {
  const normalized = normalizeLibraryStatus(status);
  return normalized ? `${LOCAL_LIBRARY_STATUS_KEY_PREFIX}${libraryStatusWireValue(normalized)}` : null;
}

export function localLibraryStatusFromKey(key) {
  const raw = String(key || "");
  if (!raw.startsWith(LOCAL_LIBRARY_STATUS_KEY_PREFIX)) {
    return null;
  }
  return normalizeLibraryStatus(raw.slice(LOCAL_LIBRARY_STATUS_KEY_PREFIX.length));
}

export const localLibraryStatusTabs = Object.freeze(
  LIBRARY_STATUS_ORDER.map((status) => {
    const definition = STATUS_DEFINITIONS[status];
    return Object.freeze({
      key: localLibraryStatusKey(status),
      title: definition.label,
      titleKey: definition.titleKey,
      type: status === LIBRARY_STATUS.PLAN_TO_WATCH ? "watchlist" : "status",
      trackingProviderId: null,
      selectionGroup: LOCAL_LIBRARY_STATUS_GROUP,
      supportedContentTypes: definition.supportedContentTypes,
      isMembershipDestination: true,
      status
    });
  })
);

export const localLibraryListTabs = Object.freeze([
  Object.freeze({
    key: LOCAL_LIBRARY_ALL_KEY,
    title: "All",
    titleKey: "library_type_all",
    type: "status",
    trackingProviderId: null,
    isMembershipDestination: false
  }),
  ...localLibraryStatusTabs
]);

export function localLibraryMembership(status) {
  const normalized = normalizeLibraryStatus(status);
  return Object.fromEntries(
    localLibraryStatusTabs.map((tab) => [tab.key, Boolean(normalized) && tab.status === normalized])
  );
}

export function selectedLocalLibraryStatus(membership = {}) {
  const tab = localLibraryStatusTabs.find((candidate) => membership?.[candidate.key] === true);
  return tab?.status || null;
}

function isMovieType(type) {
  return String(type || "")
    .trim()
    .toLowerCase() === "movie";
}

function isSeriesLikeType(type) {
  return SERIES_CONTENT_TYPES.includes(
    String(type || "")
      .trim()
      .toLowerCase()
  );
}

function itemContentId(item = {}) {
  return String(item?.id ?? item?.contentId ?? "").trim();
}

function itemContentType(item = {}) {
  return String(item?.type ?? item?.contentType ?? "").trim();
}

function progressActivityAt(progress = {}) {
  const value = Number(progress?.updatedAt ?? progress?.lastWatched ?? 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function watchedActivityAt(watched = {}) {
  const value = Number(watched?.watchedAt ?? watched?.watched_at ?? 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function libraryStatusChangeForItem(
  item = {},
  progressEntries = [],
  watchedEntries = [],
  fullyWatchedSeriesIds = null
) {
  const contentId = itemContentId(item);
  const contentType = itemContentType(item);
  const isMovie = isMovieType(contentType);
  const isSeriesLike = isSeriesLikeType(contentType);
  if (!contentId || (!isMovie && !isSeriesLike)) {
    return null;
  }

  const matchingProgress = (Array.isArray(progressEntries) ? progressEntries : []).filter(
    (entry) => String(entry?.contentId ?? entry?.id ?? "").trim() === contentId
  );
  const matchingWatched = (Array.isArray(watchedEntries) ? watchedEntries : []).filter(
    (entry) => String(entry?.contentId ?? entry?.id ?? "").trim() === contentId
  );
  const lastCompletedAt = Math.max(
    matchingWatched.reduce((latest, entry) => Math.max(latest, watchedActivityAt(entry)), 0),
    matchingProgress
      .filter((entry) => isWatchProgressCompleted(entry))
      .reduce((latest, entry) => Math.max(latest, progressActivityAt(entry)), 0)
  );
  const lastPlayedAt = matchingProgress
    .filter((entry) => isWatchProgressInProgress(entry))
    .reduce((latest, entry) => Math.max(latest, progressActivityAt(entry)), 0);
  const lastActivityAt = Math.max(lastCompletedAt, lastPlayedAt);
  if (lastActivityAt <= 0) {
    return null;
  }

  const isSeriesFullyWatched = Boolean(
    fullyWatchedSeriesIds &&
      (typeof fullyWatchedSeriesIds.has === "function"
        ? fullyWatchedSeriesIds.has(contentId)
        : Array.isArray(fullyWatchedSeriesIds) && fullyWatchedSeriesIds.includes(contentId))
  );
  let target = null;
  if (isMovie) {
    target = lastCompletedAt >= lastPlayedAt ? LIBRARY_STATUS.COMPLETED : null;
  } else if (isSeriesFullyWatched) {
    target = LIBRARY_STATUS.COMPLETED;
  } else {
    target = LIBRARY_STATUS.WATCHING;
  }
  if (!target) {
    return null;
  }

  const storedStatus = normalizeLibraryStatus(item.status);
  const effectiveStatus = storedStatus || LIBRARY_STATUS.PLAN_TO_WATCH;
  if (target === effectiveStatus) {
    return null;
  }

  const currentUpdatedAt = Number(item.statusUpdatedAt || 0) || 0;
  let statusUpdatedAt = null;
  if (lastActivityAt > currentUpdatedAt) {
    statusUpdatedAt = lastActivityAt;
  } else if (
    lastActivityAt === currentUpdatedAt &&
    effectiveStatus === LIBRARY_STATUS.WATCHING &&
    target === LIBRARY_STATUS.COMPLETED
  ) {
    statusUpdatedAt = lastActivityAt + 1;
  }
  if (statusUpdatedAt == null) {
    return null;
  }

  return {
    contentId,
    contentType,
    status: target,
    statusUpdatedAt
  };
}

export function libraryStatusChanges({
  items = [],
  progress = [],
  watched = [],
  fullyWatchedSeriesIds = null
} = {}) {
  if (!Array.isArray(items) || !items.length) {
    return [];
  }
  const progressById = new Map();
  (Array.isArray(progress) ? progress : []).forEach((entry) => {
    const id = String(entry?.contentId ?? entry?.id ?? "").trim();
    if (!id) return;
    const list = progressById.get(id) || [];
    list.push(entry);
    progressById.set(id, list);
  });
  const watchedById = new Map();
  (Array.isArray(watched) ? watched : []).forEach((entry) => {
    const id = String(entry?.contentId ?? entry?.id ?? "").trim();
    if (!id) return;
    const list = watchedById.get(id) || [];
    list.push(entry);
    watchedById.set(id, list);
  });
  return items
    .map((item) => {
      const id = itemContentId(item);
      return libraryStatusChangeForItem(
        item,
        progressById.get(id) || [],
        watchedById.get(id) || [],
        fullyWatchedSeriesIds
      );
    })
    .filter(Boolean);
}

export function initialLibraryStatus({
  item = {},
  progress = [],
  watched = [],
  fullyWatchedSeriesIds = null
} = {}) {
  const change = libraryStatusChangeForItem(
    { ...item, status: null, statusUpdatedAt: 0 },
    Array.isArray(progress) ? progress : [],
    Array.isArray(watched) ? watched : [],
    fullyWatchedSeriesIds
  );
  return change?.status || LIBRARY_STATUS.PLAN_TO_WATCH;
}
