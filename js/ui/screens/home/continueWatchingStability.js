import { LocalStore } from "../../../core/storage/localStore.js";
import { ProfileManager } from "../../../core/profile/profileManager.js";
import { watchedItemIdentityValues } from "../../../data/repository/watchedIdentity.js";
import { isWatchProgressCompleted } from "../../../domain/model/watchProgress.js";
import {
  nextUpReleaseTimestamp,
  refreshContinueWatchingReleaseState
} from "./homeScreenHelpers-07-map-absolute-watched-episode-keys.js";
import { shouldKeepNextUpForAiringSetting } from "./nextUpAiringVisibility.js";

// Fields that belong to the series, not the episode (Android withSeriesFieldsFrom).
const SERIES_FIELDS = [
  "title",
  "poster",
  "background",
  "backdrop",
  "landscapePoster",
  "thumbnail",
  "logo",
  "genres",
  "releaseInfo",
  "language",
  "imdbRating"
];

function hasValue(value) {
  return Array.isArray(value) ? value.length > 0 : value != null && String(value).trim() !== "";
}

/**
 * Keeps what a card showed for its series while it moves on to another episode:
 * title, artwork, genres and title ratings stay until the new episode is enriched,
 * instead of the raw progress title. Episode fields are left to the new episode.
 */
export function withSeriesFieldsFrom(item = {}, source = null) {
  if (!source) {
    return item;
  }
  const next = { ...item };
  SERIES_FIELDS.forEach((field) => {
    if (hasValue(source[field])) {
      next[field] = source[field];
    }
  });
  return next;
}

/**
 * Android derives the Hero preview from the focused row item whenever the rows
 * change. A Continue Watching card keeps its series id while moving on to the
 * next episode, so the cached Hero has to follow that id to the refreshed
 * episode instead of keeping the previous episode's description.
 */
export function resolveContinueWatchingHeroForFocusedCard(
  currentHero = null,
  shownItems = [],
  focusedContentId = ""
) {
  const contentId = String(focusedContentId || "").trim();
  if (!contentId) {
    return null;
  }
  const item = (Array.isArray(shownItems) ? shownItems : []).find(
    (entry) => String(entry?.contentId || entry?.id || "").trim() === contentId
  );
  if (!item) {
    return null;
  }
  const unchanged =
    currentHero?.heroSource === "continueWatching" &&
    String(currentHero?.contentId || currentHero?.id || "").trim() === contentId &&
    Number(currentHero?.season ?? -1) === Number(item?.season ?? -1) &&
    Number(currentHero?.episode ?? -1) === Number(item?.episode ?? -1) &&
    String(currentHero?.videoId || "") === String(item?.videoId || "") &&
    String(currentHero?.episodeDescription || currentHero?.description || "") ===
      String(item?.episodeDescription || item?.description || "");
  return unchanged ? null : item;
}

/**
 * Cards on screen for series the current rebuild has not placed yet. A series whose
 * episode was just finished has no in-progress entry until its fresh next-up is built;
 * without these it leaves the row and comes back moments later, moving focus.
 */
export function continueWatchingCardsAwaitingNextUp(
  shownItems = [],
  placedContentIds = new Set(),
  seededContentIds = new Set(),
  dismissedKeys = new Set()
) {
  return (Array.isArray(shownItems) ? shownItems : []).filter((item) => {
    const contentId = String(item?.contentId || "").trim();
    return (
      contentId &&
      !placedContentIds.has(contentId) &&
      seededContentIds.has(contentId) &&
      !dismissedKeys.has(contentId)
    );
  });
}

/** Raw progress cards for the first render, with series fields and awaiting cards kept from the row on screen. */
export function stabilizeImmediateContinueWatchingItems({
  rawItems = [],
  shownItems = [],
  seededContentIds = new Set(),
  dismissedKeys = new Set()
} = {}) {
  const shownById = new Map();
  (Array.isArray(shownItems) ? shownItems : []).forEach((item) => {
    const contentId = String(item?.contentId || "").trim();
    if (contentId && !shownById.has(contentId)) {
      shownById.set(contentId, item);
    }
  });
  const placed = new Set();
  const items = (Array.isArray(rawItems) ? rawItems : []).map((item) => {
    const contentId = String(item?.contentId || "").trim();
    placed.add(contentId);
    return withSeriesFieldsFrom(item, shownById.get(contentId) || null);
  });
  return [
    ...items,
    ...continueWatchingCardsAwaitingNextUp(shownItems, placed, seededContentIds, dismissedKeys)
  ];
}

/** The longest a series confirmed to have no next episode is skipped before it is looked up again. */
export const NO_NEXT_UP_RECHECK_MS = 24 * 60 * 60 * 1000;
/** How long a seed whose metadata did not load waits, like Android's CW_META_NEGATIVE_CACHE_TTL_MS. */
export const UNRESOLVED_META_RECHECK_MS = 5 * 60 * 1000;
/** The longest single wait for a release; timers stall while the TV sleeps. */
export const CW_RELEASE_REFRESH_MAX_WAIT_MS = 15 * 60 * 1000;
/** Refreshes slightly after the release, so the episode already counts as aired. */
export const CW_RELEASE_REFRESH_MARGIN_MS = 1000;

