import { AuthManager } from "../../core/auth/authManager.js";
import { calendarScopeKey } from "../../core/calendar/calendarScope.js";
import { calendarPremiereCandidates } from "../../core/calendar/calendarPremieres.js";
import { isCalendarDue } from "../../core/calendar/calendarPolicy.js";
import {
  calendarPullSince,
  prunedCalendarSnapshot,
  withCalendarRemote,
  withCalendarResults
} from "../../core/calendar/calendarSnapshots.js";
import { calendarTargets } from "../../core/calendar/calendarTargets.js";
import { parseEpisodeReleaseInstant } from "../../core/util/episodeReleaseDate.js";
import { mapWithConcurrency } from "../../core/network/mapWithConcurrency.js";
import { ProfileManager } from "../../core/profile/profileManager.js";
import {
  isSeriesLikeContentType,
  normalizeSiblingKey,
  validSiblingIds,
  videoSeriesId
} from "../../core/tracking/libraryEntryFilters.js";
import { LocalStore } from "../../core/storage/localStore.js";
import { CALENDAR_STORE_KEY, CalendarStore } from "../local/calendarStore.js";
import { TraktSettingsStore, WatchProgressSource } from "../local/traktSettingsStore.js";
import { watchedItemIdentityValues } from "./watchedIdentity.js";
import { CalendarSyncService } from "./calendarSyncService.js";
import { libraryRepository } from "./libraryRepository.js";
import { MdbListTracking } from "./mdbListTracking.js";
import { metaRepository } from "./metaRepository.js";
import { SimklSyncService } from "./simklSyncService.js";
import { watchedItemsRepository } from "./watchedItemsRepository.js";
import { watchProgressRepository } from "./watchProgressRepository.js";

const FETCH_BATCH_SIZE = 6;
const FETCH_CONCURRENCY = 3;
const TARGETS_CACHE_MS = 5_000;
// localStorage writes are synchronous. Android persists after every batch on
// an IO thread; on a TV a 1 MB calendar write per batch would stall focus, so
// intermediate batches share one deferred write and the final state is saved
// immediately.
const SNAPSHOT_WRITE_DEBOUNCE_MS = 400;
// Same public key as Home's display snapshot. Importing the Home screen module
// from the data layer would drag the whole UI context into the calendar.
const CW_DISPLAY_SNAPSHOT_KEY = "homeContinueWatchingDisplaySnapshot";

function contentIdOf(item = {}) {
  return String(item.contentId || item.id || item.itemId || "").trim();
}

function progressAt(item = {}) {
  return Number(item.lastWatched ?? item.updatedAt ?? item.watchedAt ?? 0) || 0;
}

export function calendarWatchedEpisodeMap(watchedItems = []) {
  const map = {};
  (Array.isArray(watchedItems) ? watchedItems : []).forEach((item) => {
    const season = Number(item?.season);
    const episode = Number(item?.episode);
    if (
      !isSeriesLikeContentType(item?.contentType || item?.type) ||
      !(season > 0) ||
      !(episode > 0)
    ) {
      return;
    }
    const key = `${season}:${episode}`;
    const identities = new Set([
      ...Array.from(watchedItemIdentityValues(item), (value) => normalizeSiblingKey(value)),
      normalizeSiblingKey(contentIdOf(item))
    ]);
    identities.forEach((id) => {
      if (!id) return;
      if (!map[id]) map[id] = new Set();
      map[id].add(key);
    });
  });
  return map;
}

function snapshotUpcomingIds(snapshot, nowMs) {
  const ids = new Set();
  (snapshot?.series || []).forEach((series) => {
    if (
      (series.episodes || []).some(
        (episode) => (parseEpisodeReleaseInstant(episode?.released) ?? 0) > nowMs
      )
    ) {
      ids.add(normalizeSiblingKey(series.contentId));
    }
  });
  return ids;
}

