import { trackingErrorMessage } from "../../components/trackingErrorMessage.js";
import { membershipHasSavedItemForSource, toggleMembershipSelection } from "../../../core/tracking/trackingLibraryMembership.js";
import { SimklSyncService } from "../../../data/repository/simklSyncService.js";
import { ProfileManager } from "../../../core/profile/profileManager.js";
import { contentTextDirection } from "../../../core/util/contentTextDirection.js";
import * as internals from "./metaDetailsScreenContext.js";

export function createMetaDetailsScreenMethods15() {
  const {
    watchProgressRepository,
    watchedItemsRepository,
    libraryRepository,
    detailWatchedEnrichmentService,
    watchedSeriesReconciliationService,
    TraktSettingsStore,
    TraktAuthService,
    isWatchProgressInProgress,
    SIMKL_DESTRUCTIVE_REMOVAL_MESSAGE,
    t,
    getDetailAllProgressPromise,
    hasCompletedSimklMovieProgress,
    hasInProgressSimklMovieProgress,
    isSeriesDetailMeta,
    buildDetailContentReference,
    isDetailTitleWatched,
    resolveMetaImdbId,
    resolveMetaTmdbId,
    resolveMetaTraktId,
    escapeHtml,
    resolveTrailerItems
  } = internals;

  return {
    async refreshEpisodePlaybackState() {
      detailWatchedEnrichmentService.invalidateCache(this.params?.itemId);
      const [progress, allProgressItems, allWatchedItems, watchedItem] = await Promise.all([
        watchProgressRepository.getResumeByContentIds(this.resumeContentIds?.length ? this.resumeContentIds : [this.params?.itemId]),
        getDetailAllProgressPromise(),
        watchedItemsRepository.getAll(),
        watchedItemsRepository.isWatched(this.params?.itemId, {
          contentType: this.params?.itemType
        })
      ]);
      const projectedTitleWatched = await isDetailTitleWatched(this.params?.itemId, this.params?.itemType, this.meta, allWatchedItems);
      const latestProgress = isSeriesDetailMeta(this.meta, this.episodes)
        ? this.getLatestSeriesProgress(progress, allProgressItems)
        : progress;
      this.resumeProgress = latestProgress && isWatchProgressInProgress(latestProgress) ? latestProgress : null;
      const detailContentReference = buildDetailContentReference(this.params?.itemId, this.meta, this.params);
      this.isMarkedWatched = Boolean(
        projectedTitleWatched ||
        (watchedItem && !hasInProgressSimklMovieProgress(allProgressItems, detailContentReference)) ||
        hasCompletedSimklMovieProgress(allProgressItems, detailContentReference) ||
        (progress && Number(progress.durationMs || 0) > 0 && Number(progress.positionMs || 0) >= Number(progress.durationMs || 0))
      );
      const progressItemsForDetail = this.resumeProgress ? [this.resumeProgress, ...allProgressItems] : allProgressItems;
      this.buildEpisodeState(progressItemsForDetail, allWatchedItems, this.enrichedWatchedState);
      this.nextEpisodeToWatch = this.computeNextEpisodeToWatch(latestProgress);
    },
    async setEpisodeRewatchState(episode, rewatched) {
      if (!episode?.id || !this.isEpisodeMarkedWatched(episode)) return false;
      const profileId = ProfileManager.getActiveProfileId();
      const token = this.detailLoadToken;
      const current = () => ProfileManager.getActiveProfileId() === profileId && this.detailLoadToken === token;
      const providerIds = {
        imdbId: resolveMetaImdbId(this.meta, this.params),
        tmdbId: resolveMetaTmdbId(this.meta, this.params),
        traktId: resolveMetaTraktId(this.meta, this.params)
      };
      const item = {
        contentId: this.params?.itemId,
        ...providerIds,
        contentType: "series",
        title: this.meta?.name || this.params?.fallbackTitle || episode.title || "Untitled",
        season: episode.season,
        episode: episode.episode,
        videoId: episode.id,
        watchedAt: Date.now()
      };
      let message = null;
      let isError = true;
      try {
        const outcome = rewatched ? await SimklSyncService.markRewatched(item) : await SimklSyncService.unmarkRewatched(item);
        if (!rewatched) {
          message = t("detail_episode_marked_not_rewatched", {}, "Episode marked as not rewatched");
          isError = false;
        } else if (outcome === "recorded") {
          message = t("detail_episode_marked_rewatched", {}, "Episode marked as rewatched");
          isError = false;
        } else if (outcome === "too_soon") {
          message = t(
            "detail_rewatch_too_soon",
            {},
            "Simkl did not record this rewatch: the episode was watched less than 48 hours ago."
          );
        } else {
          message = t("detail_rewatch_not_recorded", {}, "Simkl did not record this rewatch.");
        }
      } catch (error) {
        console.warn("Simkl rewatch update failed", error);
        message = t("detail_error_update_episode_watched_failed", {}, "Failed to update episode watched status");
      }
      if (!current()) return false;
      this.showDetailMessage(message, isError);
      await this.refreshEpisodePlaybackState();
      if (!current()) return false;
      this.episodeHoldMenu = null;
      this.syncEpisodePlaybackDom([episode]);
      return true;
    },
    async setEpisodeWatchedState(episode, watched) {
      const profileId = ProfileManager.getActiveProfileId();
      const token = this.detailLoadToken;
      const current = () => ProfileManager.getActiveProfileId() === profileId && this.detailLoadToken === token;
      if (!episode?.id) {
        return false;
      }
      const providerIds = {
        imdbId: resolveMetaImdbId(this.meta, this.params),
        tmdbId: resolveMetaTmdbId(this.meta, this.params),
        traktId: resolveMetaTraktId(this.meta, this.params)
      };
      if (watched) {
        if (
          (await watchedItemsRepository.mark({
            contentId: this.params?.itemId,
            ...providerIds,
            contentType: "series",
            title: this.meta?.name || this.params?.fallbackTitle || episode.title || "Untitled",
            season: episode.season,
            episode: episode.episode,
            videoId: episode.id,
            released: episode.released,
            watchedAt: Date.now()
          })) === false ||
          !current()
        )
          return false;
        await watchProgressRepository.saveProgress({
          contentId: this.params?.itemId,
          ...providerIds,
          contentType: "series",
          videoId: episode.id,
          season: episode.season,
          episode: episode.episode,
          positionMs: 100,
          durationMs: 100,
          updatedAt: Date.now()
        });
      } else {
        if (
          (await watchedItemsRepository.unmark(this.params?.itemId, {
            ...providerIds,
            contentType: "series",
            season: episode.season,
            episode: episode.episode,
            videoId: episode.id
          })) === false ||
          !current()
        )
          return false;
        await watchProgressRepository.removeProgress(this.params?.itemId, episode.id);
      }
      if (!current()) return false;
      if (isSeriesDetailMeta(this.meta, this.episodes)) {
        await watchedSeriesReconciliationService.reconcile(this.params?.itemId, this.params?.itemType || this.meta?.type || "series", {
          meta: this.meta,
          completedEpisode: watched
            ? {
                season: episode.season,
                episode: episode.episode
              }
            : null
        });
      }
      if (!current()) return false;
      await this.refreshEpisodePlaybackState();
      if (!current()) return false;
      this.episodeHoldMenu = null;
      this.syncEpisodePlaybackDom([episode]);
      return true;
    },
    async activateEpisodeHoldMenuOption() {
      const episode = this.getEpisodeHoldMenuEpisode();
      const options = this.getEpisodeHoldMenuOptions();
      const option = options[Math.max(0, Math.min(options.length - 1, Number(this.episodeHoldMenu?.optionIndex || 0)))];
      if (!episode || !option) {
        return false;
      }
      if (option.action === "play") {
        this.closeEpisodeHoldMenu({ restoreFocus: false });
        return this.startEpisodeFromHoldMenu(episode);
      }
      if (option.action === "playFromBeginning") {
        this.closeEpisodeHoldMenu({ restoreFocus: false });
        return this.startEpisodeFromHoldMenu(episode, { startOver: true });
      }
      if (option.action === "playManually") {
        this.closeEpisodeHoldMenu({ restoreFocus: false });
        return this.startEpisodeFromHoldMenu(episode, { manualSelection: true });
      }
      if (option.action === "rateEpisode") {
        return this.openEpisodeRatingDialog(episode);
      }
      if (option.action === "toggleWatched") {
        this.closeEpisodeHoldMenu({ restoreFocus: false });
        return this.setEpisodeWatchedState(episode, !this.isEpisodeMarkedWatched(episode));
      }
      if (option.action === "markRewatched" || option.action === "unmarkRewatched") {
        this.closeEpisodeHoldMenu({ restoreFocus: false });
        return this.setEpisodeRewatchState(episode, option.action === "markRewatched");
      }
      if (option.action === "markSeasonWatched" || option.action === "markSeasonUnwatched") {
        this.closeEpisodeHoldMenu({ restoreFocus: false });
        return this.setSeasonWatchedState(episode.season, option.action === "markSeasonWatched");
      }
      if (option.action === "markPreviousWatched") {
        this.closeEpisodeHoldMenu({ restoreFocus: false });
        return this.markPreviousEpisodesWatched(episode);
      }
      return false;
    },
    async activateSeasonHoldMenuOption() {
      const season = this.getSeasonHoldMenuSeason();
      const options = this.getSeasonHoldMenuOptions();
      const option = options[Math.max(0, Math.min(options.length - 1, Number(this.seasonHoldMenu?.optionIndex || 0)))];
      if (season == null || !option) {
        return false;
      }
      if (option.action === "markPreviousSeasonsWatched") {
        this.closeSeasonHoldMenu({ restoreFocus: false });
        return this.markPreviousSeasonsWatched(season);
      }
      if (option.action === "markSeasonWatched" || option.action === "markSeasonUnwatched") {
        this.closeSeasonHoldMenu({ restoreFocus: false });
        return this.setSeasonWatchedState(season, option.action === "markSeasonWatched");
      }
      return false;
    },
    async activateHeroOptionsMenu(actionOverride = "") {
      if (this.heroPlayMenu) {
        this.closeHeroMenus({ restoreFocus: false });
        await this.playDefaultFromHero({
          startOver: actionOverride === "playFromBeginning",
          manualSelection: actionOverride === "playManually"
        });
        return true;
      }
      if (!this.libraryListMenu) {
        return false;
      }
      const action = String(actionOverride || "");
      if (action.startsWith("toggleLibraryList:")) {
        const key = action.slice("toggleLibraryList:".length);
        const toggled = toggleMembershipSelection(this.libraryListMenu.tabs, this.libraryListMenu.membership, key);
        this.libraryListMenu.membership = toggled.membership;
        const wasDestructive = this.libraryListMenu.destructiveRemovalRequired;
        this.libraryListMenu.destructiveRemovalRequired = false;
        if (wasDestructive) {
          this.mountLibraryListDialog();
        } else {
          // Update the checks in place: a remount would move focus back to the first list.
          this.libraryListMenu.tabs.forEach((tab) =>
            this.detailHoldDialog?.setButtonSelected?.(`toggleLibraryList:${tab.key}`, Boolean(this.libraryListMenu.membership[tab.key]))
          );
        }
        return true;
      }
      if (action === "saveLibraryLists" || action === "confirmDestructiveSimklRemoval") {
        this.libraryMembershipMutationToken = (this.libraryMembershipMutationToken || 0) + 1;
        try {
          await libraryRepository.applyMembershipChanges(
            this.libraryListMenu.item,
            {
              desiredMembership: this.libraryListMenu.membership || {},
              initialMembership: this.libraryListMenu.initialMembership
            },
            {
              destructiveRemovalConfirmed: action === "confirmDestructiveSimklRemoval",
              sourceMode: this.libraryListMenu.sourceMode
            }
          );
          this.isSavedInLibrary = membershipHasSavedItemForSource(this.libraryListMenu.membership || {}, this.libraryListMenu.sourceMode);
          this.closeHeroMenus({ restoreFocus: false });
          this.syncDetailActionButtons();
        } catch (error) {
          console.warn("Failed to update library lists", error);
          this.libraryListMenu.destructiveRemovalRequired = error?.code === "SIMKL_DESTRUCTIVE_REMOVAL_REQUIRED";
          this.libraryListMenu.error = this.libraryListMenu.destructiveRemovalRequired
            ? SIMKL_DESTRUCTIVE_REMOVAL_MESSAGE
            : trackingErrorMessage(error, null) || t("detail_lists_save_failed", {}, "Could not save list changes.");
          this.mountLibraryListDialog();
        }
        return true;
      }
      return false;
    },
    shouldRenderCommentsSection() {
      return Boolean(
        TraktSettingsStore.get().showMetaComments && TraktAuthService.isAuthenticated() && this.supportsTraktComments(this.meta)
      );
    },
    renderStandaloneCommentsSection() {
      if (!this.shouldRenderCommentsSection()) {
        return "";
      }
      return this.renderCommentsSection();
    },
    renderTrailerRail(trailerItems = resolveTrailerItems(this.meta), kind = "series") {
      const items = Array.isArray(trailerItems) ? trailerItems : [];
      if (!items.length) {
        return `<div class="series-insight-empty">${escapeHtml(t("detail.noTrailers", {}, "No trailers available."))}</div>`;
      }
      const fallbackThumbnail = String(this.meta?.background || this.meta?.backdrop || this.meta?.poster || "").trim();
      const cards = items
        .map((trailer, index) => {
          const ytId = String(trailer.ytId || "").trim();
          const directUrl = String(trailer.url || "").trim();
          const title = trailer.name || trailer.type || t("detail_tab_trailer", {}, "Trailer");
          const description = String(trailer.description || "")
            .split(/\r\n|\r|\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .join(" • ");
          const subtitle =
            description || [trailer.type, trailer.lang ? String(trailer.lang).toUpperCase() : ""].filter(Boolean).join(" • ");
          const thumbnail =
            String(trailer.thumbnail || "").trim() || (ytId ? `https://img.youtube.com/vi/${ytId}/hqdefault.jpg` : "") || fallbackThumbnail;
          return `
            <article class="detail-morelike-card detail-trailer-card focusable"
                     data-action="openSharedTrailer"
                     data-trailer-index="${index}"
                     data-trailer-yt-id="${escapeHtml(ytId)}"
                     data-trailer-url="${escapeHtml(directUrl)}"
                     data-trailer-title="${escapeHtml(title)}"
                     data-trailer-thumbnail="${escapeHtml(String(trailer.thumbnail || ""))}">
              <div class="detail-morelike-poster-wrap">
                ${
                  thumbnail
                    ? `<img class="detail-morelike-poster-image" src="${escapeHtml(thumbnail)}" alt="" loading="lazy" decoding="async" />`
                    : '<div class="detail-morelike-poster placeholder"></div>'
                }
                <span class="detail-trailer-play-badge"><img src="assets/icons/trailer_play_button.svg" alt="" aria-hidden="true" /></span>
              </div>
              <div class="detail-morelike-name" dir="${contentTextDirection(title)}">${escapeHtml(title)}</div>
              ${subtitle ? `<div class="detail-morelike-type detail-trailer-subtitle" dir="${contentTextDirection(subtitle)}"><span class="series-episode-title-text">${escapeHtml(subtitle)}</span></div>` : ""}
            </article>
          `;
        })
        .join("");
      return `<div class="detail-morelike-track detail-trailer-track" data-scroll-key="trailer:${escapeHtml(kind)}">${cards}</div>`;
    }
  };
}
