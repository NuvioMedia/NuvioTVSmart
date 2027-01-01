import { ProfileManager } from "../profile/profileManager.js";
import { StartupSyncService, notifySyncPullCompleted } from "../profile/startupSyncService.js";
import {
  TraktSettingsStore,
  WatchProgressSource,
  TraktLibrarySourceMode
} from "../../data/local/traktSettingsStore.js";
import { watchProgressRepository } from "../../data/repository/watchProgressRepository.js";
import { libraryRepository } from "../../data/repository/libraryRepository.js";
import { invalidateLibraryBadgeIndex } from "./libraryBadgeIndex.js";

const revisions = { progress: 0, library: 0 };

// Save synchronously so the choice is visible even if the provider is offline.
export async function changeTrackingSource(surface, source) {
  const progress = surface === "progress";
  const allowed = progress ? WatchProgressSource : TraktLibrarySourceMode;
  if (!(surface in revisions) || !Object.values(allowed).includes(source)) return false;
  const previous = TraktSettingsStore.get()[progress ? "watchProgressSource" : "librarySourceMode"];
  if (progress) TraktSettingsStore.setWatchProgressSource(source);
  else TraktSettingsStore.setLibrarySourceMode(source);
  return previous === source || refreshTrackingSource(surface, source);
}

// Connecting or disconnecting a provider can restore or leave its sources on its own.
export async function followTrackingSources(action) {
  const revision = ProfileManager.getActiveProfileRevision();
  const before = TraktSettingsStore.get();
  const result = await action();
  if (revision !== ProfileManager.getActiveProfileRevision()) return result;
  const after = TraktSettingsStore.get();
  if (before.watchProgressSource !== after.watchProgressSource)
    void refreshTrackingSource("progress", after.watchProgressSource);
  if (before.librarySourceMode !== after.librarySourceMode)
    void refreshTrackingSource("library", after.librarySourceMode);
  return result;
}

// A source change must never pull the previous profile settings back from the cloud.
async function refreshTrackingSource(surface, source) {
  const progress = surface === "progress";
  const profileId = ProfileManager.getActiveProfileId();
  const profileRevision = ProfileManager.getActiveProfileRevision();
  const revision = ++revisions[surface];
  const field = progress ? "watchProgressSource" : "librarySourceMode";
  const current = () =>
    revision === revisions[surface] &&
    profileRevision === ProfileManager.getActiveProfileRevision() &&
    profileId === ProfileManager.getActiveProfileId() &&
    TraktSettingsStore.getForProfile(profileId)[field] === source;
  if (!progress) invalidateLibraryBadgeIndex(profileId);
  try {
    if (progress && source === WatchProgressSource.NUVIO_SYNC) {
      // A periodic pull started under a different provider may have skipped this profile.
      if (StartupSyncService.watchStateInFlightPromise) {
        await StartupSyncService.watchStateInFlightPromise.catch(() => false);
      }
      if (!current()) return false;
      await StartupSyncService.requestWatchStateSyncNow();
    } else if (progress) {
      await watchProgressRepository.refreshSelectedProvider();
    } else if (source === TraktLibrarySourceMode.LOCAL) {
      await StartupSyncService.requestLibrarySyncNow();
    } else {
      await libraryRepository.refreshNow();
    }
  } catch (_) {
    return false;
  } finally {
    if (current()) {
      if (!progress) invalidateLibraryBadgeIndex(profileId);
      notifySyncPullCompleted({
        profileId,
        includeProfileScoped: true,
        changedHomeInputs: true,
        source: "tracking-source",
        completedAt: Date.now()
      });
    }
  }
  return current();
}