function homeUpcomingIds() {
  const scopeKey = watchProgressRepository.getContinueWatchingSourceKey?.() || "";
  if (!scopeKey) {
    return new Set();
  }
  const store = LocalStore.get(CW_DISPLAY_SNAPSHOT_KEY, {});
  const items = Array.isArray(store?.[scopeKey]?.items) ? store[scopeKey].items : [];
  const ids = new Set();
  items.forEach((item) => {
    if (item?.isNextUp && item?.hasAired === false && item?.contentId) {
      ids.add(normalizeSiblingKey(item.contentId));
    }
  });
  return ids;
}

export function mergePremiereTargets(targets = [], premieres = [], siblings = {}) {
  const followedIds = new Set();
  targets.forEach((target) => {
    validSiblingIds(siblings, target.contentId).forEach((id) => followedIds.add(id));
  });
  return targets.concat(
    (Array.isArray(premieres) ? premieres : []).filter((premiere) =>
      Array.from(validSiblingIds(siblings, premiere.contentId)).every((id) => !followedIds.has(id))
    )
  );
}

export function buildCalendarTargetData({
  library = [],
  progress = [],
  watched = [],
  siblings = {},
  isDropped = () => false,
  now = Date.now(),
  upcomingIds = new Set()
} = {}) {
  const followed = calendarTargets({
    library,
    progress,
    watched,
    seeds: progress,
    now,
    isDropped,
    siblings,
    upcomingIds
  });
  const progressContentIds = new Set(progress.map(contentIdOf).filter(Boolean));
  const progressSeriesIds = new Set(
    progress.map((item) => videoSeriesId(item.videoId)).filter(Boolean)
  );
  const premieres = calendarPremiereCandidates({
    library,
    progressContentIds,
    progressSeriesIds,
    watchedEpisodes: calendarWatchedEpisodeMap(watched),
    siblings,
    isDropped,
    currentYear: new Date(now).getFullYear()
  });
  return mergePremiereTargets(followed, premieres, siblings);
}

async function loadLibraryEntries() {
  try {
    const items = await libraryRepository.getItems({ hydrate: false });
    return Array.isArray(items) ? items : [];
  } catch (error) {
    console.warn("Calendar library lookup failed", error);
    return [];
  }
}

async function loadProgressEntries() {
  try {
    const items = await watchProgressRepository.getAllForContinueWatching();
    return Array.isArray(items) ? items : [];
  } catch (error) {
    console.warn("Calendar progress lookup failed", error);
    try {
      return await watchProgressRepository.getAll();
    } catch (_) {
      return [];
    }
  }
}

async function loadWatchedEntries() {
  try {
    const items = await watchedItemsRepository.getAll(2000);
    return Array.isArray(items) ? items : [];
  } catch (error) {
    console.warn("Calendar watched lookup failed", error);
    return [];
  }
}

function selectedProgressSource() {
  try {
    return watchProgressRepository.getContinueWatchingSource();
  } catch (_) {
    return TraktSettingsStore.get().watchProgressSource || WatchProgressSource.NUVIO_SYNC;
  }
}

async function loadSiblings(source) {
  try {
    if (source === WatchProgressSource.MDBLIST) {
      return MdbListTracking.getShowIdSiblings?.() || {};
    }
    if (source === WatchProgressSource.SIMKL) {
      return await SimklSyncService.getShowIdSiblings();
    }
    if (source === WatchProgressSource.TRAKT) {
      return await watchedItemsRepository.getTraktShowIdSiblings();
    }
  } catch (error) {
    console.warn("Calendar sibling lookup failed", error);
  }
  return {};
}

function droppedResolver(source) {
  return (contentId) => {
    try {
      if (source === WatchProgressSource.MDBLIST) {
        return MdbListTracking.isHidden(contentId) === true;
      }
      if (source === WatchProgressSource.SIMKL) {
        return SimklSyncService.isDroppedOrOnHold(contentId) === true;
      }
    } catch (error) {
      console.warn("Calendar dropped lookup failed", error);
    }
    return false;
  };
}

function profileId() {
  return Number(ProfileManager.getActiveProfileId() || 1) || 1;
}

const state = {
  scope: "",
  snapshot: null,
  storeRevision: -1,
  targets: null,
  targetsAt: 0,
  watchedEpisodes: {},
  siblings: {},
  refreshPromise: null,
  isRefreshing: false,
  completedRefreshes: 0
};

