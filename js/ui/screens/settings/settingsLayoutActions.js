import * as internals from "./settingsScreenContext.js";
import { HomeCatalogSettingsSyncService } from "../../../core/profile/homeCatalogSettingsSyncService.js";
import { buildOrderedHomeCatalogItems } from "../../../core/addons/homeCatalogs.js";
import { CollectionsStore } from "../../../data/local/collectionsStore.js";
import { BACKGROUND_MODES } from "../../../data/local/layoutPreferences.js";

export function registerLayoutActions(model) {
  const { HomeCatalogStore, addonRepository, LayoutPreferences, PlayerSettingsStore, HOME_LAYOUT_OPTIONS, t } = internals;
  this.actionMap.set("layout:toggle:homeLayout", () => {
    this.toggleExpandedSection("layout", "homeLayout");
  });
  this.actionMap.set("layout:toggle:homeContent", () => {
    this.toggleExpandedSection("layout", "homeContent");
  });
  this.actionMap.set("layout:toggle:sidebar", () => {
    this.toggleExpandedSection("layout", "sidebar");
  });
  this.actionMap.set("layout:toggle:continueWatching", () => {
    this.toggleExpandedSection("layout", "continueWatching");
  });
  this.actionMap.set("layout:toggle:detailPage", () => {
    this.toggleExpandedSection("layout", "detailPage");
  });
  this.actionMap.set("layout:toggle:focusedPoster", () => {
    this.toggleExpandedSection("layout", "focusedPoster");
  });
  ["posterCard", "cardDepth", "streams"].forEach((group) => {
    this.actionMap.set(`layout:toggle:${group}`, () => this.toggleExpandedSection("layout", group));
  });
  this.actionMap.set("layout:toggle:customPosters", () => {
    this.toggleExpandedSection("layout", "customPosters");
  });
  HOME_LAYOUT_OPTIONS.forEach((option) => {
    this.actionMap.set(`layout:layout:${option.id}`, () => {
      LayoutPreferences.set({ homeLayout: option.id });
    });
  });

  this.actionMap.set("layout:collapseSidebar", () => {
    LayoutPreferences.set({ collapseSidebar: !LayoutPreferences.get().collapseSidebar });
  });
  this.actionMap.set("layout:modernSidebar", () => {
    LayoutPreferences.set({ modernSidebar: !LayoutPreferences.get().modernSidebar });
  });
  this.actionMap.set("layout:modernSidebarBlur", () => {
    this.openOptionDialog({
      title: t("layout_modern_sidebar_blur"),
      dialogClassName: "settings-sidebar-glass",
      message: t("layout_modern_sidebar_blur_sub"),
      options: ["NONE", "DARK", "LIGHT"].map((id) => ({
        id,
        labelKey: `layout_modern_sidebar_blur_${id.toLowerCase()}`,
        description: t(`layout_modern_sidebar_blur_${id.toLowerCase()}_desc`)
      })),
      selectedId: LayoutPreferences.get().modernSidebarGlass,
      returnFocusKey: "layout:modernSidebarBlur",
      optionRenderer: "single-choice",
      onSelect: ({ id }) => LayoutPreferences.set({ modernSidebarBlur: id !== "NONE", modernSidebarGlass: id })
    });
  });
  this.actionMap.set("layout:heroSection", () => {
    LayoutPreferences.set({ heroSectionEnabled: !LayoutPreferences.get().heroSectionEnabled });
  });
  this.actionMap.set("layout:heroDescriptionAutoScroll", () => {
    LayoutPreferences.set({
      heroDescriptionAutoScrollEnabled: !LayoutPreferences.get().heroDescriptionAutoScrollEnabled
    });
  });
  this.actionMap.set("layout:heroCatalogs", async () => {
    // Settings already loaded the manifests, so the cache is enough and the picker opens at once.
    const addons = await addonRepository.getInstalledAddons({
      includeMediaServers: true,
      cacheOnly: true
    });
    const { order, disabled, customTitles } = HomeCatalogStore.get();
    const options = buildOrderedHomeCatalogItems(addons, CollectionsStore.get(), order, disabled, customTitles)
      // A catalog hidden from the Home rows can still feed the hero; a collection cannot.
      .filter((entry) => !entry.isCollection || !entry.isDisabled)
      .map((entry) => ({ id: entry.key, label: entry.catalogName }));
    this.openMultiChoiceDialog({
      title: t("layout_hero_catalogs", {}, "Hero Catalogs"),
      options,
      selectedIds: model.layout.heroCatalogKeys || [],
      returnFocusKey: "layout:heroCatalogs",
      onToggle: (selectedIds) => LayoutPreferences.set({ heroCatalogKeys: selectedIds })
    });
  });
  // Android DiscoverLocationRow: a switch, then where Discover appears.
  this.actionMap.set("layout:showDiscover", () => {
    const current = LayoutPreferences.get();
    LayoutPreferences.set(
      current.discoverLocation === "off"
        ? { discoverLocation: current.lastNonOffDiscoverLocation || "in_search" }
        : { discoverLocation: "off", lastNonOffDiscoverLocation: current.discoverLocation }
    );
  });
  this.actionMap.set("layout:searchDiscover", () => {
    this.openOptionDialog({
      title: t("layout_discover_location_dialog_title"),
      options: [
        {
          id: "in_search",
          labelKey: "layout_discover_location_in_search",
          description: t("layout_discover_location_in_search_desc")
        },
        {
          id: "in_sidebar",
          labelKey: "layout_discover_location_in_sidebar",
          description: t("layout_discover_location_in_sidebar_desc")
        }
      ],
      selectedId: model.layout.discoverLocation === "in_sidebar" ? "in_sidebar" : "in_search",
      returnFocusKey: "layout:searchDiscover",
      optionRenderer: "single-choice",
      onSelect: (option) => LayoutPreferences.set({ discoverLocation: option.id, lastNonOffDiscoverLocation: option.id })
    });
  });
  this.actionMap.set("layout:classicFocusGradient", () =>
    LayoutPreferences.set({
      classicFocusGradientEnabled: !LayoutPreferences.get().classicFocusGradientEnabled
    })
  );
  this.actionMap.set("layout:showFullReleaseDate", () =>
    LayoutPreferences.set({ showFullReleaseDate: !LayoutPreferences.get().showFullReleaseDate })
  );
  this.actionMap.set("layout:detail:preferExternalMeta", () =>
    LayoutPreferences.set({
      preferExternalMetaAddonDetail: !LayoutPreferences.get().preferExternalMetaAddonDetail
    })
  );
  this.actionMap.set("layout:continueWatchingEnabled", () => {
    LayoutPreferences.set({
      continueWatchingEnabled: !LayoutPreferences.get().continueWatchingEnabled
    });
  });
  // Android ResetPosterCardStyle / ResetCardDepthStyle.
  this.actionMap.set("layout:posterCardReset", () => LayoutPreferences.set({ posterCardWidthDp: 126, posterCardCornerRadiusDp: 12 }));
  this.actionMap.set("layout:cardDepthReset", () =>
    LayoutPreferences.set({
      cardDepthEnabled: false,
      cardDepthEdgeStrength: 28,
      cardDepthSheenStrength: 10,
      cardDepthEdgeCoverage: 0,
      cardDepthPostersEnabled: true,
      cardDepthContinueWatchingEnabled: true,
      cardDepthEpisodeCardsEnabled: true,
      cardDepthCastEnabled: true,
      cardDepthTrailersEnabled: true
    })
  );
  // Android CardDepthFineTuneDialog: edge 0-70, sheen 0-25, coverage 0-100.
  this.actionMap.set("layout:cardDepthFineTune", () => {
    const current = LayoutPreferences.get();
    const reopen = () => setTimeout(() => this.actionMap.get("layout:cardDepthFineTune")?.(), 0);
    const pickValue = (titleKey, field, max) =>
      this.openOptionDialog({
        title: t(titleKey),
        options: Array.from({ length: max + 1 }, (_, value) => ({ id: String(value), label: `${value}%` })),
        selectedId: String(Math.min(max, Number(current[field]) || 0)),
        returnFocusKey: "layout:cardDepthFineTune",
        onSelect: (option) => {
          LayoutPreferences.set({ [field]: Number(option.id) });
          reopen();
          return true;
        }
      });
    this.openOptionDialog({
      title: t("settings_card_depth_fine_tune_title"),
      message: t("settings_card_depth_fine_tune_hint_tv"),
      options: [
        { id: "edge", label: `${t("settings_card_depth_edge_value")}: ${current.cardDepthEdgeStrength}%` },
        { id: "sheen", label: `${t("settings_card_depth_sheen_value")}: ${current.cardDepthSheenStrength}%` },
        { id: "coverage", label: `${t("settings_card_depth_coverage_value")}: ${current.cardDepthEdgeCoverage}%` },
        { id: "reset", label: t("layout_reset_default") }
      ],
      selectedId: "edge",
      returnFocusKey: "layout:cardDepthFineTune",
      onSelect: (option) => {
        if (option.id === "reset") {
          LayoutPreferences.set({ cardDepthEdgeStrength: 28, cardDepthSheenStrength: 10, cardDepthEdgeCoverage: 0 });
          reopen();
          return true;
        }
        const [titleKey, field, max] = {
          edge: ["settings_card_depth_edge_value", "cardDepthEdgeStrength", 70],
          sheen: ["settings_card_depth_sheen_value", "cardDepthSheenStrength", 25],
          coverage: ["settings_card_depth_coverage_value", "cardDepthEdgeCoverage", 100]
        }[option.id];
        setTimeout(() => pickValue(titleKey, field, max), 0);
        return true;
      }
    });
  });
  ["Enabled", "PostersEnabled", "ContinueWatchingEnabled", "EpisodeCardsEnabled", "CastEnabled", "TrailersEnabled"].forEach((suffix) => {
    const field = `cardDepth${suffix}`;
    this.actionMap.set(`layout:${field}`, () => LayoutPreferences.set({ [field]: !LayoutPreferences.get()[field] }));
  });
  this.actionMap.set("layout:hideUnreleased", () => {
    LayoutPreferences.set({
      hideUnreleasedContent: !LayoutPreferences.get().hideUnreleasedContent
    });
    // Android pushes this home-catalog setting immediately, so a later pull
    // cannot restore the previous value.
    HomeCatalogSettingsSyncService.triggerPush();
  });
  this.actionMap.set("layout:useEpisodeThumbnailsInCw", () => {
    LayoutPreferences.set({
      useEpisodeThumbnailsInCw: !LayoutPreferences.get().useEpisodeThumbnailsInCw
    });
  });
  this.actionMap.set("layout:blurContinueWatchingNextUp", () => {
    LayoutPreferences.set({
      blurContinueWatchingNextUp: !LayoutPreferences.get().blurContinueWatchingNextUp
    });
  });
  this.actionMap.set("layout:nextUpFromFurthest", () => {
    LayoutPreferences.set({
      nextUpFromFurthestEpisode: !LayoutPreferences.get().nextUpFromFurthestEpisode
    });
  });
  this.actionMap.set("layout:showUnairedNextUp", () => {
    LayoutPreferences.set({ showUnairedNextUp: !LayoutPreferences.get().showUnairedNextUp });
  });
  this.actionMap.set("layout:showPremieresInCw", () => {
    LayoutPreferences.set({ showPremieresInCw: !LayoutPreferences.get().showPremieresInCw });
  });
  this.actionMap.set("layout:hideCalendar", () => {
    LayoutPreferences.set({ hideCalendar: !LayoutPreferences.get().hideCalendar });
  });
  this.actionMap.set("layout:showLibraryBadge", () => {
    const next = { showLibraryBadge: !LayoutPreferences.get().showLibraryBadge };
    LayoutPreferences.set(next);
    // Turning it on needs the library lookup before the next render.
    if (next.showLibraryBadge) {
      void import("../../../core/tracking/libraryBadgeIndex.js").then((module) =>
        module.refreshLibraryBadgeIndex({ force: true }).then((changed) => {
          if (changed) {
            this.requestBackgroundRender?.();
          }
        })
      );
    }
  });
  this.actionMap.set("layout:continueWatchingClickAction", () => {
    const options = [
      {
        id: "STREAM",
        labelKey: "layout_cw_click_stream",
        label: "Open Stream",
        description: t("layout_cw_click_stream_desc", {}, "Pick a source or resume playback")
      },
      {
        id: "DETAILS",
        labelKey: "layout_cw_click_details",
        label: "Open Details",
        description: t("layout_cw_click_details_desc", {}, "Open the details page of the title")
      },
      {
        id: "DETAILS_FOR_UPCOMING",
        labelKey: "layout_cw_click_details_upcoming",
        label: "Details for Upcoming Only",
        description: t(
          "layout_cw_click_details_upcoming_desc",
          {},
          "Open details for episodes that have not aired yet, the stream for the rest"
        )
      }
    ];
    this.openOptionDialog({
      title: t("layout_cw_click_action", {}, "On Select"),
      options,
      selectedId: String(model.layout.continueWatchingClickAction || "STREAM"),
      returnFocusKey: "layout:continueWatchingClickAction",
      optionRenderer: "single-choice",
      onSelect: (option) => {
        LayoutPreferences.set({ continueWatchingClickAction: String(option.id || "STREAM") });
      }
    });
  });
  this.actionMap.set("layout:continueWatchingSortMode", () => {
    const options = [
      {
        id: "default",
        labelKey: "layout_cw_sort_default",
        description: t("layout_cw_sort_default_desc")
      },
      {
        id: "streaming_style",
        labelKey: "layout_cw_sort_streaming",
        description: t("layout_cw_sort_streaming_desc")
      },
      {
        id: "split_upcoming",
        labelKey: "layout_cw_sort_split_upcoming",
        description: t("layout_cw_sort_split_upcoming_desc")
      }
    ];
    this.openOptionDialog({
      title: t("layout_cw_sort_mode"),
      options,
      selectedId: String(model.layout.continueWatchingSortMode || "default"),
      returnFocusKey: "layout:continueWatchingSortMode",
      optionRenderer: "single-choice",
      onSelect: (option) => {
        LayoutPreferences.set({ continueWatchingSortMode: String(option.id || "default") });
      }
    });
  });
  this.actionMap.set("layout:homeImdbRatings", () => {
    const current = LayoutPreferences.get().homeImdbRatingsVisibility;
    LayoutPreferences.set({
      homeImdbRatingsVisibility: current === "HIDE_ALL" ? "SHOW_ALL" : "HIDE_ALL"
    });
  });
  this.actionMap.set("layout:modernPosterLabels", () => {
    LayoutPreferences.set({ modernPosterLabelsEnabled: !LayoutPreferences.get().modernPosterLabelsEnabled });
  });
  this.actionMap.set("layout:posterLabels", () => {
    LayoutPreferences.set({ posterLabelsEnabled: !LayoutPreferences.get().posterLabelsEnabled });
  });
  this.actionMap.set("layout:addonName", () => {
    LayoutPreferences.set({
      catalogAddonNameEnabled: !LayoutPreferences.get().catalogAddonNameEnabled
    });
  });
  this.actionMap.set("layout:catalogType", () => {
    LayoutPreferences.set({
      catalogTypeSuffixEnabled: !LayoutPreferences.get().catalogTypeSuffixEnabled
    });
  });
  this.actionMap.set("layout:modernLandscapePosters", () => {
    LayoutPreferences.set({
      modernLandscapePostersEnabled: !LayoutPreferences.get().modernLandscapePostersEnabled
    });
  });
  this.actionMap.set("layout:alwaysShowLandscapeClearlogo", () => {
    LayoutPreferences.set({
      alwaysShowLandscapeClearlogo: !LayoutPreferences.get().alwaysShowLandscapeClearlogo
    });
  });
  this.actionMap.set("layout:modernHeroFullScreenBackdrop", () => {
    LayoutPreferences.set({
      modernHeroFullScreenBackdropEnabled: !LayoutPreferences.get().modernHeroFullScreenBackdropEnabled
    });
  });
  this.actionMap.set("layout:focusedPosterExpand", () => {
    LayoutPreferences.set({
      focusedPosterBackdropExpandEnabled: !LayoutPreferences.get().focusedPosterBackdropExpandEnabled
    });
  });
  this.actionMap.set("layout:focusedPosterExpandDelay", () => {
    const options = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((value) => ({
      id: String(value),
      label: `${value}s`
    }));
    this.openOptionDialog({
      title: t("settings.dialogs.backdropExpandDelay"),
      options,
      selectedId: String(model.layout.focusedPosterBackdropExpandDelaySeconds ?? 3),
      returnFocusKey: "layout:focusedPosterExpandDelay",
      onSelect: (option) => {
        LayoutPreferences.set({
          focusedPosterBackdropExpandDelaySeconds: Number(option.id || 0) || 0
        });
      }
    });
  });
  this.actionMap.set("layout:focusedPosterTrailer", () => {
    LayoutPreferences.set({
      focusedPosterBackdropTrailerEnabled: !LayoutPreferences.get().focusedPosterBackdropTrailerEnabled
    });
  });
  this.actionMap.set("layout:focusedPosterTrailerMuted", () => {
    LayoutPreferences.set({
      focusedPosterBackdropTrailerMuted: !LayoutPreferences.get().focusedPosterBackdropTrailerMuted
    });
  });
  this.actionMap.set("layout:focusedPosterTrailerTarget", () => {
    const options = [
      { id: "hero_media", labelKey: "settings.layout.trailerTargets.heroMedia" },
      { id: "hero_media_no_expand", labelKey: "settings.layout.trailerTargets.heroMediaNoExpand" },
      { id: "expanded_card", labelKey: "settings.layout.trailerTargets.expandedCard" }
    ];
    this.openOptionDialog({
      title: t("settings.dialogs.modernTrailerPlaybackLocation"),
      options,
      selectedId: String(model.layout.focusedPosterBackdropTrailerPlaybackTarget || "hero_media"),
      returnFocusKey: "layout:focusedPosterTrailerTarget",
      onSelect: (option) => {
        LayoutPreferences.set({
          focusedPosterBackdropTrailerPlaybackTarget: String(option.id || "hero_media")
        });
      }
    });
  });
  this.actionMap.set("layout:detail:trailerAutoplay", () => {
    PlayerSettingsStore.set({
      trailerAutoplay: !PlayerSettingsStore.get().trailerAutoplay
    });
  });
  this.actionMap.set("layout:detail:trailerDelay", () =>
    this.openOptionDialog({
      title: t("audio_trailer_delay", {}, "Trailer delay"),
      // Android slider: 3-15 s.
      options: Array.from({ length: 13 }, (_, index) => ({
        id: String(index + 3),
        label: `${index + 3}s`
      })),
      selectedId: String(model.player?.trailerDelaySeconds ?? 7),
      returnFocusKey: "layout:detail:trailerDelay",
      onSelect: (option) => PlayerSettingsStore.set({ trailerDelaySeconds: Number(option.id) })
    })
  );
  this.actionMap.set("layout:detail:trailerButton", () => {
    LayoutPreferences.set({
      detailPageTrailerButtonEnabled: !LayoutPreferences.get().detailPageTrailerButtonEnabled
    });
  });
  this.actionMap.set("layout:detail:trailerBackground", () => {
    LayoutPreferences.set({
      trailerPlayInBackground: !LayoutPreferences.get().trailerPlayInBackground
    });
  });
  this.actionMap.set("layout:detail:trailerSubtitles", () => {
    PlayerSettingsStore.set({
      trailerSubtitles: !PlayerSettingsStore.get().trailerSubtitles
    });
  });
  this.actionMap.set("layout:detail:seasonPosters", () => {
    LayoutPreferences.set({
      detailSeasonPostersEnabled: !LayoutPreferences.get().detailSeasonPostersEnabled
    });
  });
  this.actionMap.set("layout:focusedPosterTrailerContinueInDetails", () => {
    LayoutPreferences.set({
      focusedPosterTrailerContinueInDetails: !LayoutPreferences.get().focusedPosterTrailerContinueInDetails
    });
  });
  this.actionMap.set("layout:detail:shuffle", () =>
    LayoutPreferences.set({ randomEpisodeEnabled: !LayoutPreferences.get().randomEpisodeEnabled })
  );
  this.actionMap.set("layout:detail:blurUnwatched", () => {
    LayoutPreferences.set({
      blurUnwatchedEpisodes: !LayoutPreferences.get().blurUnwatchedEpisodes
    });
  });
  this.actionMap.set("layout:detail:episodeRatings", () => {
    const options = [
      { id: "SHOW_ALL", labelKey: "layout_ratings_show", label: "Show" },
      { id: "HIDE_EPISODES", labelKey: "layout_ratings_hide", label: "Hide" },
      {
        id: "HIDE_UNWATCHED_EPISODES",
        labelKey: "layout_ratings_hide_unwatched",
        label: "Hide Unwatched"
      }
    ];
    this.openOptionDialog({
      title: t("layout_episode_ratings", {}, "Episode Ratings"),
      message: t("layout_episode_ratings_sub"),
      options,
      selectedId: LayoutPreferences.get().detailImdbRatingsVisibility,
      returnFocusKey: "layout:detail:episodeRatings",
      onSelect: (option) => {
        LayoutPreferences.set({ detailImdbRatingsVisibility: String(option.id || "SHOW_ALL") });
      }
    });
  });
  this.actionMap.set("layout:detail:trailerPauseOnScroll", () =>
    LayoutPreferences.set({ trailerPauseOnScroll: !LayoutPreferences.get().trailerPauseOnScroll })
  );
  [
    ["layout:backgroundMode", "homeBackgroundMode"],
    ["layout:detail:backgroundMode", "detailBackgroundMode"]
  ].forEach(([focusKey, preference]) =>
    this.actionMap.set(focusKey, () =>
      this.openOptionDialog({
        title: t("layout_background_mode"),
        message: t("layout_background_mode_sub"),
        options: BACKGROUND_MODES.map((id) => ({
          id,
          labelKey: `layout_background_mode_${id.toLowerCase()}`,
          description: t(`layout_background_mode_${id.toLowerCase()}_desc`)
        })),
        selectedId: LayoutPreferences.get()[preference],
        returnFocusKey: focusKey,
        optionRenderer: "single-choice",
        onSelect: (option) => LayoutPreferences.set({ [preference]: option.id })
      })
    )
  );
  this.actionMap.set("layout:detail:episodeOptionsOverlay", () =>
    this.openOptionDialog({
      title: t("layout_episode_options_overlay"),
      message: t("layout_episode_options_overlay_sub"),
      options: ["BLUR", "ARTWORK", "NONE"].map((id) => ({
        id,
        labelKey: `layout_episode_options_overlay_${id.toLowerCase()}`,
        description: t(`layout_episode_options_overlay_${id.toLowerCase()}_desc`)
      })),
      selectedId: LayoutPreferences.get().episodeOptionsOverlayStyle,
      returnFocusKey: "layout:detail:episodeOptionsOverlay",
      optionRenderer: "single-choice",
      onSelect: (option) => LayoutPreferences.set({ episodeOptionsOverlayStyle: option.id })
    })
  );
}
