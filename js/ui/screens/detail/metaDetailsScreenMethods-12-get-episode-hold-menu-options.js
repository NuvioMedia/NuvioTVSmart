import { getPosterListPickerOptions } from "../../components/posterOptionsMenu.js";
import { TrackingRatings } from "../../../core/tracking/trackingRatings.js";
import { membershipHasSavedItemForSource } from "../../../core/tracking/trackingLibraryMembership.js";
import { formatRating } from "../../components/ratingDialog.js";
import { SimklSyncService } from "../../../data/repository/simklSyncService.js";
import { SimklAuthService } from "../../../data/repository/simklAuthService.js";
/* eslint-disable no-unused-vars */
import * as internals from "./metaDetailsScreenContext.js";
import { seasonDisplayName } from "./seasonNavigation.js";
import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";

export function createMetaDetailsScreenMethods12() {
  const {
    libraryRepository,
    NuvioDialog,
    isWatchProgressInProgress,
    t,
    resolveMetaImdbId,
    resolveMetaTmdbId,
    resolveMetaTraktId,
    resolveEpisodeImdbRating
  } = internals;
  const simklRewatchInfo = (screen, episode) => {
    if (!SimklAuthService.isAuthenticated()) return { active: false, rewatched: false };
    const item = {
      contentId: screen.params?.itemId || screen.meta?.id || "",
      contentType: "series",
      title: screen.meta?.name || screen.params?.fallbackTitle || "",
      imdbId: resolveMetaImdbId(screen.meta, screen.params),
      tmdbId: resolveMetaTmdbId(screen.meta, screen.params)
    };
    const info = SimklSyncService.rewatchedEpisodesForItem(item);
    return {
      active: Boolean(SimklSyncService.activeRewatchRunForItem(item)),
      rewatched: info.episodes.has(`${Number(episode.season || 0)}:${Number(episode.episode || 0)}`)
    };
  };

  return {
    getEpisodeHoldMenuOptions() {
      const episode = this.getEpisodeHoldMenuEpisode();
      if (!episode) {
        return [];
      }
      const watched = this.isEpisodeMarkedWatched(episode);
      const seasonFullyWatched = this.isSeasonFullyWatched(episode.season);
      const rewatch = simklRewatchInfo(this, episode);
      const options = [];
      if (watched && rewatch.active) {
        options.push({
          action: rewatch.rewatched ? "unmarkRewatched" : "markRewatched",
          label: rewatch.rewatched
            ? t("episodes_mark_not_rewatched", {}, "Mark as not rewatched")
            : t("episodes_mark_rewatched", {}, "Mark as rewatched")
        });
      }
      if (!rewatch.rewatched) {
        options.push({
          action: "toggleWatched",
          label: watched ? t("episodes_mark_unwatched", {}, "Mark as unwatched") : t("episodes_mark_watched", {}, "Mark as watched")
        });
      }
      options.push({
        action: seasonFullyWatched ? "markSeasonUnwatched" : "markSeasonWatched",
        label: seasonFullyWatched
          ? t("episodes_mark_season_unwatched", {}, "Mark season as unwatched")
          : t("episodes_mark_season_watched", {}, "Mark season as watched")
      });
      if (this.getPreviousEpisodes(episode).length > 0) {
        options.push({
          action: "markPreviousWatched",
          label: t("episodes_mark_previous_watched", {}, "Mark previous episodes as watched")
        });
      }
      // Android EpisodeOptionsOverlay: Rate episode / Rated N/10, before Play.
      const ratingState = TrackingRatings.current(this.episodeRatingMedia(episode));
      if (ratingState.provider) {
        options.push({
          action: "rateEpisode",
          label:
            ratingState.rating != null
              ? t("rating_rated", [formatRating(ratingState.rating)], `Rated ${formatRating(ratingState.rating)}/10`)
              : t("rating_rate_episode", {}, "Rate episode")
        });
      }
      const progress = this.getEpisodeMenuProgress(episode);
      options.push({
        action: "play",
        label: progress && isWatchProgressInProgress(progress) ? t("detail.resume", {}, "Resume") : t("episodes_play", {}, "Play")
      });
      options.push({
        action: "playManually",
        label: t("play_manually", {}, "Play manually")
      });
      if (progress && isWatchProgressInProgress(progress)) {
        options.push({
          action: "playFromBeginning",
          label: t("detail.playFromBeginning", {}, "Play from Beginning")
        });
      }
      return options;
    },
    getSeasonHoldMenuSeason() {
      const season = Number(this.seasonHoldMenu?.season);
      return Number.isFinite(season) && season >= 0 ? season : null;
    },
    getSeasonHoldMenuOptions() {
      const season = this.getSeasonHoldMenuSeason();
      if (season == null) {
        return [];
      }
      const fullyWatched = this.isSeasonFullyWatched(season);
      const options = [
        {
          action: fullyWatched ? "markSeasonUnwatched" : "markSeasonWatched",
          label: fullyWatched
            ? t("episodes_mark_season_unwatched", {}, "Mark season as unwatched")
            : t("episodes_mark_season_watched", {}, "Mark season as watched")
        }
      ];
      if (this.getPreviousSeasonEpisodes(season).length) {
        options.push({ action: "markPreviousSeasonsWatched", label: t("episodes_mark_previous_seasons_watched") });
      }
      return options;
    },
    getCurrentLibraryItem() {
      return {
        itemId: this.params?.itemId || this.meta?.id || "",
        itemType: this.params?.itemType || this.meta?.type || "movie",
        imdbId: resolveMetaImdbId(this.meta, this.params),
        tmdbId: resolveMetaTmdbId(this.meta, this.params),
        traktId: resolveMetaTraktId(this.meta, this.params),
        title: this.meta?.name || this.params?.fallbackTitle || this.params?.itemId || "Untitled",
        poster: this.meta?.poster || null,
        background: this.meta?.background || this.meta?.landscapePoster || null,
        description: this.meta?.description || "",
        releaseInfo: this.meta?.releaseInfo || "",
        imdbRating: this.meta?.imdbRating == null ? null : Number(this.meta.imdbRating),
        genres: Array.isArray(this.meta?.genres) ? this.meta.genres : []
      };
    },
    async refreshLibraryMembership(token = this.detailLoadToken) {
      const mutationToken = this.libraryMembershipMutationToken || 0;
      const item = this.getCurrentLibraryItem();
      if (!item.itemId) {
        return false;
      }
      const sourceMode = await libraryRepository.getSourceMode().catch(() => "local");
      const snapshot = await libraryRepository
        .getMembershipSnapshot(item, { sourceMode })
        .catch((error) => {
          console.warn("Detail library membership refresh failed", error);
          return null;
        });
      if (token !== this.detailLoadToken || mutationToken !== (this.libraryMembershipMutationToken || 0) || !this.container || !snapshot) {
        return false;
      }
      const isSavedInLibrary = membershipHasSavedItemForSource(
        snapshot.listMembership || {},
        sourceMode
      );
      if (this.isSavedInLibrary === isSavedInLibrary) {
        return true;
      }
      this.isSavedInLibrary = isSavedInLibrary;
      this.syncDetailActionButtons();
      return true;
    },
    getLibraryListMenuOptions() {
      // One builder for Detail, Home and the poster options menu, as Android shares one picker.
      return getPosterListPickerOptions(this.libraryListMenu);
    },
    destroyDetailHoldDialog() {
      if (this.detailHoldDialog) {
        this.detailHoldDialog.destroy();
        this.detailHoldDialog = null;
      }
    },
    focusDetailDescriptor(descriptor) {
      if (!descriptor || !this.container) {
        return false;
      }
      if (Number.isFinite(descriptor.episodeIndex) && descriptor.episodeIndex >= 0) {
        return this.focusEpisodeByIndex(Number(descriptor.episodeIndex), {
          animated: false,
          preserveVerticalScroll: Boolean(descriptor.preserveVerticalScroll)
        });
      }
      if (descriptor.episodeVideoId) {
        return this.focusEpisodeByVideoId(descriptor.episodeVideoId, {
          animated: false,
          preserveVerticalScroll: Boolean(descriptor.preserveVerticalScroll)
        });
      }
      if (!descriptor?.selector) {
        return false;
      }
      const target = this.container.querySelector(descriptor.selector);
      if (!(target instanceof HTMLElement)) {
        return false;
      }
      return this.focusInList([target], 0, {
        animated: false,
        preserveVerticalScroll: Boolean(descriptor.preserveVerticalScroll)
      });
    },
    // reopened: back from the rating panel, where OK is not held down, so no Enter to swallow.
    mountEpisodeHoldDialog({ focusIndex = 0, reopened = false } = {}) {
      const episode = this.getEpisodeHoldMenuEpisode();
      if (!episode) {
        return false;
      }
      const options = this.getEpisodeHoldMenuOptions();
      const focusRestore = this.getEpisodeFocusDescriptor(episode.id);
      const overlayStyle = LayoutPreferences.get().episodeOptionsOverlayStyle;
      const episodeLabel =
        episode.season != null && episode.episode != null
          ? t("season_episode_format", [episode.season, episode.episode], `S${episode.season} E${episode.episode}`)
          : episode.episode != null
            ? `${t("episodes_episode", {}, "Episode")} ${episode.episode}`
            : t("episodes_dialog_subtitle", {}, "Episode actions");
      const rating = Number(resolveEpisodeImdbRating(episode, this.seriesRatingsBySeason));
      const overlayRating = Number.isFinite(rating) && rating > 0 ? `${t("cd_imdb", {}, "IMDb")} ${rating.toFixed(1)}` : "";
      const overlayTitle = episode.title || this.meta?.name || this.params?.fallbackTitle || this.params?.itemId || "Untitled";
      const overlayDescription = String(episode.overview || "").trim();
      this.destroyDetailHoldDialog();
      this.detailHoldDialog = new NuvioDialog({
        title: overlayTitle,
        subtitle: [episodeLabel, episode.title || ""].filter(Boolean).join(" - "),
        widthVw: 37.5,
        suppressEnterUntilKeyUp: !reopened,
        fullscreen: true,
        overlayStyle,
        overlayLabel: episodeLabel,
        overlayRating,
        overlayTitle,
        overlayDescription,
        onOverlayHorizontal: (step) => this.navigateEpisodeHoldMenu(step),
        ...this.getEpisodeOptionsBackdrop(episode),
        initialFocusIndex: focusIndex,
        buttons: options.map((option, index) => ({
          label: option.label,
          key: option.action,
          onAction: () => {
            this.episodeHoldMenu = {
              ...(this.episodeHoldMenu || {}),
              optionIndex: index
            };
            void this.activateEpisodeHoldMenuOption();
          }
        })),
        onDismiss: () => {
          this.detailHoldDialog = null;
          this.episodeHoldMenu = null;
          this.focusDetailDescriptor(focusRestore);
        }
      }).mount(document.body);
      return true;
    },
    navigateEpisodeHoldMenu(step) {
      const episode = this.getEpisodeHoldMenuEpisode();
      if (!episode) return false;
      const episodes = this.getSeasonEpisodes(episode.season);
      const index = episodes.findIndex((entry) => String(entry?.id || "") === String(episode.id || ""));
      const next = index >= 0 ? episodes[index + step] : null;
      if (!next) return false;
      const optionIndex = Number(this.episodeHoldMenu?.optionIndex || 0);
      this.episodeHoldMenu = {
        videoId: String(next.id || ""),
        optionIndex,
        episode: { ...next }
      };
      return this.mountEpisodeHoldDialog({ focusIndex: optionIndex, reopened: true });
    },
    // Android EpisodeOptionsOverlayStyle: BLUR, ARTWORK (blurred only for unwatched spoilers) or NONE.
    getEpisodeOptionsBackdrop(episode) {
      const style = LayoutPreferences.get().episodeOptionsOverlayStyle;
      const url = String(episode?.thumbnail || "").trim();
      if (style === "NONE" || !url) return { overlayStyle: style };
      const watched = Boolean(this.isEpisodeMarkedWatched(episode));
      return {
        overlayStyle: style,
        backdropImageUrl: url,
        backdropImageBlur: style === "BLUR" || (LayoutPreferences.get().blurUnwatchedEpisodes && !watched)
      };
    },
    mountSeasonHoldDialog() {
      const season = this.getSeasonHoldMenuSeason();
      if (season == null) {
        return false;
      }
      const focusRestore = { selector: `.series-season-btn[data-season="${season}"]` };
      this.destroyDetailHoldDialog();
      this.detailHoldDialog = new NuvioDialog({
        title: seasonDisplayName(this.episodes, season) ??
          (season === 0 ? t("episodes_specials", {}, "Specials") : t("detail.seasonLabel", { season }, "Season {{season}}")),
        subtitle: t("episodes_season_actions", {}, "Season actions"),
        widthVw: 37.5,
        suppressEnterUntilKeyUp: true,
        buttons: this.getSeasonHoldMenuOptions().map((option, index) => ({
          label: option.label,
          key: option.action,
          onAction: () => {
            this.seasonHoldMenu = {
              ...(this.seasonHoldMenu || {}),
              optionIndex: index
            };
            void this.activateSeasonHoldMenuOption();
          }
        })),
        onDismiss: () => {
          this.detailHoldDialog = null;
          this.seasonHoldMenu = null;
          this.focusDetailDescriptor(focusRestore);
        }
      }).mount(document.body);
      return true;
    },
    mountHeroPlayDialog() {
      const hasResume = Boolean(this.getActiveResumeProgress());
      const buttons = hasResume
        ? [
            {
              label: t("detail.resume", {}, "Resume"),
              key: "resume",
              onAction: () => {
                void this.activateHeroOptionsMenu("resume");
              }
            },
            {
              label: t("play_manually", {}, "Play manually"),
              key: "playManually",
              onAction: () => {
                void this.activateHeroOptionsMenu("playManually");
              }
            },
            {
              label: t("detail.playFromBeginning", {}, "Play from Beginning"),
              key: "playFromBeginning",
              onAction: () => {
                void this.activateHeroOptionsMenu("playFromBeginning");
              }
            }
          ]
        : [
            {
              label: t("play_manually", {}, "Play manually"),
              key: "playManually",
              onAction: () => {
                void this.activateHeroOptionsMenu("playManually");
              }
            }
          ];
      this.destroyDetailHoldDialog();
      this.detailHoldDialog = new NuvioDialog({
        title: this.meta?.name || this.params?.fallbackTitle || "Untitled",
        subtitle: t("detail.playOptions", {}, "Play options"),
        widthVw: 37.5,
        suppressEnterUntilKeyUp: true,
        buttons,
        onDismiss: () => {
          this.detailHoldDialog = null;
          this.heroPlayMenu = null;
          this.focusDetailDescriptor({
            selector: ".series-detail-actions [data-action='playDefault']"
          });
        }
      }).mount(document.body);
      return true;
    },
    mountLibraryListDialog() {
      if (!this.libraryListMenu) {
        return false;
      }
      const focusRestore = { selector: ".series-detail-actions [data-action='toggleLibrary']" };
      this.destroyDetailHoldDialog();
      this.detailHoldDialog = new NuvioDialog({
        title: this.meta?.name || this.params?.fallbackTitle || "Untitled",
        subtitle: t("detail_lists_subtitle", {}, "Choose which lists should include this title"),
        error: this.libraryListMenu.error || null,
        widthVw: 52,
        suppressEnterUntilKeyUp: true,
        buttons: this.getLibraryListMenuOptions().map((option) => ({
          label: option.label,
          key: option.action,
          selected: option.selected,
          className: option.className,
          checkPlacement: option.checkPlacement,
          onAction: () => {
            void this.activateHeroOptionsMenu(option.action);
          }
        })),
        panelClassName: "poster-list-picker-dialog-panel",
        actionsClassName: "poster-list-picker-actions",
        onDismiss: () => {
          this.detailHoldDialog = null;
          this.libraryListMenu = null;
          this.focusDetailDescriptor(focusRestore);
        }
      }).mount(document.body);
      return true;
    },
    isEpisodeHoldTarget(node) {
      return Boolean(node?.matches?.(".series-episode-card.focusable"));
    },
    isSeasonHoldTarget(node) {
      return Boolean(node?.matches?.(".series-season-btn.focusable"));
    },
    isPosterHoldTarget(node) {
      return Boolean(node?.matches?.(".detail-morelike-card.focusable:not(.detail-trailer-card)"));
    },
    isHeroHoldTarget(node) {
      const action = String(node?.dataset?.action || "");
      return (
        Boolean(node?.matches?.(".series-primary-btn.focusable, .series-circle-btn.focusable")) &&
        (action === "playDefault" || action === "toggleLibrary")
      );
    },
    cancelPendingHeroHold() {
      if (this.pendingHeroHoldTimer) {
        clearTimeout(this.pendingHeroHoldTimer);
        this.pendingHeroHoldTimer = null;
      }
      this.pendingHeroHoldTarget = null;
    }
  };
}
