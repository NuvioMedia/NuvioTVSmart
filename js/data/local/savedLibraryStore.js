import { LocalStore } from "../../core/storage/localStore.js";
import {
  LIBRARY_STATUS,
  normalizeLibraryStatus
} from "../../core/tracking/libraryStatus.js";

const SAVED_LIBRARY_KEY = "savedLibraryItems";
// Mirrors Android's pending upsert/delete keys: a cloud snapshot must never
// discard a bookmark whose push has not reached the server yet.
const PENDING_SYNC_KEY = "savedLibraryPendingSync";

function normalizeItem(item = {}, profileId = 1) {
  const updatedAt = Number(item.updatedAt || item.addedAt || Date.now());
  const status = normalizeLibraryStatus(item.status);
  const rawStatusUpdatedAt = Number(item.statusUpdatedAt ?? item.status_updated_at ?? 0);
  const statusUpdatedAt =
    Number.isFinite(rawStatusUpdatedAt) && rawStatusUpdatedAt > 0
      ? Math.trunc(rawStatusUpdatedAt)
      : 0;
  return {
    ...item,
    profileId: String(item.profileId || profileId || "1"),
    contentId: String(item.contentId || item.itemId || item.id || ""),
    contentType: String(item.contentType || item.itemType || item.type || "movie"),
    title: String(item.title || item.name || item.contentId || item.itemId || "Untitled"),
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
    status: status || null,
    statusUpdatedAt
  };
}

function savedLibraryItemKey(item = {}) {
  const profileId = String(item.profileId || "1").trim() || "1";
  const contentType =
    String(item.contentType || "movie")
      .trim()
      .toLowerCase() || "movie";
  const contentId = String(item.contentId || "").trim();
  return `${profileId}::${contentType}::${contentId}`;
}

function pendingItemKey(item = {}) {
  const contentType =
    String(item.contentType || "movie")
      .trim()
      .toLowerCase() || "movie";
  return `${contentType}::${String(item.contentId || "").trim()}`;
}

function readPendingSyncState() {
  const stored = LocalStore.get(PENDING_SYNC_KEY, {});
  return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
}

function writePendingSyncState(state) {
  LocalStore.set(PENDING_SYNC_KEY, state);
}

function getProfilePendingState(state, profileId) {
  const entry = state[String(profileId || "1")];
  return {
    revision: Number(entry?.revision) || 0,
    deletes: Array.isArray(entry?.deletes)
      ? entry.deletes.filter((key) => typeof key === "string" && key)
      : []
  };
}

function updateProfilePendingState(profileId, mutate) {
  const pid = String(profileId || "1");
  const state = readPendingSyncState();
  const next = getProfilePendingState(state, pid);
  mutate(next);
  state[pid] = next;
  writePendingSyncState(state);
  return next;
}

function dedupeAndSort(items = []) {
  const byKey = new Map();
  (items || []).forEach((raw) => {
    const normalized = normalizeItem(raw, raw?.profileId);
    if (!normalized.contentId) {
      return;
    }
    const key = savedLibraryItemKey(normalized);
    const existing = byKey.get(key);
    if (!existing || Number(normalized.updatedAt || 0) >= Number(existing.updatedAt || 0)) {
      byKey.set(key, normalized);
    }
  });
  return Array.from(byKey.values()).sort(
    (left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0)
  );
}

// Library checks and detail lookups read this list repeatedly. Memoize the
// normalized snapshot on the exact stored string so unchanged reads skip the
// parse and sort; any write changes the string and invalidates it.
let listAllCacheRaw = null;
let listAllCacheValue = null;

function readSavedLibraryRaw() {
  try {
    return localStorage.getItem(SAVED_LIBRARY_KEY);
  } catch (_) {
    return undefined;
  }
}

