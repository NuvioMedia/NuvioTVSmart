import { ProfileManager } from "../../../core/profile/profileManager.js";
import { WatchProgressSource } from "../../../data/local/traktSettingsStore.js";
import { buildEpisodeWatchState } from "../../../data/repository/episodeWatchState.js";
import { watchedItemsRepository } from "../../../data/repository/watchedItemsRepository.js";
import { watchProgressRepository } from "../../../data/repository/watchProgressRepository.js";

// Same progress rows as the detail screen (getDetailAllProgressPromise).
function getEpisodeProgressItems() {
  const source = watchProgressRepository.getContinueWatchingSource();
  return source === WatchProgressSource.SIMKL || source === WatchProgressSource.MDBLIST
    ? watchProgressRepository.getAllForContinueWatching()
    : watchProgressRepository.getAll();
}

/** Loads the watched episodes shown in the Episodes panel. Runs when the panel opens. */
export async function loadEpisodePanelWatched(screen) {
  const mountToken = screen.playerMountToken;
  const profileId = ProfileManager.getActiveProfileId();
  try {
    const [progressItems, watchedItems] = await Promise.all([
      getEpisodeProgressItems(),
      watchedItemsRepository.getAll(5000, profileId)
    ]);
    if (
      !screen.isActiveMountToken(mountToken) ||
      ProfileManager.getActiveProfileId() !== profileId
    ) {
      return;
    }
    const { watchedKeys } = buildEpisodeWatchState({
      progressItems,
      watchedItems,
      contentReference: {
        ...screen.params,
        contentId: screen.params?.itemId || screen.params?.contentId
      },
      episodes: screen.episodes
    });
    const previous = screen.episodePanelWatchedKeys;
    screen.episodePanelWatchedKeys = watchedKeys;
    const changed =
      watchedKeys.size !== previous.size ||
      Array.from(watchedKeys).some((key) => !previous.has(key));
    if (
      changed &&
      screen.episodePanelVisible &&
      screen.episodePanelMode === "episodes" &&
      !screen.episodeOptionsDialogVisible
    ) {
      screen.renderEpisodePanel();
    }
  } catch (error) {
    console.warn("Episode panel watched state load failed", error);
  }
}