function ensureSnapshot(scope = calendarScopeKey()) {
  const revision = LocalStore.revision(CALENDAR_STORE_KEY);
  if (state.scope !== scope || !state.snapshot || state.storeRevision !== revision) {
    state.scope = scope;
    state.snapshot = CalendarStore.read(scope);
    state.storeRevision = revision;
    state.targets = null;
    state.targetsAt = 0;
    state.watchedEpisodes = {};
    state.siblings = {};
  }
  return state.snapshot;
}

let pendingSnapshotWrite = null;
let snapshotWriteTimer = null;

function flushSnapshotWrite() {
  if (snapshotWriteTimer) {
    clearTimeout(snapshotWriteTimer);
    snapshotWriteTimer = null;
  }
  const pending = pendingSnapshotWrite;
  pendingSnapshotWrite = null;
  if (!pending || pending.scope !== calendarScopeKey()) {
    return;
  }
  CalendarStore.write(pending.scope, pending.snapshot);
  state.storeRevision = LocalStore.revision(CALENDAR_STORE_KEY);
}

function saveSnapshot(scope, snapshot, { defer = false } = {}) {
  state.scope = scope;
  state.snapshot = snapshot;
  if (defer) {
    pendingSnapshotWrite = { scope, snapshot };
    if (!snapshotWriteTimer) {
      snapshotWriteTimer = setTimeout(flushSnapshotWrite, SNAPSHOT_WRITE_DEBOUNCE_MS);
    }
    return;
  }
  if (pendingSnapshotWrite?.scope === scope) {
    pendingSnapshotWrite = null;
    if (snapshotWriteTimer) {
      clearTimeout(snapshotWriteTimer);
      snapshotWriteTimer = null;
    }
  }
  CalendarStore.write(scope, snapshot);
  state.storeRevision = LocalStore.revision(CALENDAR_STORE_KEY);
}

