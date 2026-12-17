import { ProfileManager } from "../profile/profileManager.js";
import { SavedLibraryStore } from "../../data/local/savedLibraryStore.js";
import { WatchProgressStore } from "../../data/local/watchProgressStore.js";
import { WatchedItemsStore } from "../../data/local/watchedItemsStore.js";
import {
  fullyWatchedSeriesIdsFrom,
  isSeriesLikeLibraryType,
  libraryStatusChanges
} from "./libraryStatusRules.js";
import { onLibraryStatusInputsChanged } from "./libraryStatusSignals.js";
import { watchedItemsShareIdentity } from "../../data/repository/watchedIdentity.js";

// Android LibraryStatusAutomation: 1.5 s after the library, progress or watched
// history change, move titles to Watching/Completed from the watch activity.
const DEBOUNCE_MS = 1500;
let timer = null;
let applyChanges = null;
let runGeneration = 0;

// Android reads the fully-watched series the rest of the app already derived.
// Smart keeps the root watched markers locally; provider/episode history also
// gets that aggregate from the watched-title projection without writing it back.
export async function resolveFullyWatchedSeriesIds(items = [], watched = [], { projector = null } = {}) {
  const result = fullyWatchedSeriesIdsFrom(watched);
  const seriesItems = (Array.isArray(items) ? items : []).filter((item) =>
    isSeriesLikeLibraryType(item?.contentType || item?.type)
  );
  if (!seriesItems.length) return result;
  let source = projector;
  if (!source) {
    try {
      const module = await import("../../data/repository/watchedTitleStateRepository.js");
      source = module.watchedTitleStateRepository;
    } catch (_) {
      source = null;
    }
  }
  if (!source || typeof source.getTitleWatchedItems !== "function") return result;
  try {
    const catalog = seriesItems.map((item) => ({
      ...item,
      id: String(item?.contentId || item?.id || "").trim(),
      type: String(item?.contentType || item?.type || "series").trim() || "series",
      name: String(item?.title || item?.name || item?.contentId || item?.id || "")
    }));
    const projected = await source.getTitleWatchedItems(catalog, {
      baseWatchedItems: watched,
      limit: 2000
    });
    const roots = (Array.isArray(projected) ? projected : []).filter(
      (entry) =>
        entry &&
        entry.season == null &&
        entry.episode == null &&
        isSeriesLikeLibraryType(entry.contentType || entry.type)
    );
    if (!roots.length) return result;
    seriesItems.forEach((item) => {
      const contentId = String(item?.contentId || item?.id || "").trim();
      if (!contentId) return;
      const reference = {
        ...item,
        contentId,
        contentType: item?.contentType || item?.type || "series"
      };
      if (roots.some((root) => watchedItemsShareIdentity(root, reference))) {
        result.add(contentId);
      }
    });
  } catch (error) {
    console.warn("Library status fully-watched projection failed", error);
  }
  return result;
}

export function computeLibraryStatusChanges(profileId, fullyWatchedSeriesIds = null) {
  const pid = String(profileId || "1");
  const items = SavedLibraryStore.listForProfile(pid);
  if (!items.length) return [];
  const watched = WatchedItemsStore.listForProfile(pid);
  return libraryStatusChanges(
    items,
    WatchProgressStore.listForProfile(pid),
    watched,
    fullyWatchedSeriesIds || fullyWatchedSeriesIdsFrom(watched)
  );
}

async function run(profileId, generation) {
  timer = null;
  try {
    const pid = String(profileId || "1");
    const items = SavedLibraryStore.listForProfile(pid);
    if (!items.length) return;
    const watched = WatchedItemsStore.listForProfile(pid);
    const fullyWatchedSeriesIds = await resolveFullyWatchedSeriesIds(items, watched);
    if (generation !== runGeneration) return;
    const changes = libraryStatusChanges(
      items,
      WatchProgressStore.listForProfile(pid),
      watched,
      fullyWatchedSeriesIds
    );
    if (!changes.length) return;
    await applyChanges?.(changes, pid);
  } catch (error) {
    console.warn("Failed to update library statuses", error);
  }
}

export function scheduleLibraryStatusAutomation(profileId = ProfileManager.getActiveProfileId()) {
  if (!applyChanges) return;
  if (timer) clearTimeout(timer);
  runGeneration += 1;
  const generation = runGeneration;
  const targetProfileId = String(profileId || "1");
  timer = setTimeout(() => {
    void run(targetProfileId, generation);
  }, DEBOUNCE_MS);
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
