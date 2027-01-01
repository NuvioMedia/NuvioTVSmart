import { progressMetadata } from "../../domain/model/watchProgress.js";
import { LocalStore } from "../../core/storage/localStore.js";

const WATCH_PROGRESS_KEY = "watchProgressItems";
const MAX_REASONABLE_PROGRESS_DURATION_MS = 24 * 60 * 60 * 1000;
const MAX_PROGRESS_ITEMS = 5000;

function normalizeProgress(progress = {}, profileId = 1) {
  const updatedAt = Number(progress.updatedAt || Date.now());
  const season = progress.season == null ? null : Number(progress.season);
  const episode = progress.episode == null ? null : Number(progress.episode);
  const normalizedProfileId = String(progress.profileId || profileId || "1");
  const contentId = String(progress.contentId || "").trim();
  const rawVideoId = progress.videoId == null ? null : String(progress.videoId).trim();
  const rawDurationMs = normalizeDurationMs(progress.durationMs);
  const rawPositionMs = normalizePositionMs(progress.positionMs, rawDurationMs);
  const { positionMs, durationMs } = normalizeInflatedMilliseconds(rawPositionMs, rawDurationMs);
  return {
    ...progress,
    ...progressMetadata(progress),
    profileId: normalizedProfileId,
    contentId,
    contentType: String(progress.contentType || "movie").trim() || "movie",
    videoId: rawVideoId && rawVideoId !== contentId ? rawVideoId : null,
    season: Number.isFinite(season) ? season : null,
    episode: Number.isFinite(episode) ? episode : null,
    positionMs,
    durationMs,
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now()
  };
}

function normalizeDurationMs(value) {
  const durationMs = Number(value || 0);
  return Number.isFinite(durationMs) && durationMs > 0 ? Math.trunc(durationMs) : 0;
}

function normalizePositionMs(value, durationMs = 0) {
  const positionMs = Number(value || 0);
  if (!Number.isFinite(positionMs) || positionMs <= 0) {
    return 0;
  }
  const normalizedPosition = Math.trunc(positionMs);
  const normalizedDuration = Number(durationMs || 0);
  if (
    Number.isFinite(normalizedDuration) &&
    normalizedDuration > 0 &&
    normalizedPosition > normalizedDuration &&
    normalizedPosition / 1000 <= normalizedDuration
  ) {
    return Math.trunc(normalizedPosition / 1000);
  }
  return normalizedPosition;
}

function normalizeInflatedMilliseconds(positionMs = 0, durationMs = 0) {
  const normalizedPosition = Number(positionMs || 0);
  const normalizedDuration = Number(durationMs || 0);
  if (
    Number.isFinite(normalizedDuration) &&
    normalizedDuration > MAX_REASONABLE_PROGRESS_DURATION_MS &&
    normalizedDuration / 1000 <= MAX_REASONABLE_PROGRESS_DURATION_MS
  ) {
    return {
      positionMs:
        Number.isFinite(normalizedPosition) && normalizedPosition > 0
          ? Math.trunc(normalizedPosition / 1000)
          : 0,
      durationMs: Math.trunc(normalizedDuration / 1000)
    };
  }
  return {
    positionMs:
      Number.isFinite(normalizedPosition) && normalizedPosition > 0
        ? Math.trunc(normalizedPosition)
        : 0,
    durationMs:
      Number.isFinite(normalizedDuration) && normalizedDuration > 0
        ? Math.trunc(normalizedDuration)
        : 0
  };
}

function progressKey(progress = {}) {
  const profileId = String(progress.profileId || "1").trim() || "1";
  const contentId = String(progress.contentId || "").trim();
  const season = progress.season == null ? "" : String(Number(progress.season));
  const episode = progress.episode == null ? "" : String(Number(progress.episode));
  const itemKey =
    season !== "" && episode !== "" ? `${contentId}_s${season}e${episode}` : contentId;
  return `${profileId}::${itemKey}`;
}

function dedupeAndSort(items = []) {
  const byKey = new Map();
  (items || []).forEach((raw) => {
    const item = normalizeProgress(raw);
    if (!item.contentId) {
      return;
    }
    const key = progressKey(item);
    const existing = byKey.get(key);
    if (!existing || Number(item.updatedAt || 0) > Number(existing.updatedAt || 0)) {
      byKey.set(key, item);
    }
  });
  return Array.from(byKey.values()).sort(
    (left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0)
  );
}

function insertSortedByUpdatedAtDesc(items, item) {
  const updatedAt = Number(item?.updatedAt || 0);
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (Number(items[mid]?.updatedAt || 0) > updatedAt) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  items.splice(low, 0, item);
}

function mergeSortedByUpdatedAtDesc(left = [], right = []) {
  const merged = [];
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    const leftItem = left[leftIndex];
    const rightItem = right[rightIndex];
    if (Number(leftItem?.updatedAt || 0) > Number(rightItem?.updatedAt || 0)) {
      merged.push(leftItem);
      leftIndex += 1;
    } else {
      merged.push(rightItem);
      rightIndex += 1;
    }
  }
  while (leftIndex < left.length) {
    merged.push(left[leftIndex]);
    leftIndex += 1;
  }
  while (rightIndex < right.length) {
    merged.push(right[rightIndex]);
    rightIndex += 1;
  }
  return merged;
}