export const CalendarRepository = {
  isRefreshing() {
    return state.isRefreshing;
  },

  completedRefreshes() {
    return state.completedRefreshes;
  },

  getCachedSnapshot() {
    return ensureSnapshot();
  },

  getWatchedEpisodeMap() {
    ensureSnapshot();
    return state.watchedEpisodes || {};
  },

  getSiblings() {
    ensureSnapshot();
    return state.siblings || {};
  },

  getSeriesForTargets(targets = null) {
    const snapshot = ensureSnapshot();
    if (!Array.isArray(targets)) {
      return snapshot.series;
    }
    const ids = new Set(targets.map((target) => target.contentId));
    return snapshot.series.filter((series) => ids.has(series.contentId));
  },

  async getTargets({ force = false } = {}) {
    const scope = calendarScopeKey();
    ensureSnapshot(scope);
    if (!force && state.targets && Date.now() - state.targetsAt < TARGETS_CACHE_MS) {
      return state.targets;
    }
    const now = Date.now();
    const [library, progress, watched] = await Promise.all([
      loadLibraryEntries(),
      loadProgressEntries(),
      loadWatchedEntries()
    ]);
    const source = selectedProgressSource();
    const siblings = await loadSiblings(source);
    const watchedEpisodes = calendarWatchedEpisodeMap(watched);
    const snapshot = ensureSnapshot(scope);
    const upcomingIds = snapshotUpcomingIds(snapshot, now);
    homeUpcomingIds().forEach((id) => upcomingIds.add(id));
    const targets = buildCalendarTargetData({
      library,
      progress,
      watched,
      siblings,
      isDropped: droppedResolver(source),
      now,
      upcomingIds
    });
    if (state.scope === scope) {
      state.targets = targets;
      state.targetsAt = Date.now();
      state.watchedEpisodes = watchedEpisodes;
      state.siblings = siblings;
    }
    return targets;
  },

  async refresh({
    targets = null,
    onSnapshot = null,
    onTargets = null,
    shouldContinue = null
  } = {}) {
    const scope = calendarScopeKey();
    if (state.refreshPromise && state.scope === scope) {
      return state.refreshPromise;
    }
    const run = async () => {
      state.isRefreshing = true;
      let snapshot = ensureSnapshot(scope);
      const resolvedTargets = Array.isArray(targets)
        ? targets
        : await this.getTargets().catch((error) => {
            console.warn("Calendar target lookup failed", error);
            return [];
          });
      onTargets?.(resolvedTargets);
      state.isRefreshing = true;
      const stillCurrent = () => {
        if (calendarScopeKey() !== scope) return false;
        return typeof shouldContinue === "function" ? shouldContinue() : true;
      };

      try {
        if (AuthManager.isAuthenticated) {
          const rows = await CalendarSyncService.pull(
            profileId(),
            calendarPullSince(snapshot.cursor)
          );
          if (rows !== null) {
            if (!stillCurrent()) return snapshot;
            snapshot = withCalendarRemote(snapshot, rows);
            saveSnapshot(scope, snapshot);
            onSnapshot?.(snapshot, resolvedTargets);
          }
        }

        const startedAt = Date.now();
        const byId = new Map(snapshot.series.map((series) => [series.contentId, series]));
        const due = resolvedTargets.filter((target) =>
          isCalendarDue(
            byId.get(target.contentId),
            snapshot.retries?.[target.contentId]?.retryAt,
            startedAt
          )
        );

        for (let index = 0; index < due.length; index += FETCH_BATCH_SIZE) {
          if (!stillCurrent()) break;
          const batch = due.slice(index, index + FETCH_BATCH_SIZE);
          const results = await mapWithConcurrency(batch, FETCH_CONCURRENCY, async (target) => ({
            target,
            result: await metaRepository
              .getEpisodeSchedule(target.contentType, target.contentId)
              .catch(() => ({ status: "failed" }))
          }));
          if (!stillCurrent()) break;
          snapshot = withCalendarResults(snapshot, results, Date.now());
          saveSnapshot(scope, snapshot, { defer: true });
          onSnapshot?.(snapshot, resolvedTargets);
        }

        if (!stillCurrent()) return snapshot;

        if (AuthManager.isAuthenticated && snapshot.pending.length) {
          const pending = new Set(snapshot.pending);
          const pushed = await CalendarSyncService.push(
            profileId(),
            snapshot.series.filter((series) => pending.has(series.contentId))
          );
          if (pushed) {
            snapshot = { ...snapshot, pending: [] };
            saveSnapshot(scope, snapshot);
          }
        }

        const tracked = new Set(resolvedTargets.map((target) => target.contentId));
        snapshot = prunedCalendarSnapshot(snapshot, tracked, Date.now());
        saveSnapshot(scope, snapshot);
        return snapshot;
      } catch (error) {
        console.warn("Calendar refresh failed", error);
        return snapshot;
      } finally {
        state.isRefreshing = false;
        state.completedRefreshes += 1;
        if (state.scope === scope) {
          onSnapshot?.(state.snapshot, resolvedTargets);
        }
      }
    };
    const promise = run().finally(() => {
      if (state.refreshPromise === promise) state.refreshPromise = null;
    });
    state.refreshPromise = promise;
    return promise;
  },

  expireAll() {
    const scope = calendarScopeKey();
    pendingSnapshotWrite = null;
    if (snapshotWriteTimer) {
      clearTimeout(snapshotWriteTimer);
      snapshotWriteTimer = null;
    }
    CalendarStore.expireAll(scope);
    if (state.scope === scope) {
      state.snapshot = CalendarStore.read(scope);
      state.storeRevision = LocalStore.revision(CALENDAR_STORE_KEY);
      state.targets = null;
    }
  },

  clearAll() {
    pendingSnapshotWrite = null;
    if (snapshotWriteTimer) {
      clearTimeout(snapshotWriteTimer);
      snapshotWriteTimer = null;
    }
    CalendarStore.clearAll();
    state.scope = "";
    state.snapshot = null;
    state.storeRevision = -1;
    state.targets = null;
  }
};

export const CalendarRepositoryConstants = {
  FETCH_BATCH_SIZE,
  FETCH_CONCURRENCY,
  TARGETS_CACHE_MS
};
