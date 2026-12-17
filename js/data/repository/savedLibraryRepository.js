import { AddonEventDispatcher, AddonLibraryAction } from "./addonEventDispatcher.js";
import { SavedLibraryStore } from "../local/savedLibraryStore.js";
import { ProfileManager } from "../../core/profile/profileManager.js";
import { getSyncBackoffRemainingMs } from "../../core/sync/syncBackoffPolicy.js";
import { registerSessionTeardownHandler } from "../../core/auth/sessionLifecycle.js";
import { invalidateLibraryBadgeIndex } from "../../core/tracking/libraryBadgeIndex.js";
import { notifyLibraryStatusInputsChanged } from "../../core/library/libraryStatusSignals.js";
import {
  fullyWatchedSeriesIdsFrom,
  initialLibraryStatus,
  isSeriesLikeLibraryType
} from "../../core/library/libraryStatusRules.js";
import { resolveFullyWatchedSeriesIds } from "../../core/library/libraryStatusAutomation.js";
import { WatchProgressStore } from "../local/watchProgressStore.js";
import { WatchedItemsStore } from "../local/watchedItemsStore.js";

function activeProfileId() {
  return String(ProfileManager.getActiveProfileId() || "1");
}

// Android LibraryRepositoryImpl.initialStatus: a new item starts from its watch history.
async function withInitialStatus(item, profileId) {
  if (item?.status || SavedLibraryStore.findByContentId(item?.contentId, profileId)) return item;
  const watched = WatchedItemsStore.listForProfile(profileId);
  const fullyWatchedSeriesIds = isSeriesLikeLibraryType(item?.contentType || item?.type)
    ? await resolveFullyWatchedSeriesIds([item], watched).catch(() =>
        fullyWatchedSeriesIdsFrom(watched)
      )
    : fullyWatchedSeriesIdsFrom(watched);
  const status = initialLibraryStatus(
    { contentId: item.contentId, contentType: String(item.contentType || item.type || "movie") },
    WatchProgressStore.listForProfile(profileId),
    watched,
    fullyWatchedSeriesIds
  );
  return { ...item, status, statusUpdatedAt: Date.now() };
}

let savedLibrarySyncTimers = null;
const savedLibrarySyncInFlightByProfile = new Map();
let savedLibrarySyncGeneration = 0;

function queueSavedLibraryCloudSync(profileId = activeProfileId(), delayMs = 500) {
  const profileKey = String(profileId || "1");
  const generation = savedLibrarySyncGeneration;
  if (savedLibrarySyncTimers) {
    const existingTimer = savedLibrarySyncTimers.get(profileKey);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
  }
  if (!savedLibrarySyncTimers) {
    savedLibrarySyncTimers = new Map();
  }
  const timerId = setTimeout(() => {
    if (generation !== savedLibrarySyncGeneration) {
      return;
    }
    savedLibrarySyncTimers.delete(profileKey);
    const runPush = async () => {
      if (generation !== savedLibrarySyncGeneration) {
        return;
      }
      const inFlight = savedLibrarySyncInFlightByProfile.get(profileKey);
      if (inFlight) {
        await inFlight.catch(() => false);
      }
      if (generation !== savedLibrarySyncGeneration) {
        return;
      }
      const pushPromise = import("../../core/profile/savedLibrarySyncService.js")
        .then(({ SavedLibrarySyncService }) => SavedLibrarySyncService.push(profileId))
        .catch((error) => {
          console.warn("Saved library cloud sync enqueue failed", error);
          return false;
        })
        .finally(() => {
          if (savedLibrarySyncInFlightByProfile.get(profileKey) === pushPromise) {
            savedLibrarySyncInFlightByProfile.delete(profileKey);
          }
        });
      savedLibrarySyncInFlightByProfile.set(profileKey, pushPromise);
      const didPush = await pushPromise;
      if (generation !== savedLibrarySyncGeneration) {
        return;
      }
      if (!didPush) {
        const retryDelayMs = getSyncBackoffRemainingMs();
        if (retryDelayMs > 0) {
          queueSavedLibraryCloudSync(profileId, Math.max(5000, retryDelayMs));
        }
      }
    };
    void runPush();
  }, delayMs);
  savedLibrarySyncTimers.set(profileKey, timerId);
}

function stopSavedLibraryCloudSync({ waitForInFlight = true } = {}) {
  const pending = waitForInFlight ? [...savedLibrarySyncInFlightByProfile.values()] : [];
  savedLibrarySyncGeneration += 1;
  savedLibrarySyncTimers?.forEach((timerId) => clearTimeout(timerId));
  savedLibrarySyncTimers?.clear();
  savedLibrarySyncInFlightByProfile.clear();
  if (!waitForInFlight || pending.length === 0) {
    return Promise.resolve(true);
  }
  return Promise.allSettled(pending).then(() => true);
}

