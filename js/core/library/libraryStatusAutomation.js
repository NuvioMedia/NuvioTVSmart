import { ProfileManager } from "../profile/profileManager.js";
import { SavedLibraryStore } from "../../data/local/savedLibraryStore.js";
import { WatchProgressStore } from "../../data/local/watchProgressStore.js";
import { WatchedItemsStore } from "../../data/local/watchedItemsStore.js";
import { fullyWatchedSeriesIdsFrom, libraryStatusChanges } from "./libraryStatusRules.js";
import { onLibraryStatusInputsChanged } from "./libraryStatusSignals.js";

// Android LibraryStatusAutomation: 1.5 s after the library, progress or watched
// history change, move titles to Watching/Completed from the watch activity.
const DEBOUNCE_MS = 1500;
let timer = null;
let applyChanges = null;

export function computeLibraryStatusChanges(profileId) {
  const pid = String(profileId || "1");
  const items = SavedLibraryStore.listForProfile(pid);
  if (!items.length) return [];
  const watched = WatchedItemsStore.listForProfile(pid);
  return libraryStatusChanges(
    items,
    WatchProgressStore.listForProfile(pid),
    watched,
    fullyWatchedSeriesIdsFrom(watched)
  );
}

function run(profileId) {
  timer = null;
  try {
    const changes = computeLibraryStatusChanges(profileId);
    if (changes.length) void applyChanges?.(changes, profileId);
  } catch (error) {
    console.warn("Failed to update library statuses", error);
  }
}

export function scheduleLibraryStatusAutomation(profileId = ProfileManager.getActiveProfileId()) {
  if (!applyChanges) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => run(String(profileId || "1")), DEBOUNCE_MS);
}

export function startLibraryStatusAutomation(savedLibraryRepository) {
  applyChanges = (changes, profileId) =>
    savedLibraryRepository.applyAutomaticStatusChanges(changes, profileId);
  onLibraryStatusInputsChanged((profileId) => {
    if (String(profileId || "1") === String(ProfileManager.getActiveProfileId() || "1")) {
      scheduleLibraryStatusAutomation(profileId);
    }
  });
  scheduleLibraryStatusAutomation();
}
