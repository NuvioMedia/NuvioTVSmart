import * as internals from "./metaDetailsScreenContext.js";

// Android draws the page as soon as the metadata is ready and applies Trakt,
// Simkl or MDBList data when it arrives, which "can take long or never finish".
// Local and cached data answers within this time, so it still lands in the
// first paint.
const DETAIL_TRACKING_GRACE_MS = 150;
// Android opens the streams of a Continue Watching card without loading the
// details, so a slow addon can only hold them for this long.
const CONTINUE_WATCHING_META_WAIT_MS = 4500;

export function createMetaDetailsScreenMethods03() {
  const {
    metaRepository,
    mdbListRepository,
    metaWithRouteExternalIds,
    watchProgressRepository,
    savedLibraryRepository,
    watchedItemsRepository,
    detailWatchedEnrichmentService,
    TmdbService,
    TmdbMetadataService,
    LayoutPreferences,
    TmdbSettingsStore,
    isWatchProgressInProgress,
    normalizeEpisodes,
    isSimklProgressSourceSelected,
    getDetailAllProgressPromise,
    hasCompletedSimklMovieProgress,
    hasInProgressSimklMovieProgress,
    buildResumeContentIds,
    isSeriesDetailMeta,
    buildDetailContentReference,
    isDetailTitleWatched,
    extractCast,
    withTimeout,
    addonRatingsBySeason,
    mergeSeasonRatings,
    resolveTrailerSource,
    buildYoutubeEmbedUrl
  } = internals;

  return {
    async loadDetail() {
      const token = this.detailLoadToken;
      this.detailEnrichmentComplete = false;
      let { itemId, itemType = "movie", fallbackTitle = "Untitled" } = this.params || {};
      if (!itemId) {
        this.renderError("Item id mancante.");
        return;
      }

      const sourceItemId = itemId;
      const sourceAddonBaseUrl = String(this.params?.addonBaseUrl || "").trim();
      // Match Android's MetaPreview.apiType semantics: the type declared by the
      // individual meta wins, while the catalog type is only a fallback. An
      // aggregator may expose a `channel` catalog whose entries are `tv`; using
      // the row type here makes the original TV addon miss both meta and streams.
      const sourceItemType = String(itemType || this.params?.catalogType).trim() || "movie";
      const canonicalItemId = await this.resolveCanonicalDetailItemId(itemId, itemType);
      if (token !== this.detailLoadToken) {
        return;
      }
      if (canonicalItemId && canonicalItemId !== itemId) {
        this.params = {
          ...(this.params || {}),
          itemId: canonicalItemId,
          originalItemId: this.params?.originalItemId || itemId
        };
        itemId = canonicalItemId;
      }

      const loadMeta = async () => {
        const globalResultPromise = metaRepository.getMetaFromAllAddons(itemType, itemId);
        if (sourceAddonBaseUrl && LayoutPreferences.get().preferExternalMetaAddonDetail !== false) {
          const sourceResultPromise = metaRepository.getMeta(sourceAddonBaseUrl, sourceItemType, sourceItemId);
          const sourceResult = await withTimeout(sourceResultPromise, 1800, {
            status: "error",
            message: "timeout"
          });
          if (sourceResult.status === "success") {
            const sourceMeta = sourceResult.data || {};
            // Android: a series without numbered episodes takes them from the next addon that has them.
            const sourceLacksEpisodes =
              String(sourceMeta.type || sourceItemType || "").toLowerCase() === "series" &&
              !(Array.isArray(sourceMeta.videos) ? sourceMeta.videos : []).some((video) => video?.season != null || video?.episode != null);
            if (!sourceMeta.background || sourceLacksEpisodes) {
              // Only the artwork can be skipped when the other addons are slow.
              const ownerResult = sourceLacksEpisodes
                ? await globalResultPromise
                : await withTimeout(globalResultPromise, 2200, {
                    status: "error",
                    message: "timeout"
                  });
              if (ownerResult.status === "success") {
                const ownerMeta = ownerResult.data || {};
                return {
                  status: "success",
                  data: {
                    ...ownerMeta,
                    ...sourceMeta,
                    id: sourceMeta.id || ownerMeta.id || sourceItemId,
                    type: sourceMeta.type || ownerMeta.type || sourceItemType,
                    poster: sourceMeta.poster || ownerMeta.poster || null,
                    background: sourceMeta.background || ownerMeta.background || null,
                    logo: sourceMeta.logo || ownerMeta.logo || null,
                    description: sourceMeta.description || ownerMeta.description || "",
                    genres: Array.isArray(sourceMeta.genres) && sourceMeta.genres.length ? sourceMeta.genres : ownerMeta.genres || [],
                    videos:
                      Array.isArray(sourceMeta.videos) && sourceMeta.videos.length && !sourceLacksEpisodes
                        ? sourceMeta.videos
                        : ownerMeta.videos || sourceMeta.videos || []
                  }
                };
              }
            }
            return sourceResult;
          }
          // Android falls back to the catalog addon when the others have nothing.
          const globalResult = await globalResultPromise;
          return globalResult.status === "success" ? globalResult : sourceResultPromise;
        }
        return globalResultPromise;
      };
      // Android keeps the loading state until the addons answer or their requests time out.
      const metaPromise = this.params?.autoOpenContinueWatching
        ? withTimeout(loadMeta(), CONTINUE_WATCHING_META_WAIT_MS, { status: "error", message: "timeout" })
        : loadMeta();
      const ratingsPromise = metaPromise
        .then((result) => {
          if (token !== this.detailLoadToken || result.status !== "success") return null;
          return mdbListRepository.getRatingsForMeta(metaWithRouteExternalIds(result.data, this.params), itemId, itemType);
        })
        .catch(() => null);
      const seriesRatingsPromise = metaPromise
        .then((result) => {
          if (token !== this.detailLoadToken || result.status !== "success") return null;
          const episodes = normalizeEpisodes(result.data?.videos || [], result.data?.type || itemType);
          if (!episodes.length || !isSeriesDetailMeta(result.data, episodes)) return null;
          return withTimeout(this.fetchSeriesRatingsBySeason(result.data, episodes), 5000, {});
        })
        .catch(() => null);
      const trackingPromise = Promise.all([
        watchProgressRepository.getResumeByContentId(itemId),
        watchedItemsRepository.isWatched(itemId, { contentType: itemType }),
        getDetailAllProgressPromise(),
        watchedItemsRepository.getAll()
      ]);
      // It can fail before the metadata arrives; applyTracking below reports it.
      trackingPromise.catch(() => {});
      const [metaResult, isSaved] = await Promise.all([metaPromise, savedLibraryRepository.isSaved(itemId)]);
      const meta =
        metaResult.status === "success"
          ? metaResult.data
          : {
              id: itemId,
              type: itemType,
              name: fallbackTitle,
              poster: this.params?.fallbackPoster || null,
              background: this.params?.fallbackBackground || null,
              description: ""
            };
      if (token !== this.detailLoadToken) {
        return;
      }
      this.resumeContentIds = buildResumeContentIds(meta, this.params);
      this.isSavedInLibrary = isSaved;
      this.meta = meta;
      this.episodes = normalizeEpisodes(meta?.videos || [], meta?.type || itemType);
      this.castItems = extractCast(meta);
      this.isMarkedWatched = false;
      this.resumeProgress = null;
      this.nextEpisodeToWatch = null;
      this.buildEpisodeState([], []);
      this.selectedSeason = this.resolveInitialSelectedSeason(null, []);
      const initialSeason = this.selectedSeason;

      const applyTracking = async () => {
        const [initialProgress, watchedItem, allProgressItems, allWatchedItems] = await trackingPromise;
        const projectedTitleWatched = await isDetailTitleWatched(itemId, itemType, meta, allWatchedItems);
        let progress = initialProgress;
        if (!progress && this.resumeContentIds.length > 1 && token === this.detailLoadToken) {
          progress = await watchProgressRepository.getResumeByContentIds(this.resumeContentIds).catch((error) => {
            console.warn("Detail resume lookup failed", error);
            return null;
          });
        }
        if (token !== this.detailLoadToken) {
          return;
        }
        const detailContentReference = buildDetailContentReference(itemId, this.meta, this.params);
        this.isMarkedWatched = Boolean(
          projectedTitleWatched ||
          (watchedItem && !hasInProgressSimklMovieProgress(allProgressItems, detailContentReference)) ||
          hasCompletedSimklMovieProgress(allProgressItems, detailContentReference) ||
          (progress && Number(progress.durationMs || 0) > 0 && Number(progress.positionMs || 0) >= Number(progress.durationMs || 0))
        );
        const latestProgress = isSeriesDetailMeta(this.meta, this.episodes)
          ? this.getLatestSeriesProgress(progress, allProgressItems)
          : progress;
        this.resumeProgress = latestProgress && isWatchProgressInProgress(latestProgress) ? latestProgress : null;
        const progressItemsForDetail = this.resumeProgress ? [this.resumeProgress, ...allProgressItems] : allProgressItems;
        this.buildEpisodeState(progressItemsForDetail, allWatchedItems, this.enrichedWatchedState);
        this.nextEpisodeToWatch = this.computeNextEpisodeToWatch(latestProgress);
        // Android follows the progress until the viewer picks a season.
        if (this.selectedSeason === initialSeason) {
          this.selectedSeason = this.resolveInitialSelectedSeason(latestProgress, progressItemsForDetail);
        }
      };
      const trackingApplied = applyTracking().then(
        () => true,
        (error) => {
          console.warn("Detail tracking state load failed", error);
          return true;
        }
      );
      const trackingReady = await withTimeout(trackingApplied, DETAIL_TRACKING_GRACE_MS, false);
      if (token !== this.detailLoadToken) {
        return;
      }
      this.selectedRatingSeason = this.selectedRatingSeason || this.selectedSeason || 1;
      this.moreLikeThisItems = [];
      this.moreLikeThisSource = null;
      this.collectionItems = [];
      this.collectionName = "";
      this.streamItems = [];
      const baseTrailerSource = resolveTrailerSource(meta);
      if (this.trailerHandoff?.url) {
        this.trailerSource = {
          kind: "video",
          url: String(this.trailerHandoff.url),
          ytId: String(this.trailerHandoff.ytId || baseTrailerSource?.ytId || "")
        };
      } else if (this.trailerHandoff?.ytId && String(baseTrailerSource?.ytId || "") !== String(this.trailerHandoff.ytId)) {
        const embedUrl = typeof buildYoutubeEmbedUrl === "function" ? buildYoutubeEmbedUrl(this.trailerHandoff.ytId) : "";
        this.trailerSource = {
          kind: "youtube",
          ytId: String(this.trailerHandoff.ytId),
          embedUrl
        };
      } else {
        this.trailerSource = baseTrailerSource;
      }
      if (isSeriesDetailMeta(meta, this.episodes)) {
        this.seriesRatingsBySeason = {};
      } else {
        this.seriesRatingsBySeason = {};
      }
      this.render(meta);
      this.applyPreferredEpisodeFocus?.();
      void this.refreshLibraryMembership(token);
      this.refreshRatingSource();
      // Both start playback from the resume point, so they need the tracking data.
      const startRequestedPlayback = () => {
        this.maybeAutoOpenContinueWatchingStream();
        this.maybePlayOnLoad(token);
      };
      if (trackingReady) {
        startRequestedPlayback();
      } else {
        void trackingApplied.then(() => {
          if (token !== this.detailLoadToken) return;
          this.updateRenderedDetailSections(this.meta);
          this.applyPreferredEpisodeFocus?.();
          startRequestedPlayback();
        });
      }
      void this.refreshTrailerSource(meta, token);
      void this.loadTraktComments({ force: true });

      this.loadDetailEnrichments(meta, token, ratingsPromise, seriesRatingsPromise);
    },
    loadDetailEnrichments(meta, token, ratingsPromise = null, seriesRatingsPromise = Promise.resolve(null)) {
      if (token !== this.detailLoadToken) return;
      this.detailEnrichmentComplete = false;
      // Match Android TV: recommendations are an independent detail-page job.
      // Starting them from the base meta keeps slower artwork/credits enrichment
      // (and its optional cast fallback) from delaying or starving this section.
      void withTimeout(this.fetchMoreLikeThis(meta), 5000, [])
        .then((items) => {
          if (token !== this.detailLoadToken) {
            return;
          }
          this.moreLikeThisItems = Array.isArray(items) ? items : [];
          this.updateRenderedDetailSections(this.meta || meta);
        })
        .catch((error) => {
          console.warn("More like this background load failed", error);
        });

      // Background enrichments: do not block initial screen rendering.
      (async () => {
        const enrichedMeta = await this.enrichMeta(meta);
        if (token !== this.detailLoadToken) {
          return;
        }

        // Metadata can arrive after a watched-state edit on the visible page.
        const currentTracking = await withTimeout(
          Promise.all([getDetailAllProgressPromise(), watchedItemsRepository.getAll()]).catch((error) => {
            console.warn("Detail tracking state refresh failed", error);
            return null;
          }),
          DETAIL_TRACKING_GRACE_MS,
          null
        );
        if (token !== this.detailLoadToken) {
          return;
        }
        this.meta = enrichedMeta || meta;
        this.episodes = normalizeEpisodes(this.meta?.videos || [], this.meta?.type || this.params?.itemType);
        this.castItems = extractCast(this.meta);
        // Without an answer yet the page keeps the state it has: loadDetail
        // applies the tracking data when it arrives.
        if (currentTracking) {
          const [currentProgressItems, currentWatchedItems] = currentTracking;
          const latestProgress = isSeriesDetailMeta(this.meta, this.episodes)
            ? this.getLatestSeriesProgress(this.resumeProgress, currentProgressItems)
            : this.resumeProgress;
          this.resumeProgress = latestProgress && isWatchProgressInProgress(latestProgress) ? latestProgress : null;
          const currentProgressItemsForDetail = this.resumeProgress ? [this.resumeProgress, ...currentProgressItems] : currentProgressItems;
          this.buildEpisodeState(currentProgressItemsForDetail, currentWatchedItems, this.enrichedWatchedState);
          if (!this.isBackNavigation)
            this.selectedSeason = this.resolveInitialSelectedSeason(latestProgress, currentProgressItemsForDetail);
          this.nextEpisodeToWatch = this.computeNextEpisodeToWatch(latestProgress);
        }
        if (!this.isTrailerPlaying && !this.trailerHandoff && this.trailerSource?.kind !== "video") {
          this.trailerSource = resolveTrailerSource(this.meta);
        }
        if (!this.castItems.length) {
          const fallbackCast = await withTimeout(this.fetchTmdbCastFallback(this.meta), 3200, []);
          if (token !== this.detailLoadToken) {
            return;
          }
          if (Array.isArray(fallbackCast) && fallbackCast.length) {
            this.castItems = fallbackCast;
          }
        }
        this.selectedRatingSeason = this.selectedRatingSeason || this.selectedSeason || 1;
        this.updateRenderedDetailSections(this.meta);
        this.applyPreferredEpisodeFocus?.();
        void this.loadMdbListRatings(this.meta, token, ratingsPromise);
        void this.refreshTrailerSource(this.meta, token);
        void this.loadTraktComments({ force: true });

        const tasks = [];
        const simklProgressSourceSelected = isSimklProgressSourceSelected();
        if (isSeriesDetailMeta(this.meta, this.episodes)) {
          tasks.push(seriesRatingsPromise.then((ratings) => ratings || withTimeout(this.fetchSeriesRatingsBySeason(this.meta), 5000, {})));
          const traktId = this.meta?.ids?.trakt;
          if (traktId && !simklProgressSourceSelected) {
            tasks.push(
              withTimeout(
                detailWatchedEnrichmentService.enrichSeriesWatchedState(this.episodes, this.params?.itemId, traktId),
                4500,
                new Map()
              )
            );
          }
        } else {
          tasks.push(withTimeout(this.fetchMovieCollection(this.meta), 5000, { items: [], name: "" }));
          const movieTraktId = this.meta?.ids?.trakt;
          if (movieTraktId && !simklProgressSourceSelected) {
            tasks.push(withTimeout(detailWatchedEnrichmentService.enrichMovieWatchedState(this.params?.itemId, movieTraktId), 4500, null));
          }
        }
        const results = await Promise.all(tasks);
        if (token !== this.detailLoadToken) {
          return;
        }
        if (isSeriesDetailMeta(this.meta, this.episodes)) {
          this.seriesRatingsBySeason = mergeSeasonRatings(addonRatingsBySeason(this.episodes), results[0] || {});
          if (this.meta?.ids?.trakt && results[1] instanceof Map) {
            const [latestProgressItems, latestWatchedItems] = await Promise.all([
              getDetailAllProgressPromise(),
              watchedItemsRepository.getAll()
            ]);
            if (token !== this.detailLoadToken) {
              return;
            }
            this.enrichedWatchedState = results[1];
            this.buildEpisodeState(latestProgressItems, latestWatchedItems, this.enrichedWatchedState);
            this.updateRenderedDetailSections(this.meta);
          }
        } else {
          this.collectionItems = Array.isArray(results[0]?.items) ? results[0].items : [];
          this.collectionName = results[0]?.name || "";
          if (this.meta?.ids?.trakt && results[1]) {
            this.enrichedMovieState = results[1];
            this.isMarkedWatched = Boolean(this.enrichedMovieState?.isWatched);
            this.updateRenderedDetailSections(this.meta);
          }
        }
        this.detailEnrichmentComplete = true;
        this.updateRenderedDetailSections(this.meta);
      })().catch((error) => {
        console.warn("Detail background enrichment failed", error);
      });
    },
    async resolveCanonicalDetailItemId(itemId, itemType = "movie") {
      const rawItemId = String(itemId || "").trim();
      if (!/^tmdb:/i.test(rawItemId)) {
        return rawItemId;
      }
      try {
        const tmdbId = await TmdbService.ensureTmdbId(rawItemId, itemType);
        if (!tmdbId) {
          return rawItemId;
        }
        const enrichment = await TmdbMetadataService.fetchEnrichment({
          tmdbId,
          contentType: itemType,
          language: TmdbSettingsStore.get().language
        });
        const imdbId = String(enrichment?.imdbId || "").trim();
        return imdbId || rawItemId;
      } catch (error) {
        console.warn("Detail TMDB canonical id resolve failed", error);
        return rawItemId;
      }
    }
  };
}