registerSessionTeardownHandler?.(({ waitForInFlight = true } = {}) =>
  stopSavedLibraryCloudSync({ waitForInFlight })
);

class SavedLibraryRepository {
  async getAll(limit = 200, profileId = activeProfileId()) {
    return SavedLibraryStore.listForProfile(profileId).slice(0, limit);
  }

  async isSaved(contentId, profileId = activeProfileId()) {
    return Boolean(SavedLibraryStore.findByContentId(contentId, profileId));
  }

  getSyncState(profileId = activeProfileId()) {
    return SavedLibraryStore.getSyncState(profileId);
  }

  hasPendingChanges(profileId = activeProfileId()) {
    return SavedLibraryStore.hasPendingChanges(profileId);
  }

  markAllPending(profileId = activeProfileId()) {
    return SavedLibraryStore.markAllPending(profileId);
  }

  async getItem(contentId, profileId = activeProfileId(), contentType = null) {
    const wanted = String(contentId || "").trim();
    if (contentType) {
      const exact = SavedLibraryStore.listForProfile(profileId).find(
        (item) =>
          item.contentId === wanted &&
          String(item.contentType || "movie").toLowerCase() ===
            String(contentType).toLowerCase()
      );
      if (exact) return exact;
    }
    return SavedLibraryStore.findByContentId(wanted, profileId);
  }

  // Android LibraryRepository.applyLocalStatus/applyAutomaticStatusChanges.
  async setStatus(contentId, status, profileId = activeProfileId(), options = {}) {
    const pid = String(profileId || activeProfileId());
    const wantedId = String(contentId || "").trim();
    const contentType = options?.contentType || null;
    const existing = contentType
      ? SavedLibraryStore.listForProfile(pid).find(
          (item) =>
            item.contentId === wantedId &&
            String(item.contentType || "movie").toLowerCase() ===
              String(contentType).toLowerCase()
        )
      : SavedLibraryStore.findByContentId(wantedId, pid);
    if (!existing) return false;
    const changed = SavedLibraryStore.setStatus(
      wantedId,
      status,
      Math.max(Date.now(), (Number(existing.statusUpdatedAt) || 0) + 1),
      pid,
      contentType
    );
    if (changed) {
      invalidateLibraryBadgeIndex(pid);
      queueSavedLibraryCloudSync(pid);
    }
    return changed;
  }

  async applyAutomaticStatusChanges(changes = [], profileId = activeProfileId()) {
    if (!SavedLibraryStore.applyStatusChanges(changes, profileId)) return false;
    queueSavedLibraryCloudSync(profileId);
    return true;
  }

  acknowledgePush(revision, profileId = activeProfileId()) {
    return SavedLibraryStore.acknowledgePush(profileId, revision);
  }

  async save(item, profileId = activeProfileId()) {
    if (!item?.contentId) {
      return;
    }
    SavedLibraryStore.upsert(await withInitialStatus(item, profileId), profileId);
    invalidateLibraryBadgeIndex(profileId);
    notifyLibraryStatusInputsChanged(profileId);
    queueSavedLibraryCloudSync(profileId);
  }

  async remove(contentId, profileId = activeProfileId()) {
    SavedLibraryStore.remove(contentId, profileId);
    invalidateLibraryBadgeIndex(profileId);
    notifyLibraryStatusInputsChanged(profileId);
    queueSavedLibraryCloudSync(profileId);
  }

  async toggle(item, profileId = activeProfileId()) {
    if (!item?.contentId) {
      return false;
    }
    const exists = SavedLibraryStore.findByContentId(item.contentId, profileId);
    const type = String(item.contentType || item.type || "movie");
    if (exists) {
      SavedLibraryStore.remove(item.contentId, profileId);
      invalidateLibraryBadgeIndex(profileId);
      notifyLibraryStatusInputsChanged(profileId);
      queueSavedLibraryCloudSync(profileId);
      // Android: a user toggle tells the Stremio add-ons that declare "library".
      AddonEventDispatcher.library(type, item.contentId, AddonLibraryAction.LIBRARY_REMOVE);
      return false;
    }
    SavedLibraryStore.upsert(await withInitialStatus(item, profileId), profileId);
    invalidateLibraryBadgeIndex(profileId);
    notifyLibraryStatusInputsChanged(profileId);
    queueSavedLibraryCloudSync(profileId);
    AddonEventDispatcher.library(type, item.contentId, AddonLibraryAction.LIBRARY_ADD);
    return true;
  }

  async replaceAll(items, profileId = activeProfileId()) {
    SavedLibraryStore.replaceForProfile(profileId, items || []);
    invalidateLibraryBadgeIndex(profileId);
    notifyLibraryStatusInputsChanged(profileId);
  }
}

export const savedLibraryRepository = new SavedLibraryRepository();
