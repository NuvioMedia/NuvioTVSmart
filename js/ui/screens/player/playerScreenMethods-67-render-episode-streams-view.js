import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";
import { renderWatchedBadgeGlyph } from "../../components/watchedTitleBadge.js";
import { startEpisodeDescriptionScroll } from "./episodeDescriptionScroll.js";
import * as internals from "./playerScreenContext.js";

// Material Icons.Default.Visibility, as on Android.
const CURRENT_EPISODE_GLYPH = `<svg class="player-episode-status-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z" fill="currentColor"/></svg>`;

export function createPlayerScreenMethods67() {
  const {
    PlayerController,
    PlayerSettingsStore,
    streamRepository,
    StreamBadgeSettingsStore,
    Router,
    contentTextDirection,
    ENGINEFS_NAVIGATION_CLEANUP_GRACE_MS,
    EPISODE_PANEL_TRANSITION_MS,
    t,
    escapeHtml,
    escapeAttribute,
    formatEpisodePanelDate,
    episodeDisplayCode,
    episodeThumbnailUrl,
    getPlayerSourceLogoDisplayUrl,
    renderPlayerSourceBadges,
    resolvePlayerSourceBadgePlacement,
    streamDirectPlaybackUrl
  } = internals;

  return {
    renderEpisodeStreamsView() {
      const selectedEpisode = this.episodes[this.episodePanelIndex] || null;
      const filters = this.getEpisodePanelStreamFilters();
      const streams = this.getFilteredEpisodePanelStreams();
      const focus = this.episodePanelStreamFocus || { zone: "actions", index: 0 };
      const badgeSettings = StreamBadgeSettingsStore.snapshot();
      const showAddonLogo = badgeSettings.showAddonLogo === true;
      const badgePlacement = resolvePlayerSourceBadgePlacement(badgeSettings);
      const episodeCode = episodeDisplayCode(selectedEpisode);
      const episodeTitle = String(selectedEpisode?.title || t("episodes_episode", {}, "Episode")).trim();

      const renderRow = (stream, index) => {
        const focused = this.episodePanelStreamFocus?.zone === "streams" && this.episodePanelStreamFocus.index === index;
        const badges = renderPlayerSourceBadges(stream, badgeSettings);
        const topBadges = badgePlacement === "TOP" ? badges : "";
        const bottomBadges = badgePlacement === "BOTTOM" ? badges : "";
        const addonLogoUrl = showAddonLogo ? getPlayerSourceLogoDisplayUrl(stream.addonLogo, () => this.scheduleSourceLogoRender()) : "";
        const sourceLabel = stream.label || "Stream";
        const sourceDescription = stream.description || stream.addonName || "";
        const sourceAddonName = stream.addonName || t("nav_addons", {}, "Addon");
        const sourceSide = showAddonLogo
          ? `<div class="player-source-side">
              ${addonLogoUrl ? `<img class="player-source-logo" src="${escapeAttribute(addonLogoUrl)}" alt="" decoding="async" loading="lazy" referrerpolicy="no-referrer" />` : ""}
              <div class="player-source-addon" dir="${contentTextDirection(sourceAddonName)}">${escapeHtml(sourceAddonName)}</div>
            </div>`
          : "";
        return `
          <article class="player-source-card player-episode-stream-card${sourceSide ? "" : " no-side"} focusable${focused ? " focused" : ""}"
                   data-episode-stream-index="${index}">
            <div class="player-source-main">
              ${topBadges}
              <div class="player-source-title" dir="${contentTextDirection(sourceLabel)}">${escapeHtml(sourceLabel)}</div>
              <div class="player-source-desc" dir="${contentTextDirection(sourceDescription)}">${escapeHtml(sourceDescription)}</div>
              ${bottomBadges}
            </div>
            ${sourceSide}
          </article>
        `;
      };

      return `
          <div class="player-episode-stream-actions">
            <button type="button"
                    class="player-episode-stream-action focusable${focus.zone === "actions" && focus.index === 0 ? " focused" : ""}"
                    data-episode-stream-action="back">
              ${escapeHtml(t("episodes_panel_back", {}, "Back"))}
            </button>
            <button type="button"
                    class="player-episode-stream-action focusable${focus.zone === "actions" && focus.index === 1 ? " focused" : ""}"
                    data-episode-stream-action="reload">
              ${escapeHtml(t("episodes_panel_reload", {}, "Reload"))}
            </button>
            <div class="player-episode-stream-meta">
              ${escapeHtml([episodeCode, episodeTitle].filter(Boolean).join(" • "))}
            </div>
          </div>

          ${
            !this.episodePanelStreamsLoading && filters.length > 1
              ? `<div class="player-episode-stream-filters">
                  ${filters
                    .map((filter, index) => {
                      const selected = this.episodePanelStreamFilter === filter;
                      const focused = focus.zone === "filters" && focus.index === index;
                      return `
                        <button type="button"
                                class="player-episode-stream-filter focusable${selected ? " selected" : ""}${focused ? " focused" : ""}"
                                data-episode-stream-filter-index="${index}">
                          ${escapeHtml(filter === "all" ? t("subtitle_all", {}, "All") : filter)}
                        </button>
                      `;
                    })
                    .join("")}
                </div>`
              : ""
          }

          <div class="player-episode-stream-list">
            ${
              this.episodePanelStreamsLoading
                ? `<div class="player-episode-stream-empty">${escapeHtml(t("stream_finding_source", {}, "Finding stream source"))}</div>`
                : ""
            }
            ${
              this.episodePanelStreamsError
                ? `<div class="player-episode-stream-empty">${escapeHtml(this.episodePanelStreamsError)}</div>`
                : ""
            }
            ${
              !this.episodePanelStreamsLoading && !this.episodePanelStreamsError && !streams.length
                ? `<div class="player-episode-stream-empty">${escapeHtml(t("episodes_panel_no_streams", {}, "No streams found"))}</div>`
                : this.episodeStreamRows.markup({
                    items: streams,
                    renderRow,
                    focusIndex: focus.zone === "streams" ? focus.index : -1,
                    key: this.episodePanelStreamFilter
                  })
            }
          </div>
        `;
    },
    renderEpisodePanel() {
      if (this.episodePanelExitTimer) {
        clearTimeout(this.episodePanelExitTimer);
        this.episodePanelExitTimer = null;
      }
      const panelHost = this.uiRefs?.root;
      if (!panelHost) {
        return;
      }
      this.stopEpisodeDescriptionScroll?.();
      this.stopEpisodeDescriptionScroll = null;
      const existingPanel = panelHost.querySelector("#episodeSidePanel");
      const shouldAnimateEntry = !existingPanel || existingPanel.classList.contains("is-exiting");
      if (!this.episodePanelVisible) {
        existingPanel?.remove();
        return;
      }
      const panel = document.createElement("div");
      panel.id = "episodeSidePanel";
      panel.className = "player-episode-panel";

      this.syncEpisodePanelSeasonToIndex();
      const seasons = this.getEpisodePanelSeasons();
      const hasSeasonTabs = seasons.length > 1;
      panel.classList.toggle("has-season-tabs", hasSeasonTabs);
      const focusedZone = this.episodePanelFocusZone || "episodes";
      const seasonTabs = hasSeasonTabs
        ? `<div class="player-episode-season-tabs">
              ${seasons
                .map((season, index) => {
                  const selected = Number(season) === Number(this.episodePanelSeason);
                  const focused = focusedZone === "seasons" && selected;
                  return `
                  <button
                    type="button"
                    class="player-episode-season-tab focusable${selected ? " selected" : ""}${focused ? " focused" : ""}"
                    tabindex="-1"
                    data-episode-season-index="${index}"
                    data-episode-season="${escapeAttribute(season)}"
                  >${escapeHtml(this.getEpisodePanelSeasonLabel(season))}</button>
                `;
                })
                .join("")}
            </div>`
        : "";
      const entries = this.getEpisodePanelEntries();
      const blurUnwatched = Boolean(LayoutPreferences.get().blurUnwatchedEpisodes);
      const renderRow = (episode, position) => {
        const { index } = entries[position];
        const selected = index === this.episodePanelIndex;
        const focused = this.episodePanelFocusZone === "episodes" && selected;
        const selectedClass = `${selected ? " selected" : ""}${focused ? " focused" : ""}`;
        const current = this.isEpisodePanelCurrentEpisode(episode);
        const watched = this.isEpisodePanelWatched(episode);
        const statusGlyph = current ? CURRENT_EPISODE_GLYPH : watched ? renderWatchedBadgeGlyph("player-episode-status-icon") : "";
        const overview = String(episode.overview || "").trim();
        const code = episodeDisplayCode(episode);
        const thumbnail = episodeThumbnailUrl(episode);
        const date = formatEpisodePanelDate(episode.released);
        return `
            <div class="player-episode-item focusable${selectedClass}" tabindex="-1" data-episode-index="${index}">
              <div class="player-episode-thumb-wrap${blurUnwatched && !watched ? " is-blurred" : ""}">
                ${thumbnail ? `<img class="player-episode-thumb" src="${escapeAttribute(thumbnail)}" alt="" />` : `<div class="player-episode-thumb-fallback"></div>`}
                ${code ? `<div class="player-episode-code">${escapeHtml(code)}</div>` : ""}
                ${statusGlyph ? `<div class="player-episode-status">${statusGlyph}</div>` : ""}
              </div>
              <div class="player-episode-copy">
                <div class="player-episode-item-title" dir="${contentTextDirection(episode.title || t("episodes_episode", {}, "Episode"))}">${escapeHtml(episode.title || t("episodes_episode", {}, "Episode"))}</div>
                ${date ? `<div class="player-episode-date">${escapeHtml(date)}</div>` : ""}
                ${overview ? `<div class="player-episode-item-subtitle" dir="${contentTextDirection(overview)}"><div>${escapeHtml(overview)}</div></div>` : ""}
              </div>
            </div>
          `;
      };

      const isStreamsView = this.episodePanelMode === "streams";
      const streamFocus = this.episodePanelStreamFocus || { zone: "actions", index: 0 };
      panel.innerHTML = `
          <div class="player-episode-panel-header">
            <div class="player-episode-panel-title">${escapeHtml(isStreamsView ? t("episodes_panel_streams_title", {}, "Streams") : t("episodes_panel_title", {}, "Episodes"))}</div>
            <button type="button" class="player-episode-close-btn focusable${isStreamsView ? (streamFocus.zone === "close" ? " focused" : "") : focusedZone === "close" ? " focused" : ""}" tabindex="-1" data-episode-action="close">
              ${escapeHtml(t("episodes_panel_close", {}, "Close"))}
            </button>
          </div>
          ${
            isStreamsView
              ? this.renderEpisodeStreamsView()
              : `${seasonTabs}
                 <div class="player-episode-list">${this.episodeRows.markup({
                   items: entries.map(({ episode }) => episode),
                   renderRow,
                   focusIndex: entries.findIndex(({ index }) => index === this.episodePanelIndex),
                   key: this.episodePanelSeason
                 })}</div>`
          }
        `;
      existingPanel?.remove();
      panelHost.appendChild(panel);
      if (isStreamsView) {
        this.episodeStreamRows.attach(panel.querySelector(".player-episode-stream-list"));
      } else {
        this.episodeRows.attach(panel.querySelector(".player-episode-list"));
      }
      this.stopEpisodeDescriptionScroll = startEpisodeDescriptionScroll(
        panel.querySelector(".player-episode-item.focused .player-episode-item-subtitle")
      );
      if (shouldAnimateEntry) {
        panel.classList.add("is-entering");
        const finishEntry = () => {
          panel.classList.remove("is-entering");
          this.scrollEpisodePanelIntoView();
        };
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => requestAnimationFrame(finishEntry));
        } else {
          setTimeout(finishEntry, 32);
        }
        return;
      }
      this.scrollEpisodePanelIntoView();
    },
    /** Moves the highlight in the episode list without rebuilding the panel. */
    syncEpisodePanelFocusDom() {
      const panel = this.uiRefs?.root?.querySelector("#episodeSidePanel");
      const selectors = {
        close: "[data-episode-action='close']",
        seasons: ".player-episode-season-tab.selected",
        episodes: `[data-episode-index="${this.episodePanelIndex}"]`
      };
      const target = panel?.querySelector(selectors[this.episodePanelFocusZone]);
      // The focused row is not mounted after a pointer scroll far from it.
      if (!target) {
        this.renderEpisodePanel();
        return;
      }
      this.stopEpisodeDescriptionScroll?.();
      panel.querySelectorAll(".focused").forEach((node) => node.classList.remove("focused"));
      target.classList.add("focused");
      if (this.episodePanelFocusZone === "episodes") {
        panel.querySelectorAll(".player-episode-item.selected").forEach((node) => node.classList.remove("selected"));
        target.classList.add("selected");
      }
      this.stopEpisodeDescriptionScroll = startEpisodeDescriptionScroll(
        panel.querySelector(".player-episode-item.focused .player-episode-item-subtitle")
      );
      this.scrollEpisodePanelIntoView();
    },
    hideEpisodePanel() {
      streamRepository.setLocalPluginSearchPaused(true);
      this.clearEpisodePanelLongPressTimer?.();
      this.stopEpisodeDescriptionScroll?.();
      this.episodePanelPendingSelect = false;
      this.closeEpisodeOptionsDialog?.();
      this.episodePanelVisible = false;
      this.episodePanelStreamLoadToken = Number(this.episodePanelStreamLoadToken || 0) + 1;
      const panel = this.uiRefs?.root?.querySelector("#episodeSidePanel");
      panel?.classList.add("is-exiting");
      if (this.episodePanelExitTimer) {
        clearTimeout(this.episodePanelExitTimer);
      }
      this.episodePanelExitTimer = setTimeout(() => {
        panel?.remove();
        this.episodePanelExitTimer = null;
      }, EPISODE_PANEL_TRANSITION_MS);
      this.updateModalBackdrop();
      this.resetControlsAutoHide();
    },
    /**
     * Android isEpisodeAutoPlaySearching: while an episode picked in the panel finds its
     * source, the loading overlay ("Finding stream source") replaces the panel. Without
     * the loading overlay the panel stays, as on Android.
     */
    setEpisodeAutoPlaySearching(searching) {
      const active = Boolean(searching) && PlayerSettingsStore.get().loadingOverlayEnabled !== false;
      if (!active && !this.episodeAutoPlaySearching) {
        return;
      }
      this.episodeAutoPlaySearching = active;
      this.uiRefs?.root?.querySelector("#episodeSidePanel")?.classList.toggle("is-autoplay-searching", active);
      this.loadingTorrentStatus = active ? t("stream_finding_source", {}, "Finding stream source") : "";
      this.updateLoadingVisibility();
      this.syncLoadingOverlayStatus();
    },
    async playEpisodeFromPanel(selectedStream = null, { manualSelection = false } = {}) {
      if (this.switchingEpisode || !this.episodes.length) {
        return;
      }
      const selected = this.episodes[this.episodePanelIndex];
      if (!selected?.id) {
        return;
      }
      streamRepository.setLocalPluginSearchPaused(true);
      const settings = PlayerSettingsStore.get() || {};
      const autoPlayMode = String(settings.streamAutoPlayMode || "MANUAL").toUpperCase();
      if (!selectedStream && this.episodePanelMode !== "streams") {
        // Android autoplays the chosen episode when stream auto-play is not manual;
        // just like the next-episode flow, load the sources (cache included) and pick
        // the best one without opening the picker.
        if (manualSelection || autoPlayMode === "MANUAL" || selected.available === false) {
          await this.openEpisodeStreamsView();
          return;
        }
      }
      this.switchingEpisode = true;
      if (!selectedStream) {
        this.setEpisodeAutoPlaySearching(true);
      }
      try {
        const itemType = this.params?.itemType || "series";
        const streamItems = selectedStream
          ? this.episodePanelStreams
          : await this.getPlayableStreamsForVideo(selected.id, itemType, {
              season: selected.season,
              episode: selected.episode
            });
        if (!streamItems.length) {
          if (!selectedStream) {
            // Android opens the stream picker when the search finds nothing to play.
            this.setEpisodeAutoPlaySearching(false);
            this.switchingEpisode = false;
            await this.openEpisodeStreamsView();
          }
          return;
        }
        const bestStreamCandidate =
          selectedStream ||
          (await this.selectNextEpisodeStreamByAutoPlayPolicy?.(streamItems, settings, {
            nextEpisode: selected
          })) ||
          this.selectBestStreamCandidate(streamItems) ||
          streamItems[0];
        const bestStream = streamDirectPlaybackUrl(bestStreamCandidate) || null;
        const nextEpisode = this.episodes[this.episodePanelIndex + 1] || null;
        await PlayerController.flushCurrentProgress({ allowCloudSync: false });
        void PlayerController.pushProgressIfDue?.(true);
        this.releaseCurrentEngineFsStreamBestEffort("episode-change", {
          removeTorrent: true,
          deferRemoveMs: ENGINEFS_NAVIGATION_CLEANUP_GRACE_MS
        });
        await Router.navigate(
          "player",
          {
            streamUrl: bestStream,
            itemId: this.params?.itemId,
            itemType,
            imdbId: this.params?.imdbId || null,
            tmdbId: this.params?.tmdbId || this.params?.tmdb_id || null,
            traktId: this.params?.traktId || this.params?.trakt_id || null,
            contentLanguage: this.contentLanguage || null,
            videoId: selected.id,
            season: selected.season ?? null,
            episode: selected.episode ?? null,
            episodeLabel: `S${selected.season}E${selected.episode}`,
            playerTitle: this.params?.playerTitle || this.params?.itemId,
            playerReleaseYear: this.params?.playerReleaseYear || this.params?.year || "",
            playerSubtitle: `${selected.title || ""}`.trim() || `S${selected.season}E${selected.episode}`,
            playerBackdropUrl: this.params?.playerBackdropUrl || null,
            playerLogoUrl: this.params?.playerLogoUrl || null,
            episodes: this.episodes,
            streamCandidates: streamItems,
            preferredStreamId: bestStreamCandidate.id || null,
            playbackSourceContext: this.getPlaybackSourceContext(bestStreamCandidate),
            // Only a source auto selection picked falls back; a stream picked in the panel does not.
            autoPlayNav: !selectedStream,
            returnToStreamOnBack: false,
            returnHomeOnBack: this.buildDetailRouteParamsFromPlayer().returnHomeOnBack,
            nextEpisodeVideoId: nextEpisode?.id || null,
            nextEpisodeLabel: nextEpisode ? `S${nextEpisode.season}E${nextEpisode.episode}` : null,
            nextEpisodeSeason: nextEpisode?.season ?? null,
            nextEpisodeEpisode: nextEpisode?.episode ?? null,
            nextEpisodeTitle: nextEpisode?.title || "",
            nextEpisodeReleased: nextEpisode?.released || ""
          },
          {
            replaceHistory: true
          }
        );
      } finally {
        this.switchingEpisode = false;
        this.setEpisodeAutoPlaySearching(false);
      }
    }
  };
}