/** When a seed with no episode after it is looked up again: its next release, at the latest after a day. */
export function noNextUpRecheckAt(nextReleaseMs, nowMs) {
  const latest = nowMs + NO_NEXT_UP_RECHECK_MS;
  return Number.isFinite(nextReleaseMs) ? Math.min(latest, Math.max(nowMs, nextReleaseMs)) : latest;
}

export function isNoNextUpStillConfirmed(recheckAt, nowMs) {
  return Number.isFinite(recheckAt) && nowMs < recheckAt;
}

/** The earliest release still ahead among a meta's episodes, for the no-next-up recheck. */
export function earliestUpcomingReleaseMs(videos = [], nowMs = Date.now()) {
  let earliest = null;
  (Array.isArray(videos) ? videos : []).forEach((video) => {
    const time = nextUpReleaseTimestamp({ released: video?.released });
    if (Number.isFinite(time) && time > nowMs && (earliest == null || time < earliest)) {
      earliest = time;
    }
  });
  return earliest;
}

/** The next time that changes what Continue Watching shows: an upcoming episode airing, or a no-next-up recheck. */
export function nextContinueWatchingReleaseMs(
  items = [],
  noNextUpRecheckTimes = [],
  nowMs = Date.now()
) {
  let next = null;
  const consider = (time) => {
    if (Number.isFinite(time) && time > nowMs && (next == null || time < next)) {
      next = time;
    }
  };
  (Array.isArray(items) ? items : []).forEach((item) => {
    if (item?.isNextUp && item?.hasAired === false) {
      consider(nextUpReleaseTimestamp(item));
    }
  });
  (Array.isArray(noNextUpRecheckTimes) ? noNextUpRecheckTimes : []).forEach(consider);
  return next;
}

const NO_NEXT_UP_KEY = "homeContinueWatchingNoNextUpSeeds";

function profileKey() {
  return String(ProfileManager.getActiveProfileId() || "1");
}

/** Android ContinueWatchingEnrichmentCache no-next-up seeds, kept per profile. */
export const NoNextUpSeedStore = {
  all() {
    const stored = LocalStore.get(NO_NEXT_UP_KEY, {});
    const seeds = stored && typeof stored === "object" ? stored[profileKey()] : null;
    return seeds && typeof seeds === "object" ? seeds : {};
  },
  save(seeds = {}) {
    const stored = LocalStore.get(NO_NEXT_UP_KEY, {});
    const next =
      stored && typeof stored === "object" && !Array.isArray(stored) ? { ...stored } : {};
    const nowMs = Date.now();
    next[profileKey()] = Object.fromEntries(
      Object.entries(seeds).filter(([, recheckAt]) => Number(recheckAt) > nowMs)
    );
    LocalStore.set(NO_NEXT_UP_KEY, next);
  }
};

export const NO_NEXT_UP_SEEDS_STORAGE_KEY = NO_NEXT_UP_KEY;

/** The seed a lookup answered for. A newer watched episode must be looked up again. */
export function nextUpSeedKey(entry = {}) {
  const contentId = String(entry?.contentId || "").trim();
  if (!contentId) {
    return "";
  }
  return `${contentId}:${Number(entry?.season || 0)}:${Number(entry?.episode || 0)}`;
}

export function isOlderNextUpSeedChecked(entry, nowMs = Date.now()) {
  const checkedAt = Number(entry?.at ?? entry);
  const validMs = entry?.unresolved ? UNRESOLVED_META_RECHECK_MS : NO_NEXT_UP_RECHECK_MS;
  return checkedAt > 0 && Number(nowMs) - checkedAt < validMs;
}

/** Whether the check produced a card, so a card lost from the saved row is looked up again. */
export function didOlderNextUpSeedProduceCard(entry) {
  return entry?.card === true;
}

/**
 * Android's older pass keeps a card inside the Continue Watching window or a
 * release alert (HomeViewModelContinueWatching: cutoffMs == null ||
 * sortTimestamp >= cutoffMs || isReleaseAlert).
 */
export function keepsOlderNextUpItem(item = {}, cutoffMs = 0) {
  if (!(Number(cutoffMs) > 0)) {
    return true;
  }
  return Boolean(item?.isReleaseAlert) || Number(item?.sortTimestamp || 0) >= Number(cutoffMs);
}

/**
 * Cards discovered for seeds outside the recent lookups (Android's
 * cachedOlderNextUp). Their release badge is recalculated, and a card survives
 * only while its series still has a seed and was not dismissed.
 */
export function selectOlderNextUpItems(
  shownItems = [],
  seedContentIds = new Set(),
  dismissedKeys = new Set(),
  showUnairedNextUp = true
) {
  const seen = new Set();
  const items = [];
  (Array.isArray(shownItems) ? shownItems : []).forEach((item) => {
    if (!item?.isNextUp || !shouldKeepNextUpForAiringSetting(item, showUnairedNextUp)) {
      return;
    }
    const contentId = String(item?.contentId || "").trim();
    if (
      !contentId ||
      seen.has(contentId) ||
      dismissedKeys.has(contentId) ||
      !seedContentIds.has(contentId)
    ) {
      return;
    }
    seen.add(contentId);
    items.push(refreshContinueWatchingReleaseState(item));
  });
  return items;
}

