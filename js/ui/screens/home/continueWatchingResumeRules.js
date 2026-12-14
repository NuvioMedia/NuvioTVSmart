import { isWatchProgressCompleted } from "../../../domain/model/watchProgress.js";
import { watchedItemsShareIdentity } from "../../../data/repository/watchedIdentity.js";

const SERIES_TYPES = new Set(["series", "tv", "show", "tvshow", "anime"]);

function isSeries(item = {}) {
  return SERIES_TYPES.has(
    String(item?.contentType || item?.type || "")
      .trim()
      .toLowerCase()
  );
}

function episodeNumbers(item = {}) {
  const season = Number(item?.season);
  const episode = Number(item?.episode);
  return Number.isFinite(season) && Number.isFinite(episode) && episode > 0
    ? { season, episode }
    : null;
}

/**
 * Completed episodes of series with the time they were finished: completed progress rows and watched
 * history with a real watch time (a row without one cannot say it came after a resume).
 */
export function collectCompletedEpisodeSeeds(allProgress = [], watchedItems = []) {
  const seeds = [];
  (Array.isArray(allProgress) ? allProgress : []).forEach((item) => {
    if (
      isSeries(item) &&
      episodeNumbers(item) &&
      isWatchProgressCompleted(item) &&
      Number(item?.updatedAt) > 0
    ) {
      seeds.push({ ...item, completedAt: Number(item.updatedAt) });
    }
  });
  (Array.isArray(watchedItems) ? watchedItems : []).forEach((item) => {
    if (isSeries(item) && episodeNumbers(item) && Number(item?.watchedAt) > 0) {
      seeds.push({ ...item, completedAt: Number(item.watchedAt) });
    }
  });
  return seeds;
}

/**
 * Android's shouldTreatAsActiveInProgressForNextUpSuppression: a series resume stops counting once an
 * episode was completed after it. With "next up from furthest episode" off any later completion makes it
 * stale, like the details page that plays on from the most recent watch; on, the completion has to be at
 * or past the resumed episode, so rewatching an earlier episode keeps the resume.
 */
export function isActiveSeriesResume(
  progress = {},
  completedSeeds = [],
  nextUpFromFurthestEpisode = true
) {
  if (!isSeries(progress)) {
    return true;
  }
  const resumedAt = Number(progress?.updatedAt || 0);
  const newerSeeds = (Array.isArray(completedSeeds) ? completedSeeds : []).filter(
    (seed) =>
      Number(seed?.completedAt || 0) > resumedAt && watchedItemsShareIdentity(seed, progress)
  );
  if (!nextUpFromFurthestEpisode) {
    return newerSeeds.length === 0;
  }
  const resumed = episodeNumbers(progress);
  if (!resumed) {
    return true;
  }
  return !newerSeeds.some((seed) => {
    const completed = episodeNumbers(seed);
    return (
      completed &&
      (completed.season > resumed.season ||
        (completed.season === resumed.season && completed.episode >= resumed.episode))
    );
  });
}
