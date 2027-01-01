import { ProfileManager } from "../../../core/profile/profileManager.js";
import { ContinueWatchingPreferences } from "../../../data/local/continueWatchingPreferences.js";
import {
  CW_MAX_NEXT_UP_LOOKUPS,
  CW_MAX_VISIBLE_ITEMS,
  CW_OLDER_NEXT_UP_START_DELAY_MS
} from "./homeConstants.js";
import { buildContinueWatchingSignature } from "./homeScreenHelpers-10-get-cached-continue-watching-enrichment.js";
import { selectContinueWatchingDisplayItems } from "./homeScreenHelpers-09-normalize-continue-watching-item.js";
import { sortContinueWatchingItemsForDisplay } from "./homeScreenHelpers-07-map-absolute-watched-episode-keys.js";
import {
  OlderNextUpSeedCheckStore,
  buildWatchedNextUpEvidence,
  didOlderNextUpSeedProduceCard,
  isOlderNextUpSeedChecked,
  keepsOlderNextUpItem,
  mergeOlderNextUpItems,
  nextUpSeedKey,
  selectOlderNextUpItems,
  withoutWatchedNextUpCards
} from "./continueWatchingStability.js";

/**
 * The recent seeds the main pass looks up, and every other seed the background
 * pass covers. Android keeps the seeds outside the window too, since a new
 * season of a series watched long ago is still a release alert.
 */
export function splitNextUpCandidates(
  candidates = [],
  cutoffMs = 0,
  maxRecent = CW_MAX_NEXT_UP_LOOKUPS
) {
  const inWindow =
    Number(cutoffMs) > 0
      ? candidates.filter((entry) => Number(entry?.updatedAt || 0) >= Number(cutoffMs))
      : candidates;
  const recent = inWindow.slice(0, maxRecent);
  const recentContentIds = new Set(
    recent.map((entry) => String(entry?.contentId || "").trim()).filter(Boolean)
  );
  return {
    recent,
    older: candidates.filter(
      (entry) => !recentContentIds.has(String(entry?.contentId || "").trim())
    )
  };
}

function applyOlderNextUpDisplay(screen, { olderSeedContentIds, isSettledCard, watchedEvidence }) {
  const showUnairedNextUp = screen.layoutPrefs?.showUnairedNextUp !== false;
  const dismissedKeys = new Set(ContinueWatchingPreferences.getDismissedNextUpKeys());
  const olderItems = withoutWatchedNextUpCards(
    selectOlderNextUpItems(
      screen.olderNextUpItems,
      olderSeedContentIds,
      dismissedKeys,
      showUnairedNextUp
    ),
    watchedEvidence
  );
  const merged = mergeOlderNextUpItems(
    withoutWatchedNextUpCards(
      (screen.continueWatchingDisplay || []).filter((item) => !isSettledCard(item)),
      watchedEvidence
    ),
    olderItems
  );
  const nextDisplay = selectContinueWatchingDisplayItems(
    sortContinueWatchingItemsForDisplay(merged, screen.layoutPrefs?.continueWatchingSortMode).slice(
      0,
      CW_MAX_VISIBLE_ITEMS
    )
  );
  screen.scheduleContinueWatchingReleaseRefresh?.();
  if (
    buildContinueWatchingSignature(nextDisplay) ===
    buildContinueWatchingSignature(screen.continueWatchingDisplay)
  ) {
    return;
  }
  screen.continueWatchingDisplay = nextDisplay;
  screen.persistContinueWatchingSnapshot?.();
  screen.requestBackgroundRender?.();
}

/**
 * Android HomeViewModelContinueWatching resolves the seeds outside the recent
 * lookups in a background pass, keeps a card when it is inside the Continue
 * Watching window or a release alert, and injects it into the row. This is the
 * same pass for Smart TV: it starts after the first paint, works through the
 * seeds in batches, and remembers each seed it looked up for a day.
 */