/**
 * Android drops a saved card once its series was watched past the episode the card was built from,
 * so a series finished on another device does not keep offering its old next episode.
 */
export function withoutAdvancedNextUpCards(items = [], seeds = []) {
  const seedByContentId = new Map(
    seeds.map((seed) => [String(seed?.contentId || "").trim(), seed])
  );
  return items.filter((item) => {
    const seed = item?.isNextUp && seedByContentId.get(String(item.contentId || "").trim());
    if (!seed || item.seedSeason == null || item.seedEpisode == null) {
      return true;
    }
    const seasonsAhead = Number(seed.season) - Number(item.seedSeason);
    return (
      seasonsAhead < 0 || (seasonsAhead === 0 && Number(seed.episode) <= Number(item.seedEpisode))
    );
  });
}

/**
 * Watched (season, episode) keys indexed by every identity a title carries, so an
 * episode watched under one ID (for example a TMDB alias on the phone) still hides
 * the same episode offered under an addon's IMDb ID.
 */
export function buildWatchedNextUpEvidence(watchedItems = [], progressItems = []) {
  const byIdentity = new Map();
  const add = (entry) => {
    const season = Number(entry?.season || 0);
    const episode = Number(entry?.episode || 0);
    if (season <= 0 || episode <= 0) {
      return;
    }
    const key = `${season}:${episode}`;
    watchedItemIdentityValues(entry).forEach((identity) => {
      let keys = byIdentity.get(identity);
      if (!keys) {
        keys = new Set();
        byIdentity.set(identity, keys);
      }
      keys.add(key);
    });
  };
  (Array.isArray(watchedItems) ? watchedItems : []).forEach(add);
  (Array.isArray(progressItems) ? progressItems : [])
    .filter((entry) => isWatchProgressCompleted(entry))
    .forEach(add);
  return byIdentity;
}

/** Drops saved Next Up cards whose offered episode is already watched on any device. */
export function withoutWatchedNextUpCards(items = [], watchedEvidence = null) {
  if (typeof watchedEvidence?.get !== "function" || !watchedEvidence.size) {
    return items;
  }
  return items.filter((item) => {
    if (!item?.isNextUp || item.season == null || item.episode == null) {
      return true;
    }
    const key = `${Number(item.season)}:${Number(item.episode)}`;
    return !Array.from(watchedItemIdentityValues(item)).some((identity) =>
      watchedEvidence.get(identity)?.has(key)
    );
  });
}

/** A newer older-pass result replaces the card of the same series. */
export function mergeOlderNextUpItems(items = [], olderItems = []) {
  const byContentId = new Map();
  (Array.isArray(items) ? items : []).forEach((item) => {
    const contentId = String(item?.contentId || "").trim();
    if (contentId && !byContentId.has(contentId)) {
      byContentId.set(contentId, item);
    }
  });
  (Array.isArray(olderItems) ? olderItems : []).forEach((item) => {
    const contentId = String(item?.contentId || "").trim();
    if (contentId) {
      byContentId.set(contentId, item);
    }
  });
  return Array.from(byContentId.values());
}

const OLDER_NEXT_UP_CHECK_KEY = "homeContinueWatchingOlderSeedChecks";
const OLDER_NEXT_UP_CHECK_LIMIT = 500;

/**
 * When the older pass last looked a seed up, and whether it produced a card.
 * Android re-resolves older seeds in the background; keeping one check a day per
 * seed bounds the work on a TV without hiding a release that lands later. The
 * card flag makes a card missing from the saved row get looked up again.
 */
export const OlderNextUpSeedCheckStore = {
  all() {
    const stored = LocalStore.get(OLDER_NEXT_UP_CHECK_KEY, {});
    const checks = stored && typeof stored === "object" ? stored[profileKey()] : null;
    return checks && typeof checks === "object" ? checks : {};
  },
  save(checks = {}) {
    const nowMs = Date.now();
    const kept = Object.entries(checks)
      .filter(([, entry]) => isOlderNextUpSeedChecked(entry, nowMs))
      .sort(([, left], [, right]) => Number(right?.at ?? right) - Number(left?.at ?? left))
      .slice(0, OLDER_NEXT_UP_CHECK_LIMIT);
    const stored = LocalStore.get(OLDER_NEXT_UP_CHECK_KEY, {});
    const next =
      stored && typeof stored === "object" && !Array.isArray(stored) ? { ...stored } : {};
    next[profileKey()] = Object.fromEntries(kept);
    LocalStore.set(OLDER_NEXT_UP_CHECK_KEY, next);
  }
};

export const OLDER_NEXT_UP_CHECKS_STORAGE_KEY = OLDER_NEXT_UP_CHECK_KEY;