function loadSavedLibraryItems() {
  const raw = readSavedLibraryRaw();
  if (raw !== undefined && raw === listAllCacheRaw && Array.isArray(listAllCacheValue)) {
    return listAllCacheValue;
  }

  let stored = [];
  if (raw === undefined) {
    stored = LocalStore.get(SAVED_LIBRARY_KEY, []);
  } else if (raw !== null) {
    try {
      stored = JSON.parse(raw);
    } catch (_) {
      stored = [];
    }
  }

  const items = dedupeAndSort(Array.isArray(stored) ? stored : []);
  if (raw !== undefined) {
    listAllCacheRaw = raw;
    listAllCacheValue = items;
  }
  return items;
}

function writeSavedLibraryItems(items) {
  LocalStore.set(SAVED_LIBRARY_KEY, items);
  listAllCacheRaw = null;
  listAllCacheValue = null;
}

export const SavedLibraryStore = {
  listAll() {
    return loadSavedLibraryItems();
  },

  list() {
    return this.listAll();
  },

  listForProfile(profileId) {
    const pid = String(profileId || "1");
    return this.listAll().filter((item) => String(item.profileId || "1") === pid);
  },

  upsert(item, profileId) {
    const pid = String(profileId || "1");
    const contentId = String(item?.contentId || item?.itemId || item?.id || "").trim();
    const contentType = String(
      item?.contentType || item?.itemType || item?.type || "movie"
    ).trim();
    const existing =
      this.findByContent(contentId, contentType, pid) || this.findByContentId(contentId, pid);
    const now = Date.now();
    const incomingStatus = normalizeLibraryStatus(item?.status);
    const rawStatusUpdatedAt = Number(item?.statusUpdatedAt ?? item?.status_updated_at ?? 0);
    const incomingStatusUpdatedAt =
      Number.isFinite(rawStatusUpdatedAt) && rawStatusUpdatedAt > 0
        ? Math.trunc(rawStatusUpdatedAt)
        : 0;
    let status = null;
    let statusUpdatedAt = 0;
    if (incomingStatus == null && existing) {
      status = normalizeLibraryStatus(existing.status);
      statusUpdatedAt = Number(existing.statusUpdatedAt || 0) || 0;
    } else if (incomingStatus == null || incomingStatusUpdatedAt <= 0) {
      status = incomingStatus || LIBRARY_STATUS.PLAN_TO_WATCH;
      statusUpdatedAt = now;
    } else {
      status = incomingStatus;
      statusUpdatedAt = incomingStatusUpdatedAt;
    }
    const normalized = normalizeItem(
      {
        ...item,
        status,
        statusUpdatedAt,
        // Android queues the local change until the remote push acknowledges it.
        pendingUpsert: true,
        updatedAt: item.updatedAt || now
      },
      pid
    );
    if (!normalized.contentId) {
      return;
    }
    const key = savedLibraryItemKey(normalized);
    const items = this.listAll();
    const next = [normalized, ...items.filter((entry) => savedLibraryItemKey(entry) !== key)].slice(
      0,
      1000
    );
    writeSavedLibraryItems(dedupeAndSort(next));
    const pendingKey = pendingItemKey(normalized);
    updateProfilePendingState(pid, (pending) => {
      pending.revision += 1;
      pending.deletes = pending.deletes.filter((entry) => entry !== pendingKey);
    });
  },

  findByContentId(contentId, profileId) {
    const wanted = String(contentId || "").trim();
    return this.listForProfile(profileId).find((item) => item.contentId === wanted) || null;
  },

  findByContent(contentId, contentType, profileId) {
    const wanted = String(contentId || "").trim();
    const wantedType = String(contentType || "")
      .trim()
      .toLowerCase();
    if (!wanted || !wantedType) {
      return null;
    }
    return (
      this.listForProfile(profileId).find(
        (item) =>
          item.contentId === wanted &&
          String(item.contentType || "movie")
            .trim()
            .toLowerCase() === wantedType
      ) || null
    );
  },

  updateStatus(contentId, status, options = {}) {
    const pid = String(options.profileId ?? "1");
    const normalizedStatus = normalizeLibraryStatus(status);
    if (!normalizedStatus) {
      return false;
    }
    const existing = options.contentType
      ? this.findByContent(contentId, options.contentType, pid)
      : this.findByContentId(contentId, pid);
    if (!existing) {
      return false;
    }
    const existingStatus = normalizeLibraryStatus(existing.status);
    const existingStatusUpdatedAt = Number(existing.statusUpdatedAt || 0) || 0;
    const requestedAt = Number(options.statusUpdatedAt ?? Date.now());
    const statusUpdatedAt =
      Number.isFinite(requestedAt) && requestedAt > 0 ? Math.trunc(requestedAt) : Date.now();
    if (existingStatus === normalizedStatus || statusUpdatedAt <= existingStatusUpdatedAt) {
      return false;
    }
    const updated = normalizeItem(
      {
        ...existing,
        status: normalizedStatus,
        statusUpdatedAt,
        pendingUpsert: true
      },
      pid
    );
    const key = savedLibraryItemKey(updated);
    const items = this.listAll();
    writeSavedLibraryItems(
      dedupeAndSort([updated, ...items.filter((entry) => savedLibraryItemKey(entry) !== key)])
    );
    updateProfilePendingState(pid, (pending) => {
      pending.revision += 1;
      pending.deletes = pending.deletes.filter((entry) => entry !== pendingItemKey(updated));
    });
    return true;
  },

  applyStatusChanges(changes = [], profileId = "1") {
    const list = Array.isArray(changes) ? changes : [];
    if (!list.length) {
      return false;
    }
    const pid = String(profileId || "1");
    const apply = (raw) => {
      const item = normalizeItem(raw, raw.profileId);
      if (String(item.profileId || "1") !== pid) {
        return raw;
      }
      const change = list.find(
        (candidate) =>
          String(candidate?.contentId || "").trim() === item.contentId &&
          (!candidate?.contentType ||
            String(candidate.contentType)
              .trim()
              .toLowerCase() ===
              String(item.contentType || "movie")
                .trim()
                .toLowerCase())
      );
      if (!change) {
        return raw;
      }
      const status = normalizeLibraryStatus(change.status);
      const statusUpdatedAt = Number(change.statusUpdatedAt || 0) || 0;
      if (
        !status ||
        statusUpdatedAt <= 0 ||
        item.status === status ||
        statusUpdatedAt <= Number(item.statusUpdatedAt || 0)
      ) {
        return raw;
      }
      return {
        ...item,
        status,
        statusUpdatedAt,
        pendingUpsert: true
      };
    };
    const items = this.listAll();
    let changed = false;
    const next = items.map((item) => {
      const updated = apply(item);
      if (updated !== item) {
        changed = true;
      }
      return updated;
    });
    if (!changed) {
      return false;
    }
    writeSavedLibraryItems(dedupeAndSort(next));
    updateProfilePendingState(pid, (pending) => {
      pending.revision += 1;
    });
    return true;
  },

  remove(contentId, profileId) {
    const pid = String(profileId || "1");
    const wanted = String(contentId || "").trim();
    const removed = [];
    const next = this.listAll().filter((item) => {
      const matches = String(item.profileId || "1") === pid && item.contentId === wanted;
      if (matches) {
        removed.push(item);
      }
      return !matches;
    });
    writeSavedLibraryItems(next);
    if (!removed.length) {
      return;
    }
    updateProfilePendingState(pid, (pending) => {
      pending.revision += 1;
      removed.forEach((item) => {
        const key = pendingItemKey(item);
        if (!pending.deletes.includes(key)) {
          pending.deletes.push(key);
        }
      });
    });
  },

  // Snapshot of the pending state captured before a push. The revision guards
  // the acknowledgement: a bookmark saved while the request is in flight keeps
  // its pending flag and is pushed again instead of being lost.
  getSyncState(profileId) {
    const pid = String(profileId || "1");
    const state = readPendingSyncState();
    const pending = getProfilePendingState(state, pid);
    return {
      revision: pending.revision,
      pendingDeletes: pending.deletes,
      items: this.listForProfile(pid)
    };
  },

  hasPendingChanges(profileId) {
    const pid = String(profileId || "1");
    if (getProfilePendingState(readPendingSyncState(), pid).revision > 0) {
      return true;
    }
    return this.listForProfile(pid).some((item) => item.pendingUpsert === true);
  },

  acknowledgePush(profileId, revision) {
    const pid = String(profileId || "1");
    const state = readPendingSyncState();
    const pending = getProfilePendingState(state, pid);
    if (pending.revision !== Number(revision)) {
      return false;
    }
    let didClearPendingFlags = false;
    const next = this.listAll().map((item) => {
      if (String(item.profileId || "1") !== pid || item.pendingUpsert !== true) {
        return item;
      }
      didClearPendingFlags = true;
      const { pendingUpsert, ...rest } = item;
      return rest;
    });
    if (didClearPendingFlags) {
      writeSavedLibraryItems(next);
    }
    delete state[pid];
    writePendingSyncState(state);
    return true;
  },

  replaceAll(items = []) {
    writeSavedLibraryItems(dedupeAndSort(Array.isArray(items) ? items : []));
  },

  replaceForProfile(profileId, items = []) {
    const pid = String(profileId || "1");
    const localItems = this.listAll();
    const localForProfile = localItems.filter((item) => String(item.profileId || "1") === pid);
    const localByKey = new Map(
      localForProfile.map((item) => [savedLibraryItemKey(item), normalizeItem(item, pid)])
    );
    const keepOtherProfiles = localItems.filter((item) => String(item.profileId || "1") !== pid);
    const pending = getProfilePendingState(readPendingSyncState(), pid);
    const pendingDeletes = new Set(pending.deletes);
    const byKey = new Map();
    (Array.isArray(items) ? items : []).forEach((raw) => {
      const normalized = normalizeItem(raw, pid);
      if (!normalized.contentId) {
        return;
      }
      const key = savedLibraryItemKey(normalized);
      if (pendingDeletes.has(pendingItemKey(normalized))) {
        return;
      }
      const local = localByKey.get(key) || null;
      // Android withPreservedLocalFields: an older server snapshot without a
      // status must not erase a status stored locally.
      if (local && normalized.status == null && local.status != null) {
        byKey.set(key, {
          ...normalized,
          status: normalizeLibraryStatus(local.status),
          statusUpdatedAt: Number(local.statusUpdatedAt || 0) || 0
        });
        return;
      }
      byKey.set(key, normalized);
    });
    // Android's applySnapshot: keep local items the remote snapshot does not
    // contain yet, but only while their push is still pending. When the remote
    // snapshot has a newer status for the same title, take that status.
    localForProfile.forEach((item) => {
      if (item.pendingUpsert !== true) {
        return;
      }
      if (pendingDeletes.has(pendingItemKey(item))) {
        return;
      }
      const key = savedLibraryItemKey(item);
      const remote = byKey.get(key) || null;
      let preserved = normalizeItem(item, pid);
      if (
        remote &&
        remote.status != null &&
        Number(remote.statusUpdatedAt || 0) > Number(preserved.statusUpdatedAt || 0)
      ) {
        preserved = {
          ...preserved,
          status: normalizeLibraryStatus(remote.status),
          statusUpdatedAt: Number(remote.statusUpdatedAt || 0) || 0
        };
      }
      byKey.set(key, preserved);
    });
    writeSavedLibraryItems(dedupeAndSort([...byKey.values(), ...keepOtherProfiles]).slice(0, 1000));
  }
};
