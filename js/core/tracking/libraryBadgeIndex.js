// Android LocalLibraryMembershipLookup: catalog cards show a bookmark when the
// title is in the library. The lookup is stored per profile so every screen can
// read it synchronously during a render; the library is refreshed in the
// background and only when the badge setting is on.
import { LocalStore } from "../storage/localStore.js";
import { ProfileManager } from "../profile/profileManager.js";
import { LayoutPreferences } from "../../data/local/layoutPreferences.js";
import { readOnlyMdbListKey } from "../../data/repository/mdbListLibraryCodec.js";
import { simklStatusKey } from "./libraryEntryFilters.js";
import {
  watchedItemIdentityValues,
  watchedItemMediaType
} from "../../data/repository/watchedIdentity.js";

const KEY = "libraryBadgeIndex";
const VERSION = 1;
const REFRESH_TTL_MS = 5 * 60 * 1000;
const RETRY_MS = 60 * 1000;

let memo = { profileId: "", revision: -1, ids: new Set() };
let refreshPromise = null;
let refreshProfileId = "";
let lastAttemptAt = 0;
let indexGeneration = 0;

function activeProfileId() {
  return String(ProfileManager.getActiveProfileId() || "1");
}

function typedKey(identity, mediaType) {
  return mediaType ? `${mediaType}\u0000${identity}` : identity;
}

function readIndex(profileId = activeProfileId()) {
  const revision = LocalStore.revision(KEY);
  if (memo.profileId === profileId && memo.revision === revision) {
    return memo.ids;
  }
  const all = LocalStore.get(KEY, {});
  const bucket = all && typeof all === "object" ? all[profileId] : null;
  const ids = new Set(
    bucket?.version === VERSION && Array.isArray(bucket.ids) ? bucket.ids.map(String) : []
  );
  memo = { profileId, revision, ids };
  return ids;
}

export function libraryBadgeEnabled() {
  return LayoutPreferences.get().showLibraryBadge !== false;
}

// A render batch passes the setting it already read: every read clones the preferences.
export function isItemInLibrary(item = {}, badgeEnabled = libraryBadgeEnabled()) {
  if (!badgeEnabled) {
    return false;
  }
  const ids = readIndex();
  if (!ids.size) {
    scheduleLibraryBadgeRefresh();
    return false;
  }
  const mediaType = watchedItemMediaType(item);
  const identities = Array.from(watchedItemIdentityValues(item));
  const matches = (type) => identities.some((identity) => ids.has(typedKey(identity, type)));
  return mediaType ? matches(mediaType) : matches("movie") || matches("series");
}

function isSavedEntry(entry = {}, sourceMode = "") {
  const keys = Array.isArray(entry.listKeys) ? entry.listKeys : [];
  if (sourceMode !== "mdblist" || !keys.length) {
    return true;
  }
  return keys.some((key) => !readOnlyMdbListKey(key));
}

export async function refreshLibraryBadgeIndex({
  force = false,
  profileId: explicitProfileId = null
} = {}) {
  if (!libraryBadgeEnabled()) {
    return false;
  }
  const profileId = String(explicitProfileId ?? activeProfileId());
  if (refreshPromise && refreshProfileId === profileId) {
    return refreshPromise;
  }
  const bucket = LocalStore.get(KEY, {})?.[profileId];
  if (
    !force &&
    bucket?.version === VERSION &&
    Date.now() - Number(bucket.savedAt || 0) < REFRESH_TTL_MS
  ) {
    return false;
  }
  const profileVersion = ProfileManager.getProfileDataVersion(profileId);
  const generation = indexGeneration;
  lastAttemptAt = Date.now();
  const request = (async () => {
    try {
      const { libraryRepository } = await import("../../data/repository/libraryRepository.js");
      const sourceMode = await libraryRepository.getSourceMode();
      const items = await libraryRepository.getItems({ hydrate: false, sourceMode });
      if (
        generation !== indexGeneration ||
        ProfileManager.getActiveProfileId() !== profileId ||
        ProfileManager.getProfileDataVersion(profileId) !== profileVersion
      ) {
        return false;
      }
      const ids = new Set();
      (Array.isArray(items) ? items : []).forEach((entry) => {
        if (!isSavedEntry(entry, sourceMode)) {
          return;
        }
        if (simklStatusKey(entry) === "dropped") {
          return;
        }
        const mediaType = watchedItemMediaType(entry);
        watchedItemIdentityValues(entry).forEach((identity) =>
          ids.add(typedKey(identity, mediaType))
        );
      });
      const all = LocalStore.get(KEY, {});
      const next = all && typeof all === "object" ? { ...all } : {};
      next[profileId] = { version: VERSION, savedAt: Date.now(), ids: Array.from(ids) };
      const trimmed = Object.entries(next)
        .sort(([, left], [, right]) => Number(right?.savedAt || 0) - Number(left?.savedAt || 0))
        .slice(0, 40);
      LocalStore.set(KEY, Object.fromEntries(trimmed));
      return true;
    } catch (error) {
      console.warn("Library badge lookup failed", error);
      return false;
    }
  })();
  refreshPromise = request;
  refreshProfileId = profileId;
  request.finally(() => {
    if (refreshPromise === request) {
      refreshPromise = null;
      refreshProfileId = "";
    }
  });
  return request;
}

/** Clear the stored badge index for a profile after a library mutation or provider sync. */
export function invalidateLibraryBadgeIndex(profileId = activeProfileId()) {
  const id = String(profileId || activeProfileId());
  indexGeneration += 1;
  lastAttemptAt = 0;
  memo = { profileId: "", revision: -1, ids: new Set() };
  const all = LocalStore.get(KEY, {});
  if (!all || typeof all !== "object" || !all[id]) {
    return;
  }
  const next = { ...all };
  delete next[id];
  if (Object.keys(next).length) {
    LocalStore.set(KEY, next);
  } else {
    LocalStore.remove(KEY);
  }
}

function scheduleLibraryBadgeRefresh() {
  if (refreshPromise || Date.now() - lastAttemptAt < RETRY_MS) {
    return;
  }
  lastAttemptAt = Date.now();
  void refreshLibraryBadgeIndex();
}
