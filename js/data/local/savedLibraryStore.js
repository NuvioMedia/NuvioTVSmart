import { LocalStore } from "../../core/storage/localStore.js";
import {
  effectiveLibraryStatus,
  libraryStatusFromWire,
  withNewerStatusFrom,
  withPreservedLocalStatus
} from "../../core/library/libraryStatusRules.js";

const SAVED_LIBRARY_KEY = "savedLibraryItems";
// Mirrors Android's pending upsert/delete keys: a cloud snapshot must never
// discard a bookmark whose push has not reached the server yet.
const PENDING_SYNC_KEY = "savedLibraryPendingSync";

function normalizeItem(item = {}, profileId = 1) {
  const updatedAt = Number(item.updatedAt || item.addedAt || Date.now());
  const status = libraryStatusFromWire(item.status);
  const statusUpdatedAt = Number(item.statusUpdatedAt) || 0;
  return {
    ...item,
    status,
    statusUpdatedAt: status ? statusUpdatedAt : 0,
    profileId: String(item.profileId || profileId || "1"),
    contentId: String(item.contentId || item.itemId || item.id || ""),
    contentType: String(item.contentType || item.itemType || item.type || "movie"),
    title: String(item.title || item.name || item.contentId || item.itemId || "Untitled"),
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now()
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
    // Android LibrarySyncReducer.upsertLocal: keep the stored status when the
    // caller has none, otherwise stamp the effective one (Plan to Watch) now.
    const contentId = String(item?.contentId || item?.itemId || item?.id || "").trim();
    const contentType = String(item?.contentType || item?.itemType || item?.type || "movie")
      .trim()
      .toLowerCase();
    const existing =
      this.listForProfile(pid).find(
        (entry) =>
          String(entry.contentId || "").trim() === contentId &&
          String(entry.contentType || "movie")
            .trim()
            .toLowerCase() === contentType
      ) || null;
    let status = libraryStatusFromWire(item?.status);
    let statusUpdatedAt = Number(item?.statusUpdatedAt) || 0;
    if (!status && existing?.status) {
      status = existing.status;
      statusUpdatedAt = Number(existing.statusUpdatedAt) || 0;
    } else if (!status || !statusUpdatedAt) {
      status = effectiveLibraryStatus({ status });
      statusUpdatedAt = Date.now();
    }
    const normalized = normalizeItem(
      {
        ...item,
        status,
        statusUpdatedAt,
        // Android queues the local change until the remote push acknowledges it.
        pendingUpsert: true,
        updatedAt: item.updatedAt || Date.now()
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

  // Android LibrarySyncReducer.setStatusLocal: only a newer, different status
  // changes the item, and it is queued for the next push.
  setStatus(contentId, status, statusUpdatedAt, profileId, contentType = null) {
    const change = { contentId, status, statusUpdatedAt };
    if (contentType) change.contentType = contentType;
    return this.applyStatusChanges([change], profileId);
  },

  applyStatusChanges(changes = [], profileId) {
    const pid = String(profileId || "1");
    const byId = new Map();
    const byTypeId = new Map();
    (Array.isArray(changes) ? changes : []).forEach((change) => {
      const status = libraryStatusFromWire(change?.status);
      const id = String(change?.contentId || "").trim();
      if (!status || !id) return;
      const entry = { status, statusUpdatedAt: Number(change.statusUpdatedAt) || 0 };
      const type = String(change?.contentType || "")
        .trim()
        .toLowerCase();
      if (type) byTypeId.set(`${type}::${id}`, entry);
      else byId.set(id, entry);
    });
    if (!byId.size && !byTypeId.size) return false;
    let changed = false;
    const next = this.listAll().map((item) => {
      if (String(item.profileId || "1") !== pid) return item;
      const itemType = String(item.contentType || "movie")
        .trim()
        .toLowerCase();
      const change = byTypeId.get(`${itemType}::${item.contentId}`) || byId.get(item.contentId);
      if (
        !change ||
        item.status === change.status ||
        change.statusUpdatedAt <= (Number(item.statusUpdatedAt) || 0)
      ) {
        return item;
      }
      changed = true;
      return {
        ...item,
        status: change.status,
        statusUpdatedAt: change.statusUpdatedAt,
        pendingUpsert: true
      };
    });
    if (!changed) return false;
    writeSavedLibraryItems(next);
    updateProfilePendingState(pid, (pending) => {
      pending.revision += 1;
    });
    return true;
  },

  findByContentId(contentId, profileId) {
    const wanted = String(contentId || "").trim();
    return this.listForProfile(profileId).find((item) => item.contentId === wanted) || null;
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

  markAllPending(profileId) {
    const pid = String(profileId || "1");
    let changed = false;
    const next = this.listAll().map((item) => {
      if (String(item.profileId || "1") !== pid || item.pendingUpsert === true) return item;
      changed = true;
      return { ...item, pendingUpsert: true };
    });
    if (!changed) return false;
    writeSavedLibraryItems(next);
    updateProfilePendingState(pid, (pending) => {
      pending.revision += 1;
    });
    return true;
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
    const keepOtherProfiles = localItems.filter((item) => String(item.profileId || "1") !== pid);
    const pending = getProfilePendingState(readPendingSyncState(), pid);
    const pendingDeletes = new Set(pending.deletes);
    const localByKey = new Map(
      localItems
        .filter((item) => String(item.profileId || "1") === pid)
        .map((item) => [savedLibraryItemKey(item), item])
    );
    const byKey = new Map();
    (Array.isArray(items) ? items : []).forEach((raw) => {
      const normalized = normalizeItem(raw, pid);
      if (!normalized.contentId) {
        return;
      }
      const key = savedLibraryItemKey(normalized);
      if (!pendingDeletes.has(pendingItemKey(normalized))) {
        const local = localByKey.get(key);
        const merged = normalizeItem(withPreservedLocalStatus(normalized, local), pid);
        // The cloud has no logo column: Android withPreservedLogo keeps the local one.
        byKey.set(key, merged.logo || !local?.logo ? merged : { ...merged, logo: local.logo });
      }
    });
    // Android's applySnapshot: keep local items the remote snapshot does not
    // contain yet, but only while their push is still pending.
    localItems.forEach((item) => {
      if (String(item.profileId || "1") !== pid || item.pendingUpsert !== true) {
        return;
      }
      if (pendingDeletes.has(pendingItemKey(item))) {
        return;
      }
      const key = savedLibraryItemKey(item);
      byKey.set(key, withNewerStatusFrom(item, byKey.get(key)));
    });
    writeSavedLibraryItems(dedupeAndSort([...byKey.values(), ...keepOtherProfiles]).slice(0, 1000));
  }
};
