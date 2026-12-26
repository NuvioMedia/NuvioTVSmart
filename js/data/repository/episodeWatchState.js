import {
  getWatchProgressFraction,
  watchProgressCompletedThreshold
} from "../../domain/model/watchProgress.js";
import { watchedItemsShareIdentity } from "./watchedIdentity.js";

const isCompleted = (progress) =>
  getWatchProgressFraction(progress) >= watchProgressCompletedThreshold(progress);

/** Progress and watched episodes of one title, keyed by "season:episode". */
export function buildEpisodeWatchState({
  progressItems,
  watchedItems,
  contentReference,
  episodes
}) {
  const progressMap = new Map();
  const watchedKeys = new Set();

  (Array.isArray(progressItems) ? progressItems : []).forEach((entry) => {
    if (!watchedItemsShareIdentity(entry, contentReference)) {
      return;
    }
    const season = Number(entry?.season || 0);
    const episode = Number(entry?.episode || 0);
    if (!Number.isFinite(season) || season < 0 || !Number.isFinite(episode) || episode <= 0) {
      return;
    }
    const key = `${season}:${episode}`;
    progressMap.set(key, entry);
    if (isCompleted(entry)) {
      watchedKeys.add(key);
    }
  });

  (Array.isArray(watchedItems) ? watchedItems : []).forEach((entry) => {
    const season = Number(entry?.season || 0);
    const episode = Number(entry?.episode || 0);
    if (
      watchedItemsShareIdentity(entry, contentReference) &&
      Number.isFinite(season) &&
      season >= 0 &&
      Number.isFinite(episode) &&
      episode > 0
    ) {
      watchedKeys.add(`${season}:${episode}`);
    }
  });

  // A current Simkl playback session overrides an older watched marker until
  // it reaches the same 80% completion threshold as Android TV.
  progressMap.forEach((entry, key) => {
    if (
      String(entry?.source || "")
        .trim()
        .toLowerCase() === "simkl_playback" &&
      getWatchProgressFraction(entry) > 0 &&
      !isCompleted(entry)
    ) {
      watchedKeys.delete(key);
    }
  });

  const animeWatchedKeys = new Set(
    (Array.isArray(watchedItems) ? watchedItems : [])
      .filter((entry) => entry?.episode != null)
      .map(
        (entry) => `${String(entry.contentId || "").toLowerCase()}:${Number(entry.episode || 0)}`
      )
  );
  (episodes || []).forEach((video) => {
    const match = String(video?.id || "").match(/^(mal|anidb|anilist|kitsu):(\d+):(\d+)/i);
    if (
      !match ||
      !animeWatchedKeys.has(`${match[1].toLowerCase()}:${match[2]}:${Number(match[3])}`)
    ) {
      return;
    }
    const season = Number(video?.season || 0);
    const episode = Number(video?.episode || 0);
    if (season >= 0 && episode > 0) watchedKeys.add(`${season}:${episode}`);
  });

  return { progressMap, watchedKeys };
}