let listAllCacheRaw = null;
let listAllCacheValue = null;
const profileListCache = new Map();

function readStoredProgressRaw() {
  try {
    return localStorage.getItem(WATCH_PROGRESS_KEY);
  } catch (_) {
    return null;
  }
}

function resetCaches(items = []) {
  listAllCacheValue = items;
  profileListCache.clear();
}

function loadProgressItems() {
  const raw = readStoredProgressRaw();
  if (raw === listAllCacheRaw && Array.isArray(listAllCacheValue)) {
    return listAllCacheValue;
  }

  let parsed = [];
  if (raw !== null) {
    try {
      parsed = JSON.parse(raw);
    } catch (_) {
      parsed = [];
    }
  }

  const items = dedupeAndSort(Array.isArray(parsed) ? parsed : []);
  listAllCacheRaw = raw;
  resetCaches(items);
  return items;
}

function persistProgressItems(items) {
  try {
    const raw = JSON.stringify(items);
    LocalStore.setRaw(WATCH_PROGRESS_KEY, raw);
    listAllCacheRaw = raw;
  } catch (_) {
    // Fall back to the normal setter if serialization fails; the cache will
    // re-read on the next load.
    LocalStore.set(WATCH_PROGRESS_KEY, items);
    listAllCacheRaw = readStoredProgressRaw();
  }
  resetCaches(items);
}

function keepEpisodeMetadata(next, previous) {
  if (!next.traktEpisodeId && previous.traktEpisodeId)
    next.traktEpisodeId = previous.traktEpisodeId;
  if (!next.addonBaseUrl && previous.addonBaseUrl) next.addonBaseUrl = previous.addonBaseUrl;
}

function normalizedBatch(progressList = [], profileId) {
  return dedupeAndSort(
    (Array.isArray(progressList) ? progressList : [])
      .map((progress) => normalizeProgress(progress, profileId))
      .filter((progress) => Boolean(progress.contentId))
  );
}

export const WatchProgressStore = {
  listAll() {
    return loadProgressItems();
  },

  listForProfile(profileId) {
    const pid = String(profileId || "1");
    const cached = profileListCache.get(pid);
    if (cached) {
      return cached;
    }
    const items = this.listAll().filter((item) => String(item.profileId || "1") === pid);
    profileListCache.set(pid, items);
    return items;
  },

  upsert(progress, profileId) {
    const pid = String(profileId || "1");
    const normalized = normalizeProgress(progress, pid);
    if (!normalized.contentId) {
      return;
    }
    const items = this.listAll();
    const key = progressKey(normalized);
    const existingIndex = items.findIndex((item) => progressKey(item) === key);
    const next = items.slice();
    if (existingIndex >= 0) {
      keepEpisodeMetadata(normalized, items[existingIndex]);
      next.splice(existingIndex, 1);
    }
    insertSortedByUpdatedAtDesc(next, normalized);
    if (next.length > MAX_PROGRESS_ITEMS) {
      next.length = MAX_PROGRESS_ITEMS;
    }
    persistProgressItems(next);
  },

  upsertMany(progressList, profileId) {
    const pid = String(profileId || "1");
    const incoming = normalizedBatch(progressList, pid);
    if (!incoming.length) {
      return;
    }
    const incomingByKey = new Map(incoming.map((item) => [progressKey(item), item]));
    const kept = this.listAll().filter((item) => {
      if (String(item.profileId || "1") !== pid) return true;
      const replacement = incomingByKey.get(progressKey(item));
      if (!replacement) return true;
      keepEpisodeMetadata(replacement, item);
      return false;
    });
    const next = mergeSortedByUpdatedAtDesc(kept, Array.from(incomingByKey.values())).slice(
      0,
      MAX_PROGRESS_ITEMS
    );
    persistProgressItems(next);
  },

  findByContentId(contentId, profileId) {
    const wanted = String(contentId || "").trim();
    return this.listForProfile(profileId).find((item) => item.contentId === wanted) || null;
  },

  remove(contentId, videoId = null, profileId) {
    const wantedContentId = String(contentId || "").trim();
    const wantedVideoId = videoId == null ? null : String(videoId);
    const pid = String(profileId || "1");
    const next = this.listAll().filter((item) => {
      if (String(item.profileId || "1") !== pid) {
        return true;
      }
      if (item.contentId !== wantedContentId) {
        return true;
      }
      if (wantedVideoId == null) {
        return false;
      }
      return String(item.videoId || "") !== wantedVideoId;
    });
    persistProgressItems(next);
  },

  replaceForProfile(profileId, items = []) {
    const pid = String(profileId || "1");
    const keepOtherProfiles = this.listAll().filter(
      (item) => String(item.profileId || "1") !== pid
    );
    const incoming = normalizedBatch(items, pid);
    const next = mergeSortedByUpdatedAtDesc(keepOtherProfiles, incoming).slice(
      0,
      MAX_PROGRESS_ITEMS
    );
    persistProgressItems(next);
  }
};