export function startHomeOlderNextUpPass(
  screen,
  {
    seeds = [],
    olderSeedContentIds = new Set(),
    cutoffMs = 0,
    windowDays = 0,
    isCurrent = () => true,
    delayMs = CW_OLDER_NEXT_UP_START_DELAY_MS
  } = {}
) {
  if (!Array.isArray(seeds) || !seeds.length || !isCurrent()) {
    return null;
  }
  const profileId = String(ProfileManager.getActiveProfileId() || "");
  const stillCurrent = () =>
    isCurrent() && String(ProfileManager.getActiveProfileId() || "") === profileId;

  const run = async () => {
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    if (!stillCurrent()) {
      return;
    }
    const watchedEvidence = buildWatchedNextUpEvidence(screen.watchedItems, screen.allProgress);
    const checks = OlderNextUpSeedCheckStore.all();
    const shownContentIds = new Set(
      (screen.olderNextUpItems || [])
        .map((item) => String(item?.contentId || "").trim())
        .filter(Boolean)
    );
    const pending = seeds.filter((seed) => {
      const entry = checks[nextUpSeedKey(seed)];
      if (!isOlderNextUpSeedChecked(entry)) {
        return true;
      }
      // A different Continue Watching window can turn a dropped seed into a card.
      if (Number(entry?.windowDays || 0) !== Number(windowDays || 0)) {
        return true;
      }
      // The card may be missing because it did not fit the on-device row
      // snapshot; resolve it again instead of leaving it out until the check expires.
      return (
        didOlderNextUpSeedProduceCard(entry) &&
        !shownContentIds.has(String(seed?.contentId || "").trim())
      );
    });

    for (let index = 0; index < pending.length; index += CW_MAX_NEXT_UP_LOOKUPS) {
      if (!stillCurrent()) {
        return;
      }
      const batch = pending.slice(index, index + CW_MAX_NEXT_UP_LOOKUPS);
      const unresolvedContentIds = new Set();
      let items = [];
      try {
        items = await screen.buildNextUpItems({
          allProgress: screen.allProgress || [],
          inProgressItems: screen.continueWatching || [],
          watchedItems: screen.watchedItems || [],
          nextUpProgressCandidates: batch,
          unresolvedContentIds
        });
      } catch (error) {
        console.warn("Older next-up lookup failed", error);
        return;
      }
      if (!stillCurrent()) {
        return;
      }
      const resolved = (Array.isArray(items) ? items : []).filter((item) =>
        keepsOlderNextUpItem(item, cutoffMs)
      );
      const resolvedContentIds = new Set(
        resolved.map((item) => String(item?.contentId || "").trim()).filter(Boolean)
      );
      const checkedAt = Date.now();
      batch.forEach((seed) => {
        const key = nextUpSeedKey(seed);
        if (key) {
          checks[key] = {
            at: checkedAt,
            card: resolvedContentIds.has(String(seed?.contentId || "").trim()),
            windowDays: Number(windowDays || 0)
          };
          // A failed metadata lookup says nothing about the next episode, so it must
          // not keep the series out of the row for the whole day.
          if (unresolvedContentIds.has(String(seed?.contentId || "").trim())) {
            checks[key].unresolved = true;
          }
        }
      });
      OlderNextUpSeedCheckStore.save(checks);

      // Android also removes the card of a series the lookup found nothing left to offer for.
      const settledContentIds = new Set(
        batch
          .map((seed) => String(seed?.contentId || "").trim())
          .filter((contentId) => !unresolvedContentIds.has(contentId))
      );
      const isSettledCard = (item) =>
        item?.isNextUp && settledContentIds.has(String(item.contentId || "").trim());
      screen.olderNextUpItems = withoutWatchedNextUpCards(
        mergeOlderNextUpItems(
          (screen.olderNextUpItems || []).filter((item) => !isSettledCard(item)),
          resolved
        ),
        watchedEvidence
      );
      applyOlderNextUpDisplay(screen, { olderSeedContentIds, isSettledCard, watchedEvidence });
    }
  };

  return run().catch((error) => {
    console.warn("Older next-up pass failed", error);
  });
}
