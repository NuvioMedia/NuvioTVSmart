import { ProfileManager } from "../../core/profile/profileManager.js";
import {
  initialLibraryStatus,
  libraryStatusChanges
} from "../../core/tracking/libraryStatus.js";
import { WatchProgressStore } from "../local/watchProgressStore.js";
import { WatchedItemsStore } from "../local/watchedItemsStore.js";
import { SavedLibraryStore } from "../local/savedLibraryStore.js";
import { watchedItemIdentityValues } from "./watchedIdentity.js";
import { watchedTitleStateRepository } from "./watchedTitleStateRepository.js";
import { savedLibraryRepository } from "./savedLibraryRepository.js";

const SERIES_CONTENT_TYPES = new Set(["series", "tv", "show", "tvshow", "anime"]);

function activeProfileId() {
  return String(ProfileManager.getActiveProfileId() || "1");
}

function isSeriesLikeType(type) {
  return SERIES_CONTENT_TYPES.has(
    String(type || "")
      .trim()
      .toLowerCase()
  );
}

function normalizedIdentityValues(item = {}) {
  return Array.from(watchedItemIdentityValues(item))
    .map((value) =>
      String(value || "")
        .trim()
        .toLowerCase()
    )
    .filter(Boolean);
}

function collectRootSeriesIdentities(items = []) {
  const identities = new Set();
  (Array.isArray(items) ? items : []).forEach((entry) => {
    if (!entry) {
      return;
    }
    const type = String(entry.contentType || entry.type || "")
      .trim()
      .toLowerCase();
    if (!isSeriesLikeType(type)) {
      return;
    }
    if (entry.season != null || entry.episode != null) {
      return;
    }
    normalizedIdentityValues(entry).forEach((identity) => identities.add(identity));
  });
  return identities;
}

function itemMatchesIdentities(item = {}, identities = new Set()) {
  if (!identities.size) {
    return false;
  }
  return normalizedIdentityValues(item).some((identity) => identities.has(identity));
}

function toCatalogSeriesItem(item = {}) {
  return {
    ...item,
    id: String(item.contentId || item.id || "").trim(),
    type: String(item.contentType || item.type || "series").trim() || "series",
    name: String(item.title || item.name || item.contentId || item.id || "")
  };
}

export function deriveFullyWatchedSeriesIds(items = [], watched = []) {
  const result = new Set();
  const rootIdentities = collectRootSeriesIdentities(watched);
  if (!rootIdentities.size) {
    return result;
  }
  (Array.isArray(items) ? items : []).forEach((item) => {
    if (!isSeriesLikeType(item?.contentType || item?.type)) {
      return;
    }
    const contentId = String(item.contentId || item.id || "").trim();
    if (contentId && itemMatchesIdentities(item, rootIdentities)) {
      result.add(contentId);
    }
  });
  return result;
}

export async function resolveFullyWatchedSeriesIds(
  items = [],
  watched = [],
  { projector = watchedTitleStateRepository } = {}
) {
  const result = deriveFullyWatchedSeriesIds(items, watched);
  const seriesItems = (Array.isArray(items) ? items : []).filter((item) =>
    isSeriesLikeType(item?.contentType || item?.type)
  );
  if (
    !seriesItems.length ||
    !projector ||
    typeof projector.getTitleWatchedItems !== "function"
  ) {
    return result;
  }
  try {
    const projected = await projector.getTitleWatchedItems(
      seriesItems.map(toCatalogSeriesItem),
      { baseWatchedItems: watched, limit: 2000 }
    );
    const projectedRootIdentities = collectRootSeriesIdentities(projected);
    seriesItems.forEach((item) => {
      const contentId = String(item.contentId || item.id || "").trim();
      if (!contentId) {
        return;
      }
      if (itemMatchesIdentities(item, projectedRootIdentities)) {
        result.add(contentId);
      }
    });
  } catch (error) {
    console.warn("Library status fully-watched projection failed", error);
  }
  return result;
}

function toRuleItems(savedItems = []) {
  return (Array.isArray(savedItems) ? savedItems : []).map((item) => ({
    id: String(item.contentId || item.id || "").trim(),
    type: String(item.contentType || item.type || "movie").trim() || "movie",
    status: item.status || null,
    statusUpdatedAt: Number(item.statusUpdatedAt || 0) || 0
  }));
}

export async function runLibraryStatusAutomation(options = {}) {
  const profileId = String(options.profileId ?? activeProfileId());
  const savedItems = Array.isArray(options.items)
    ? options.items
    : SavedLibraryStore.listForProfile(profileId);
  if (!savedItems.length) {
    return { profileId, changes: [], changed: false };
  }
  const progress = Array.isArray(options.progress)
    ? options.progress
    : WatchProgressStore.listForProfile(profileId);
  const watched = Array.isArray(options.watched)
    ? options.watched
    : WatchedItemsStore.listForProfile(profileId);
  const fullyWatchedSeriesIds =
    options.fullyWatchedSeriesIds instanceof Set
      ? options.fullyWatchedSeriesIds
      : Array.isArray(options.fullyWatchedSeriesIds)
        ? new Set(options.fullyWatchedSeriesIds)
        : await resolveFullyWatchedSeriesIds(savedItems, watched, {
            projector: options.projector
          });
  const changes = libraryStatusChanges({
    items: toRuleItems(savedItems),
    progress,
    watched,
    fullyWatchedSeriesIds
  });
  if (!changes.length || options.apply === false) {
    return { profileId, changes, changed: false };
  }
  const changed = await savedLibraryRepository.applyStatusChanges(changes, profileId);
  return { profileId, changes, changed };
}

export async function initialLocalLibraryStatus(item = {}, options = {}) {
  const profileId = String(options.profileId ?? activeProfileId());
  const savedShape = {
    contentId: String(
      item?.contentId || item?.itemId || item?.id || ""
    ).trim(),
    contentType: String(
      item?.contentType || item?.itemType || item?.type || "movie"
    ).trim() || "movie",
    title: String(item?.title || item?.name || item?.contentId || item?.itemId || item?.id || ""),
    imdbId: item?.imdbId || null,
    tmdbId: item?.tmdbId ?? null,
    traktId: item?.traktId ?? null
  };
  const progress = Array.isArray(options.progress)
    ? options.progress
    : WatchProgressStore.listForProfile(profileId);
  const watched = Array.isArray(options.watched)
    ? options.watched
    : WatchedItemsStore.listForProfile(profileId);
  const fullyWatchedSeriesIds =
    options.fullyWatchedSeriesIds instanceof Set
      ? options.fullyWatchedSeriesIds
      : Array.isArray(options.fullyWatchedSeriesIds)
        ? new Set(options.fullyWatchedSeriesIds)
        : await resolveFullyWatchedSeriesIds([savedShape], watched, {
            projector: options.projector
          });
  return initialLibraryStatus({
    item: {
      id: savedShape.contentId,
      type: savedShape.contentType,
      status: null,
      statusUpdatedAt: 0
    },
    progress,
    watched,
    fullyWatchedSeriesIds
  });
}
