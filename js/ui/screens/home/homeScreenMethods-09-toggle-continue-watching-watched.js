import * as internals from "./homeScreenContext.js";
import { SimklSyncService } from "../../../data/repository/simklSyncService.js";
import { optimisticRewatchRunForContinueWatchingItem } from "./continueWatchingRewatchRuns.js";

export function createHomeScreenMethods09() {
  const {
    Router,
    watchProgressRepository,
    CloudLibraryPlaybackProgressStore,
    watchedItemsRepository,
    watchedItemsShareIdentity,
    watchedSeriesReconciliationService,
    savedLibraryRepository,
    libraryRepository,
    ContinueWatchingPreferences,
    buildWatchedTitleIdSet,
    isTitleItemWatched,
    isSeriesTypeForContinueWatching,
    normalizeContinueWatchingItem,
    isCloudContinueWatchingItem
  } = internals;

  const isHoldActionScreenActive = (screen, homeLoadToken, folderLoadToken) =>
    homeLoadToken === screen.homeLoadToken &&
    folderLoadToken === screen.folderLoadToken &&
    Boolean(screen.container) &&
    Router.getCurrentScreen?.() === screen;

  return {
    async toggleContinueWatchingWatched(item, { prune = true } = {}) {
      const normalized = normalizeContinueWatchingItem(item);
      if (!normalized?.contentId) {
        return false;
      }
      if (this.isContinueWatchingItemWatched(normalized)) {
        if (
          (await watchedItemsRepository.unmark(normalized.contentId, {
            contentType: normalized.type || "movie",
            season: normalized.season ?? null,
            episode: normalized.episode ?? null,
            videoId: normalized.videoId || null,
            imdbId: normalized.imdbId || null,
            tmdbId: normalized.tmdbId || null,
            traktId: normalized.traktId || null,
            title: normalized.title || normalized.contentId || "Untitled"
          })) === false
        )
          return false;
        await watchProgressRepository.removeProgress(normalized.contentId, normalized.videoId || null);
        this.watchedItems = await watchedItemsRepository.getAll(2000).catch(() => this.watchedItems);
        this.watchedTitleIds = buildWatchedTitleIdSet(this.watchedItems);
        return true;
      }
      let optimisticRun = null;
      let previousOptimisticRun = null;
      if (isSeriesTypeForContinueWatching(normalized.type)) {
        try {
          const accountRuns = SimklSyncService.getAccountRewatchRuns();
          const optimisticRuns = SimklSyncService.getOptimisticRewatchRuns();
          optimisticRun = optimisticRewatchRunForContinueWatchingItem(normalized, accountRuns, optimisticRuns);
          if (optimisticRun) {
            previousOptimisticRun = optimisticRuns.find((run) => run?.contentId === optimisticRun.contentId) || null;
            SimklSyncService.setOptimisticRewatchRun(optimisticRun);
          }
        } catch (_) {
          optimisticRun = null;
        }
      }
      const restoreOptimisticRun = () => {
        if (!optimisticRun) return;
        try {
          if (previousOptimisticRun) SimklSyncService.setOptimisticRewatchRun(previousOptimisticRun);
          else SimklSyncService.clearOptimisticRewatchRun(undefined, optimisticRun.contentId);
        } catch (_) {}
      };
      if (
        (await watchedItemsRepository.mark({
          contentId: normalized.contentId,
          contentType: normalized.type || "movie",
          season: normalized.season ?? null,
          episode: normalized.episode ?? null,
          videoId: normalized.videoId || null,
          imdbId: normalized.imdbId || null,
          tmdbId: normalized.tmdbId || null,
          traktId: normalized.traktId || null,
          title: normalized.title || normalized.contentId || "Untitled",
          watchedAt: Date.now()
        })) === false
      ) {
        restoreOptimisticRun();
        return false;
      }
      await watchProgressRepository.saveProgress({
        contentId: normalized.contentId,
        imdbId: normalized.imdbId || null,
        tmdbId: normalized.tmdbId || null,
        traktId: normalized.traktId || null,
        contentType: normalized.type || "movie",
        videoId: normalized.videoId || null,
        season: normalized.season,
        episode: normalized.episode,
        positionMs: 100,
        durationMs: 100,
        updatedAt: Date.now()
      });
      this.watchedItems = await watchedItemsRepository.getAll(2000).catch(() => this.watchedItems);
      this.watchedTitleIds = buildWatchedTitleIdSet(this.watchedItems);
      if (prune !== false) {
        this.pruneContinueWatchingItem(normalized);
      }
      return true;
    },
    async markContinueWatchingItemWatched(item) {
      const normalized = normalizeContinueWatchingItem(item);
      if (!normalized?.contentId) {
        return false;
      }
      if (this.isContinueWatchingItemWatched(normalized)) {
        // Already watched (e.g. rewatch): still overwrite the unfinished progress
        // entry with a completed marker so Continue Watching does not rehydrate it.
        await watchProgressRepository.saveProgress({
          contentId: normalized.contentId,
          imdbId: normalized.imdbId || null,
          tmdbId: normalized.tmdbId || null,
          traktId: normalized.traktId || null,
          contentType: normalized.type || "movie",
          videoId: normalized.videoId || null,
          season: normalized.season ?? null,
          episode: normalized.episode ?? null,
          positionMs: 100,
          durationMs: 100,
          updatedAt: Date.now()
        });
        this.pruneContinueWatchingItem(normalized);
        return true;
      }
      return this.toggleContinueWatchingWatched(normalized);
    },
    async removeContinueWatchingItem(item, { prune = true } = {}) {
      const normalized = normalizeContinueWatchingItem(item);
      if (!normalized?.contentId) {
        return false;
      }
      if (normalized.isNextUp) {
        let runningRewatch = null;
        try {
          runningRewatch = SimklSyncService.runningRewatchForItem(normalized);
        } catch (_) {
          runningRewatch = null;
        }
        if (runningRewatch) {
          let closed = false;
          try {
            closed = await SimklSyncService.closeRunningRewatch(
              runningRewatch.effectiveRun?.contentId || runningRewatch.run?.contentId || normalized.contentId
            );
          } catch (_) {
            closed = false;
          }
          if (!closed) return false;
          const keys = new Set(
            [
              normalized.contentId,
              runningRewatch.run?.contentId,
              runningRewatch.effectiveRun?.contentId,
              ...(runningRewatch.run?.matchKeys || []),
              ...(runningRewatch.effectiveRun?.matchKeys || [])
            ]
              .map((key) => String(key || "").trim())
              .filter(Boolean)
          );
          keys.forEach((key) => ContinueWatchingPreferences.removeDismissedNextUpKeysForContent(key));
          if (prune !== false) {
            this.pruneContinueWatchingItem({ ...normalized, videoId: null });
          }
          return true;
        }
        ContinueWatchingPreferences.addDismissedNextUpKey(normalized.contentId);
        // Android dismisses the whole title from Continue Watching, including
        // any other Next Up entry for the same content.
        if (prune !== false) {
          this.pruneContinueWatchingItem({ ...normalized, videoId: null });
        }
        return true;
      }
      if (isCloudContinueWatchingItem(normalized)) {
        CloudLibraryPlaybackProgressStore.removeForContinueWatching(normalized.contentId);
        if (prune !== false) {
          this.pruneContinueWatchingItem({ ...normalized, videoId: null });
        }
        return true;
      }
      // Android removes all progress for an InProgress title, not only the
      // currently displayed episode.
      await watchProgressRepository.removeProgress(normalized.contentId);
      if (prune !== false) {
        this.pruneContinueWatchingItem({ ...normalized, videoId: null });
      }
      return true;
    },
    async activateContinueWatchingMenuOption() {
      const item = this.getContinueWatchingMenuItem();
      const options = this.getContinueWatchingMenuOptions();
      const option = options[Math.max(0, Math.min(options.length - 1, Number(this.continueWatchingMenu?.optionIndex || 0)))];
      if (!item || !option) {
        return false;
      }
      const anchorIndex = Math.max(0, Number(this.continueWatchingMenu?.index || 0));
      const anchorRowKey = String(this.continueWatchingMenu?.rowKey || "continue_watching");
      if (option.action === "resume") {
        return this.openContinueWatchingFromItem(item);
      }
      if (option.action === "startOver") {
        return this.openContinueWatchingFromItem(item, { startOver: true });
      }
      if (option.action === "playManually") {
        return this.openContinueWatchingFromItem(item, { manualSelection: true });
      }
      if (option.action === "details") {
        return this.openContinueWatchingDetails(item);
      }
      if (option.action !== "markWatched" && option.action !== "remove") {
        return false;
      }
      const loadToken = this.homeLoadToken;
      const folderLoadToken = this.folderLoadToken;
      const mutationToken = (this._cwHoldMutationToken = (this._cwHoldMutationToken || 0) + 1);
      const snapshot = {
        allProgress: Array.isArray(this.allProgress) ? [...this.allProgress] : [],
        continueWatching: Array.isArray(this.continueWatching) ? [...this.continueWatching] : [],
        continueWatchingDisplay: Array.isArray(this.continueWatchingDisplay) ? [...this.continueWatchingDisplay] : [],
        nextUpProgressCandidates: Array.isArray(this.nextUpProgressCandidates) ? [...this.nextUpProgressCandidates] : [],
        olderNextUpItems: Array.isArray(this.olderNextUpItems) ? [...this.olderNextUpItems] : [],
        heroItem: this.heroItem,
        watchedItems: Array.isArray(this.watchedItems) ? [...this.watchedItems] : []
      };
      const normalized = normalizeContinueWatchingItem(item);
      const wasAlreadyWatched = option.action === "markWatched" ? this.isContinueWatchingItemWatched(item) : false;
      let rewatchRunCard = null;
      if (option.action === "remove" && normalized?.isNextUp) {
        try {
          rewatchRunCard = SimklSyncService.runningRewatchForItem(normalized);
        } catch (_) {
          rewatchRunCard = null;
        }
      }

      // Release dialog and focus synchronously so D-pad navigation never freezes while
      // remote tracking providers (Nuvio Cloud / MDBList / Trakt / Simkl) settle.
      this.destroyHomeHoldDialog();
      this.continueWatchingMenu = null;
      this.pendingContinueWatchingFocusIndex = anchorIndex;
      this.pendingContinueWatchingFocusRowKey = anchorRowKey;
      this.holdMenuScrollState = null;
      this.unlockHomeHoldFocus();
      if (option.action === "markWatched") {
        this.pruneContinueWatchingItem(item);
      } else if (normalized?.contentId && !rewatchRunCard) {
        this.pruneContinueWatchingItem({ ...normalized, videoId: null });
      }
      this.render();

      if (option.action === "markWatched") {
        if (wasAlreadyWatched) {
          if (normalized?.contentId && isSeriesTypeForContinueWatching(normalized.type)) {
            try {
              const optimisticRun = optimisticRewatchRunForContinueWatchingItem(
                normalized,
                SimklSyncService.getAccountRewatchRuns(),
                SimklSyncService.getOptimisticRewatchRuns()
              );
              if (optimisticRun) {
                SimklSyncService.setOptimisticRewatchRun(optimisticRun);
                await SimklSyncService.markRewatched({
                  contentId: normalized.contentId,
                  imdbId: normalized.imdbId || null,
                  tmdbId: normalized.tmdbId || null,
                  traktId: normalized.traktId || null,
                  contentType: "series",
                  title: normalized.title || normalized.contentId,
                  season: normalized.season ?? null,
                  episode: normalized.episode ?? null,
                  videoId: normalized.videoId || null,
                  watchedAt: Date.now()
                }).catch((error) => {
                  console.warn("Failed to record rewatch mark for Continue Watching item", error);
                });
              }
            } catch (error) {
              console.warn("Failed to prepare rewatch mark for Continue Watching item", error);
            }
          }
          if (normalized?.contentId) {
            try {
              await watchProgressRepository.saveProgress({
                contentId: normalized.contentId,
                imdbId: normalized.imdbId || null,
                tmdbId: normalized.tmdbId || null,
                traktId: normalized.traktId || null,
                contentType: normalized.type || "movie",
                videoId: normalized.videoId || null,
                season: normalized.season ?? null,
                episode: normalized.episode ?? null,
                positionMs: 100,
                durationMs: 100,
                updatedAt: Date.now()
              });
            } catch (error) {
              console.warn("Failed to save completed watch progress for already-watched item", error);
            }
          }
          if (
            isHoldActionScreenActive(this, loadToken, folderLoadToken) &&
            isSeriesTypeForContinueWatching(normalized.type) &&
            typeof this.refreshHomeContinueWatchingAfterSync === "function"
          ) {
            void this.refreshHomeContinueWatchingAfterSync().catch((error) => {
              console.warn("Failed to refresh Continue Watching after mark watched", error);
            });
          }
          return true;
        }
        let ok = false;
        try {
          ok = Boolean(await this.toggleContinueWatchingWatched(item, { prune: false }));
        } catch (error) {
          console.warn("Failed to mark continue watching item watched", error);
          ok = false;
        }
        if (!isHoldActionScreenActive(this, loadToken, folderLoadToken)) {
          return ok;
        }
        if (!ok) {
          if (this._cwHoldMutationToken === mutationToken) {
            this.allProgress = snapshot.allProgress;
            this.continueWatching = snapshot.continueWatching;
            this.continueWatchingDisplay = snapshot.continueWatchingDisplay;
            this.nextUpProgressCandidates = snapshot.nextUpProgressCandidates;
            this.olderNextUpItems = snapshot.olderNextUpItems;
            this.heroItem = snapshot.heroItem;
            this.watchedItems = snapshot.watchedItems;
            this.watchedTitleIds = buildWatchedTitleIdSet(this.watchedItems);
            this.render();
          }
          return false;
        }
        this.render();
        if (isSeriesTypeForContinueWatching(normalized.type) && typeof this.refreshHomeContinueWatchingAfterSync === "function") {
          void this.refreshHomeContinueWatchingAfterSync().catch((error) => {
            console.warn("Failed to refresh Continue Watching after mark watched", error);
          });
        }
        return true;
      }

      let removed = false;
      try {
        removed = Boolean(
          await this.removeContinueWatchingItem(item, {
            prune: Boolean(rewatchRunCard)
          })
        );
      } catch (error) {
        console.warn("Failed to remove continue watching item", error);
        if (isHoldActionScreenActive(this, loadToken, folderLoadToken) && this._cwHoldMutationToken === mutationToken) {
          this.allProgress = snapshot.allProgress;
          this.continueWatching = snapshot.continueWatching;
          this.continueWatchingDisplay = snapshot.continueWatchingDisplay;
          this.nextUpProgressCandidates = snapshot.nextUpProgressCandidates;
          this.olderNextUpItems = snapshot.olderNextUpItems;
          this.heroItem = snapshot.heroItem;
          this.render();
        }
        return false;
      }
      if (!removed) {
        if (rewatchRunCard && isHoldActionScreenActive(this, loadToken, folderLoadToken)) {
          this.render();
        }
        return false;
      }
      if (rewatchRunCard && isHoldActionScreenActive(this, loadToken, folderLoadToken)) {
        this.render();
      }
      if (
        isHoldActionScreenActive(this, loadToken, folderLoadToken) &&
        !normalized.isNextUp &&
        !isCloudContinueWatchingItem(normalized) &&
        isSeriesTypeForContinueWatching(normalized.type) &&
        typeof this.refreshHomeContinueWatchingAfterSync === "function"
      ) {
        void this.refreshHomeContinueWatchingAfterSync().catch((error) => {
          console.warn("Failed to refresh Continue Watching after remove", error);
        });
      }
      return true;
    },
    async togglePosterLibrary(item, options = {}) {
      if (!item?.id) {
        return false;
      }
      const sourceMode =
        options.sourceMode ?? this.posterHoldMenu?.librarySourceMode ?? "local";
      let saved;
      if (
        sourceMode !== "local" &&
        typeof libraryRepository?.toggleDefault === "function"
      ) {
        const result = await libraryRepository.toggleDefault({
          itemId: item.id,
          itemType: item.type || "movie",
          title: item.name || item.title || item.id || "Untitled",
          poster: item.poster || null,
          background: item.background || item.backdrop || null,
          description: item.description || "",
          releaseInfo: item.releaseInfo || "",
          imdbRating: item.imdbRating == null ? null : Number(item.imdbRating),
          genres: Array.isArray(item.genres) ? item.genres : [],
          imdbId: item.imdbId || item.ids?.imdb || null,
          tmdbId: item.tmdbId || item.ids?.tmdb || null,
          traktId: item.traktId || item.ids?.trakt || null,
          addonBaseUrl: item.addonBaseUrl || null
        });
        if (result?.requiresRemovalConfirmation) {
          return Boolean(await this.openPosterListPicker(item));
        }
        saved = Boolean(result?.isSavedInLibrary);
      } else {
        saved = await savedLibraryRepository.toggle({
          contentId: item.id,
          contentType: item.type || "movie",
          title: item.name || item.id || "Untitled",
          poster: item.poster || null,
          background: item.background || item.backdrop || null
        });
      }
      if (this.posterHoldMenu) {
        this.posterHoldMenu = { ...this.posterHoldMenu, isSaved: Boolean(saved) };
      }
      return true;
    },
    async togglePosterWatched(item, options = {}) {
      if (!item?.id) {
        return false;
      }
      const hasInitialWatched = typeof options?.initialWatched === "boolean";
      const watched = hasInitialWatched
        ? options.initialWatched
        : Boolean(
            this.posterHoldMenu?.isWatched ||
            isTitleItemWatched(item, this.watchedTitleIds) ||
            (await watchedItemsRepository.isWatched(item.id, { contentType: item.type || "movie" }).catch(() => false))
          );
      if (isSeriesTypeForContinueWatching(item.type)) {
        if (watched) {
          if (
            (await watchedSeriesReconciliationService.unmarkSeriesWatched(item.id, {
              contentType: item.type || "series"
            })) === false
          )
            return false;
        } else {
          const marked = await watchedSeriesReconciliationService.markSeriesWatched(item.id, item.type || "series", {
            title: item.name || item.id || "Untitled"
          });
          if (!marked) return false;
        }
        this.watchedItems = await watchedItemsRepository.getAll(2000).catch(() => this.watchedItems);
        this.watchedTitleIds = buildWatchedTitleIdSet(this.watchedItems);
        void this.refreshWatchedTitleState({ token: this.homeLoadToken });
        if (this.posterHoldMenu) {
          this.posterHoldMenu = { ...this.posterHoldMenu, isWatched: !watched };
        }
        return true;
      }
      if (watched) {
        if (
          (await watchedItemsRepository.unmark(item.id, {
            contentType: item.type || "movie",
            imdbId: item.imdbId || null,
            tmdbId: item.tmdbId || null,
            traktId: item.traktId || null,
            title: item.name || item.id || "Untitled"
          })) === false
        )
          return false;
        await watchProgressRepository.removeProgress(item.id, null).catch(() => false);
        this.watchedItems = Array.isArray(this.watchedItems)
          ? this.watchedItems.filter((entry) => !watchedItemsShareIdentity(entry, item))
          : [];
        this.watchedTitleIds = buildWatchedTitleIdSet(this.watchedItems);
        if (this.posterHoldMenu) {
          this.posterHoldMenu = { ...this.posterHoldMenu, isWatched: false };
        }
        return true;
      }
      if (
        (await watchedItemsRepository.mark({
          contentId: item.id,
          contentType: item.type || "movie",
          imdbId: item.imdbId || null,
          tmdbId: item.tmdbId || null,
          traktId: item.traktId || null,
          title: item.name || item.id || "Untitled",
          watchedAt: Date.now()
        })) === false
      )
        return false;
      await watchProgressRepository.saveProgress({
        contentId: item.id,
        imdbId: item.imdbId || null,
        tmdbId: item.tmdbId || null,
        traktId: item.traktId || null,
        contentType: item.type || "movie",
        videoId: null,
        season: null,
        episode: null,
        positionMs: 100,
        durationMs: 100,
        updatedAt: Date.now()
      });
      this.watchedItems = [
        {
          contentId: item.id,
          contentType: item.type || "movie",
          imdbId: item.imdbId || null,
          tmdbId: item.tmdbId || null,
          traktId: item.traktId || null,
          title: item.name || item.id || "Untitled",
          watchedAt: Date.now()
        },
        ...(Array.isArray(this.watchedItems) ? this.watchedItems.filter((entry) => !watchedItemsShareIdentity(entry, item)) : [])
      ];
      this.watchedTitleIds = buildWatchedTitleIdSet(this.watchedItems);
      if (this.posterHoldMenu) {
        this.posterHoldMenu = { ...this.posterHoldMenu, isWatched: true };
      }
      return true;
    },
    async activatePosterHoldMenuOption() {
      const item = this.getPosterHoldMenuItem();
      const options = this.getPosterHoldMenuOptions();
      const option = options[Math.max(0, Math.min(options.length - 1, Number(this.posterHoldMenu?.optionIndex || 0)))];
      if (!item || !option) {
        return false;
      }
      const pendingFocus = this.posterHoldMenu
        ? {
            rowIndex: Number(this.posterHoldMenu.rowIndex || 0),
            index: Number(this.posterHoldMenu.index || 0),
            rowKey: String(this.posterHoldMenu.rowKey || ""),
            itemId: String(this.posterHoldMenu.item?.id || "")
          }
        : null;
      if (option.action === "details") {
        if (pendingFocus) {
          const target = this.resolvePosterHoldRestoreTarget(pendingFocus);
          if (target) {
            this.rememberReturnFocusForNode(target);
          }
        }
        this.posterHoldMenu = null;
        this.holdMenuScrollState = null;
        this.unlockHomeHoldFocus();
        this.destroyHomeHoldDialog({
          afterExit: () =>
            Router.navigate("detail", {
              itemId: item.id,
              itemType: item.type || "movie",
              fallbackTitle: item.name || item.id || "Untitled",
              fallbackPoster: item.poster || "",
              fallbackBackground: item.background || item.backdrop || "",
              addonBaseUrl: item.addonBaseUrl || "",
              addonId: item.addonId || "",
              addonName: item.addonName || "",
              catalogType: item.catalogType || item.type || "movie"
            })
        });
        return true;
      }
      if (option.action === "manageLists") {
        this.destroyHomeHoldDialog();
        return this.openPosterListPicker(item);
      }
      if (option.action !== "toggleLibrary" && option.action !== "toggleWatched") {
        return false;
      }
      const loadToken = this.homeLoadToken;
      const folderLoadToken = this.folderLoadToken;

      if (option.action === "toggleLibrary") {
        const sourceMode = this.posterHoldMenu?.librarySourceMode || "local";
        this.destroyHomeHoldDialog();
        this.posterHoldMenu = null;
        this.pendingPosterHoldFocus = pendingFocus;
        this.restorePosterHoldMenuFocus();
        this.holdMenuScrollState = null;
        let ok = false;
        try {
          ok = Boolean(await this.togglePosterLibrary(item, { sourceMode }));
        } catch (error) {
          console.warn("Failed to toggle poster library state", error);
          ok = false;
        }
        if (isHoldActionScreenActive(this, loadToken, folderLoadToken)) {
          this.render();
        }
        return ok;
      }

      const initialWatched = Boolean(this.posterHoldMenu?.isWatched);
      const currentWatchedItems = Array.isArray(this.watchedItems) ? this.watchedItems : [];
      const removedWatchedEntries = currentWatchedItems.filter((entry) => watchedItemsShareIdentity(entry, item));
      const inContinueWatching =
        !initialWatched &&
        Array.isArray(this.continueWatchingDisplay) &&
        this.continueWatchingDisplay.some((entry) => watchedItemsShareIdentity(entry, item));
      const cwMutationToken = inContinueWatching ? (this._cwHoldMutationToken = (this._cwHoldMutationToken || 0) + 1) : null;
      const cwSnapshot = inContinueWatching
        ? {
            allProgress: Array.isArray(this.allProgress) ? [...this.allProgress] : [],
            continueWatching: Array.isArray(this.continueWatching) ? [...this.continueWatching] : [],
            continueWatchingDisplay: Array.isArray(this.continueWatchingDisplay) ? [...this.continueWatchingDisplay] : [],
            nextUpProgressCandidates: Array.isArray(this.nextUpProgressCandidates) ? [...this.nextUpProgressCandidates] : [],
            olderNextUpItems: Array.isArray(this.olderNextUpItems) ? [...this.olderNextUpItems] : [],
            heroItem: this.heroItem
          }
        : null;
      if (initialWatched) {
        this.watchedItems = currentWatchedItems.filter((entry) => !watchedItemsShareIdentity(entry, item));
      } else {
        this.watchedItems = [
          {
            contentId: item.id,
            contentType: item.type || "movie",
            imdbId: item.imdbId || null,
            tmdbId: item.tmdbId || null,
            traktId: item.traktId || null,
            title: item.name || item.id || "Untitled",
            watchedAt: Date.now()
          },
          ...currentWatchedItems.filter((entry) => !watchedItemsShareIdentity(entry, item))
        ];
      }
      this.watchedTitleIds = buildWatchedTitleIdSet(this.watchedItems);
      if (inContinueWatching && typeof this.pruneContinueWatchingItem === "function") {
        this.pruneContinueWatchingItem({
          contentId: item.id,
          type: item.type || "movie",
          imdbId: item.imdbId || null,
          tmdbId: item.tmdbId || null,
          traktId: item.traktId || null,
          videoId: null
        });
      }

      // Restore card focus before render() so both HomeScreen and FolderDetailScreen
      // keep live focus on the card while remote provider writes settle in the background.
      this.destroyHomeHoldDialog();
      this.posterHoldMenu = null;
      this.pendingPosterHoldFocus = pendingFocus;
      this.restorePosterHoldMenuFocus();
      this.holdMenuScrollState = null;
      this.render();

      let ok = false;
      try {
        ok = Boolean(await this.togglePosterWatched(item, { initialWatched }));
      } catch (error) {
        console.warn("Failed to toggle poster watched state", error);
        ok = false;
      }
      if (!isHoldActionScreenActive(this, loadToken, folderLoadToken)) {
        return ok;
      }
      if (!ok) {
        const latestWatchedItems = Array.isArray(this.watchedItems) ? this.watchedItems : [];
        if (initialWatched) {
          const existing = latestWatchedItems.filter((entry) => !watchedItemsShareIdentity(entry, item));
          this.watchedItems = [...removedWatchedEntries, ...existing];
        } else {
          this.watchedItems = latestWatchedItems.filter((entry) => !watchedItemsShareIdentity(entry, item));
        }
        this.watchedTitleIds = buildWatchedTitleIdSet(this.watchedItems);
        if (cwSnapshot && this._cwHoldMutationToken === cwMutationToken) {
          this.allProgress = cwSnapshot.allProgress;
          this.continueWatching = cwSnapshot.continueWatching;
          this.continueWatchingDisplay = cwSnapshot.continueWatchingDisplay;
          this.nextUpProgressCandidates = cwSnapshot.nextUpProgressCandidates;
          this.olderNextUpItems = cwSnapshot.olderNextUpItems;
          this.heroItem = cwSnapshot.heroItem;
        }
      }
      this.render();
      return ok;
    },
    openContinueWatchingFromNode(node) {
      const item = this.getContinueWatchingItemFromNode(node);
      this.rememberReturnFocusForNode(node);
      this.openContinueWatchingSelection(item);
    }
  };
}
