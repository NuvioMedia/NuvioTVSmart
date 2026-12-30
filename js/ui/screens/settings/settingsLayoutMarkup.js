import { renderCustomPosterSettings } from "./settingsCustomPosterSection.js";
import * as internals from "./settingsScreenContext.js";

// Android LayoutSettingsScreen: the same sections, rows, order and visibility rules.
export const CARD_WIDTH_PRESETS = [
  ["layout_preset_compact", 104],
  ["layout_preset_dense", 112],
  ["layout_preset_standard", 120],
  ["layout_preset_balanced", 126],
  ["layout_preset_comfort", 134],
  ["layout_preset_large", 140]
];
export const CARD_RADIUS_PRESETS = [
  ["layout_preset_sharp", 0],
  ["layout_preset_subtle", 4],
  ["layout_preset_classic", 8],
  ["layout_preset_rounded", 12],
  ["layout_preset_pill", 16]
];
export const CARD_DEPTH_EDGE_PRESETS = [
  ["settings_card_depth_edge_subtle", 28],
  ["settings_card_depth_edge_balanced", 42],
  ["settings_card_depth_edge_bold", 56]
];
export const CARD_DEPTH_SHEEN_PRESETS = [
  ["settings_card_depth_sheen_off", 0],
  ["settings_card_depth_sheen_soft", 10],
  ["settings_card_depth_sheen_bright", 16]
];
export const CARD_DEPTH_COVERAGE_PRESETS = [
  ["settings_card_depth_coverage_top", 0],
  ["settings_card_depth_coverage_half", 50],
  ["settings_card_depth_coverage_full", 100]
];
const CARD_DEPTH_SURFACES = [
  ["PostersEnabled", "settings_card_depth_surface_posters"],
  ["ContinueWatchingEnabled", "settings_card_depth_surface_continue_watching"],
  ["EpisodeCardsEnabled", "settings_card_depth_surface_episodes"],
  ["CastEnabled", "settings_card_depth_surface_cast"],
  ["TrailersEnabled", "settings_card_depth_surface_trailers"]
];

/** Android focusedPosterHasOptions: Grid has no focused poster options. */
export function layoutFocusedPosterHasOptions(layout = {}) {
  return String(layout.homeLayout || "").toLowerCase() !== "grid";
}

export function renderLayoutMarkup(model) {
  const { isModernSidebarBlurAvailable, HOME_LAYOUT_OPTIONS, SECTION_META, t } = internals;
  const expanded = this.expandedSections.layout;
  const layout = model.layout;
  const selectedLayout = String(layout.homeLayout || "").toLowerCase();
  const isModern = selectedLayout === "modern";
  const isClassic = selectedLayout === "classic";
  const isModernLandscape = isModern && Boolean(layout.modernLandscapePostersEnabled);
  const presets = (list) => list.map(([key, value]) => ({ label: t(key), value }));
  const setLayout = (partial) => internals.LayoutPreferences.set(partial);
  const label = (text) => this.renderSectionLabel(text);
  const backgroundModeRow = (focusKey, mode) =>
    this.renderActionRow({
      focusKey,
      title: t("layout_background_mode"),
      subtitle: t("layout_background_mode_sub"),
      value: t(`layout_background_mode_${mode.toLowerCase()}`)
    });

  const homeLayoutBody = `
          <div class="settings-stack">
            <div class="settings-layout-grid">
              ${HOME_LAYOUT_OPTIONS.map((option) =>
                this.renderLayoutCard(option, selectedLayout === option.id, `layout:layout:${option.id}`)
              ).join("")}
            </div>
            ${
              isModern
                ? this.renderToggleRow({
                    focusKey: "layout:modernHeroFullScreenBackdrop",
                    title: t("layout_fullscreen_hero_backdrop"),
                    subtitle: t("layout_fullscreen_hero_backdrop_sub"),
                    checked: Boolean(layout.modernHeroFullScreenBackdropEnabled)
                  }) + backgroundModeRow("layout:backgroundMode", layout.homeBackgroundMode)
                : ""
            }
            ${
              isClassic
                ? this.renderToggleRow({
                    focusKey: "layout:classicFocusGradient",
                    title: t("layout_classic_focus_gradient"),
                    subtitle: t("layout_classic_focus_gradient_sub"),
                    checked: Boolean(layout.classicFocusGradientEnabled)
                  })
                : ""
            }
            ${
              !isModern
                ? this.renderToggleRow({
                    focusKey: "layout:heroSection",
                    title: t("layout_show_hero"),
                    subtitle: t("layout_show_hero_sub"),
                    checked: Boolean(layout.heroSectionEnabled)
                  })
                : ""
            }
            ${
              !isModern && layout.heroSectionEnabled
                ? this.renderActionRow({
                    focusKey: "layout:heroCatalogs",
                    title: t("layout_hero_catalogs"),
                    subtitle: t("layout_hero_catalogs_sub"),
                    value: layout.heroCatalogKeys?.length ? String(layout.heroCatalogKeys.length) : ""
                  })
                : ""
            }
          </div>
        `;

  if (model.experience?.mode === "ESSENTIAL") {
    return `
            ${this.renderSectionHeader({
              labelKey: "layout_title",
              subtitleKey: "layout_selection_subtitle"
            })}
            <div class="settings-group-card"><div class="settings-stack">${homeLayoutBody}</div></div>`;
  }

  const homeRatingsShown = layout.homeImdbRatingsVisibility !== "HIDE_ALL";
  const homeContentBody = `
          <div class="settings-stack">
            ${
              isModern
                ? this.renderToggleRow({
                    focusKey: "layout:modernPosterLabels",
                    title: t("layout_poster_labels"),
                    subtitle: t("layout_modern_poster_labels_sub"),
                    checked: Boolean(layout.modernPosterLabelsEnabled)
                  })
                : `${this.renderToggleRow({
                    focusKey: "layout:posterLabels",
                    title: t("layout_poster_labels"),
                    subtitle: t("layout_poster_labels_sub"),
                    checked: Boolean(layout.posterLabelsEnabled)
                  })}${this.renderToggleRow({
                    focusKey: "layout:addonName",
                    title: t("layout_addon_name"),
                    subtitle: t("layout_addon_name_sub"),
                    checked: Boolean(layout.catalogAddonNameEnabled)
                  })}`
            }
            ${this.renderToggleRow({
              focusKey: "layout:catalogType",
              title: t("layout_catalog_type"),
              subtitle: t("layout_catalog_type_sub"),
              checked: Boolean(layout.catalogTypeSuffixEnabled)
            })}
            ${this.renderToggleRow({
              focusKey: "layout:hideUnreleased",
              title: t("layout_hide_unreleased"),
              subtitle: t("layout_hide_unreleased_sub"),
              checked: Boolean(layout.hideUnreleasedContent)
            })}
            ${this.renderToggleRow({
              focusKey: "layout:homeImdbRatings",
              title: t("layout_overall_ratings"),
              subtitle: homeRatingsShown ? t("layout_overall_ratings_sub_on") : t("layout_overall_ratings_sub_off"),
              checked: homeRatingsShown
            })}
            ${
              // Grid only shows descriptions in the hero carousel, Classic also in expanded cards.
              isModern || layout.heroSectionEnabled || (isClassic && layout.focusedPosterBackdropExpandEnabled)
                ? this.renderToggleRow({
                    focusKey: "layout:heroDescriptionAutoScroll",
                    title: t("layout_hero_description_auto_scroll"),
                    subtitle: t("layout_hero_description_auto_scroll_sub"),
                    checked: Boolean(layout.heroDescriptionAutoScrollEnabled)
                  })
                : ""
            }
          </div>
        `;

  const discoverEnabled = layout.discoverLocation !== "off";
  const sidebarBody = `
          <div class="settings-stack">
            ${this.renderToggleRow({
              focusKey: "layout:modernSidebar",
              title: t("layout_modern_sidebar"),
              subtitle: t("layout_modern_sidebar_sub"),
              checked: Boolean(layout.modernSidebar)
            })}
            ${
              layout.modernSidebar
                ? `${
                    isModernSidebarBlurAvailable()
                      ? this.renderToggleRow({
                          focusKey: "layout:modernSidebarBlur",
                          title: t("layout_modern_sidebar_blur"),
                          subtitle: t("layout_modern_sidebar_blur_sub"),
                          checked: Boolean(layout.modernSidebarBlur)
                        })
                      : ""
                  }${this.renderToggleRow({
                    focusKey: "layout:collapseSidebar",
                    title: t("layout_hide_floating_pill"),
                    subtitle: t("layout_hide_floating_pill_sub"),
                    checked: Boolean(layout.collapseSidebar)
                  })}`
                : this.renderToggleRow({
                    focusKey: "layout:collapseSidebar",
                    title: t("layout_collapse_sidebar"),
                    subtitle: t("layout_collapse_sidebar_sub"),
                    checked: Boolean(layout.collapseSidebar)
                  })
            }
            ${this.renderToggleRow({
              focusKey: "layout:showDiscover",
              title: t("layout_show_discover"),
              subtitle: t("layout_show_discover_sub"),
              checked: discoverEnabled
            })}
            ${
              discoverEnabled
                ? this.renderActionRow({
                    focusKey: "layout:searchDiscover",
                    title: t("layout_discover_location_action"),
                    value:
                      layout.discoverLocation === "in_sidebar"
                        ? t("layout_discover_location_in_sidebar")
                        : t("layout_discover_location_in_search")
                  })
                : ""
            }
            ${this.renderToggleRow({
              focusKey: "layout:hideCalendar",
              title: t("layout_hide_calendar"),
              subtitle: t("layout_hide_calendar_sub"),
              checked: Boolean(layout.hideCalendar)
            })}
          </div>
        `;

  const continueWatchingEnabled = layout.continueWatchingEnabled !== false;
  const cwStyle = String(layout.continueWatchingCardStyle || "card");
  const episodeThumbnailsApply = cwStyle !== "poster";
  const cwClickAction = String(layout.continueWatchingClickAction || "STREAM");
  const cwSortMode = String(layout.continueWatchingSortMode || "default");
  const continueWatchingBody = `
          <div class="settings-stack">
            ${this.renderToggleRow({
              focusKey: "layout:continueWatchingEnabled",
              title: t("layout_cw_enabled"),
              subtitle: t("layout_cw_enabled_sub"),
              checked: continueWatchingEnabled
            })}
            ${
              continueWatchingEnabled
                ? `
            <div class="settings-layout-grid settings-cw-style-grid">
              ${["card", "wide", "poster"]
                .map((style) => {
                  const focusKey = `layout:continueWatchingCardStyle:${style}`;
                  this.actionMap.set(focusKey, () => setLayout({ continueWatchingCardStyle: style }));
                  return this.renderLayoutCard(
                    { id: `cw-${style}`, labelKey: `layout_cw_card_style_${style}` },
                    cwStyle === style,
                    focusKey
                  );
                })
                .join("")}
            </div>
            ${this.renderToggleRow({
              focusKey: "layout:useEpisodeThumbnailsInCw",
              title: t(episodeThumbnailsApply ? "layout_use_episode_thumbnails_cw" : "layout_use_episode_thumbnails_calendar"),
              subtitle: t(episodeThumbnailsApply ? "layout_use_episode_thumbnails_cw_sub" : "layout_use_episode_thumbnails_calendar_sub"),
              checked: layout.useEpisodeThumbnailsInCw !== false
            })}
            ${
              layout.useEpisodeThumbnailsInCw !== false
                ? this.renderToggleRow({
                    focusKey: "layout:blurContinueWatchingNextUp",
                    title: t(episodeThumbnailsApply ? "layout_blur_cw_next_up" : "layout_blur_calendar"),
                    subtitle: t(episodeThumbnailsApply ? "layout_blur_cw_next_up_sub" : "layout_blur_calendar_sub"),
                    checked: Boolean(layout.blurContinueWatchingNextUp)
                  })
                : ""
            }
            ${this.renderToggleRow({
              focusKey: "layout:nextUpFromFurthest",
              title: t("layout_next_up_furthest_episode"),
              subtitle: t("layout_next_up_furthest_episode_sub"),
              checked: layout.nextUpFromFurthestEpisode !== false
            })}
            ${this.renderToggleRow({
              focusKey: "layout:showUnairedNextUp",
              title: t("layout_show_unaired_next_up"),
              subtitle: t("layout_show_unaired_next_up_sub"),
              checked: layout.showUnairedNextUp !== false
            })}
            ${this.renderToggleRow({
              focusKey: "layout:showPremieresInCw",
              title: t("layout_show_premieres_in_cw"),
              subtitle: t("layout_show_premieres_in_cw_sub"),
              checked: layout.showPremieresInCw !== false
            })}
            ${this.renderActionRow({
              focusKey: "layout:continueWatchingClickAction",
              title: t("layout_cw_click_action"),
              subtitle: t("layout_cw_click_action_sub"),
              value: t(
                cwClickAction === "DETAILS"
                  ? "layout_cw_click_details"
                  : cwClickAction === "DETAILS_FOR_UPCOMING"
                    ? "layout_cw_click_details_upcoming"
                    : "layout_cw_click_stream"
              )
            })}
            ${this.renderActionRow({
              focusKey: "layout:continueWatchingSortMode",
              title: t("layout_cw_sort_mode"),
              subtitle: t("layout_cw_sort_mode_sub"),
              value: t(
                cwSortMode === "split_upcoming"
                  ? "layout_cw_sort_split_upcoming"
                  : cwSortMode === "streaming_style"
                    ? "layout_cw_sort_streaming"
                    : "layout_cw_sort_default"
              )
            })}`
                : ""
            }
          </div>
        `;

  const showFocusedAutoplay = Boolean(layout.focusedPosterBackdropExpandEnabled) || isModernLandscape;
  const focusedPosterBody = `
          <div class="settings-stack">
            ${
              !isModernLandscape
                ? `${this.renderToggleRow({
                    focusKey: "layout:focusedPosterExpand",
                    title: t("layout_expand_poster"),
                    subtitle: t("layout_expand_poster_sub"),
                    checked: Boolean(layout.focusedPosterBackdropExpandEnabled)
                  })}${
                    layout.focusedPosterBackdropExpandEnabled
                      ? this.renderActionRow({
                          focusKey: "layout:focusedPosterExpandDelay",
                          title: t("layout_expand_delay"),
                          subtitle: t("layout_expand_delay_sub"),
                          value: `${Number(layout.focusedPosterBackdropExpandDelaySeconds ?? 3)}s`
                        })
                      : ""
                  }`
                : ""
            }
            ${
              showFocusedAutoplay
                ? this.renderToggleRow({
                    focusKey: "layout:focusedPosterTrailer",
                    title: t(isModern ? "layout_autoplay_trailer" : "layout_autoplay_trailer_expanded"),
                    subtitle: t(isModern ? "layout_autoplay_trailer_sub" : "layout_autoplay_trailer_expanded_sub"),
                    checked: Boolean(layout.focusedPosterBackdropTrailerEnabled)
                  })
                : ""
            }
            ${
              showFocusedAutoplay && layout.focusedPosterBackdropTrailerEnabled
                ? `${this.renderToggleRow({
                    focusKey: "layout:focusedPosterTrailerMuted",
                    title: t("layout_trailer_muted"),
                    subtitle: t(isModern ? "layout_trailer_muted_sub_preview" : "layout_trailer_muted_sub_expanded"),
                    checked: Boolean(layout.focusedPosterBackdropTrailerMuted)
                  })}${this.renderToggleRow({
                    focusKey: "layout:focusedPosterTrailerContinueInDetails",
                    title: t("layout_trailer_continue_in_details"),
                    subtitle: t("layout_trailer_continue_in_details_sub"),
                    checked: layout.focusedPosterTrailerContinueInDetails === true
                  })}${
                    isModern
                      ? this.renderActionRow({
                          focusKey: "layout:focusedPosterTrailerTarget",
                          title: t("settings.layout.trailerTarget.title"),
                          subtitle: t("settings.layout.trailerTarget.subtitle"),
                          value:
                            String(layout.focusedPosterBackdropTrailerPlaybackTarget || "hero_media") === "expanded_card"
                              ? t("settings.layout.trailerTargets.expandedCard")
                              : String(layout.focusedPosterBackdropTrailerPlaybackTarget || "hero_media") === "hero_media_no_expand"
                                ? t("settings.layout.trailerTargets.heroMediaNoExpand")
                                : t("settings.layout.trailerTargets.heroMedia")
                        })
                      : ""
                  }`
                : ""
            }
          </div>
        `;

  const posterCardBody = `
          <div class="settings-stack">
            ${this.renderOptionChipRow({
              focusPrefix: "layout:posterWidth",
              title: t("layout_card_width"),
              options: presets(CARD_WIDTH_PRESETS),
              selectedValue: Number(layout.posterCardWidthDp),
              onSelect: (value) => setLayout({ posterCardWidthDp: value })
            })}
            ${this.renderOptionChipRow({
              focusPrefix: "layout:posterRadius",
              title: t("layout_card_radius"),
              options: presets(CARD_RADIUS_PRESETS),
              selectedValue: Number(layout.posterCardCornerRadiusDp),
              onSelect: (value) => setLayout({ posterCardCornerRadiusDp: value })
            })}
            ${this.renderToggleRow({
              focusKey: "layout:modernLandscapePosters",
              title: t("layout_landscape_posters"),
              subtitle: t("layout_landscape_posters_sub"),
              checked: Boolean(layout.modernLandscapePostersEnabled)
            })}
            ${this.renderToggleRow({
              focusKey: "layout:alwaysShowLandscapeClearlogo",
              title: t("layout_always_show_landscape_clearlogo"),
              subtitle: t("layout_always_show_landscape_clearlogo_sub"),
              checked: Boolean(layout.alwaysShowLandscapeClearlogo)
            })}
            ${this.renderToggleRow({
              focusKey: "layout:showLibraryBadge",
              title: t("layout_show_library_badge"),
              subtitle: t("layout_show_library_badge_sub"),
              checked: layout.showLibraryBadge !== false
            })}
            ${this.renderActionRow({ focusKey: "layout:posterCardReset", title: t("layout_reset_default"), icon: "" })}
          </div>
        `;

  const cardDepthBody = `
          <div class="settings-stack">
            ${this.renderToggleRow({
              focusKey: "layout:cardDepthEnabled",
              title: t("settings_card_depth_enabled"),
              subtitle: t("settings_card_depth_description"),
              checked: Boolean(layout.cardDepthEnabled)
            })}
            ${
              layout.cardDepthEnabled
                ? `
            ${this.renderOptionChipRow({
              focusPrefix: "layout:cardDepthEdge",
              title: t("settings_card_depth_edge"),
              options: presets(CARD_DEPTH_EDGE_PRESETS),
              selectedValue: Number(layout.cardDepthEdgeStrength),
              onSelect: (value) => setLayout({ cardDepthEdgeStrength: value })
            })}
            ${this.renderOptionChipRow({
              focusPrefix: "layout:cardDepthSheen",
              title: t("settings_card_depth_sheen"),
              options: presets(CARD_DEPTH_SHEEN_PRESETS),
              selectedValue: Number(layout.cardDepthSheenStrength),
              onSelect: (value) => setLayout({ cardDepthSheenStrength: value })
            })}
            ${this.renderOptionChipRow({
              focusPrefix: "layout:cardDepthCoverage",
              title: t("settings_card_depth_edge_coverage"),
              options: presets(CARD_DEPTH_COVERAGE_PRESETS),
              selectedValue: Number(layout.cardDepthEdgeCoverage),
              onSelect: (value) => setLayout({ cardDepthEdgeCoverage: value })
            })}
            ${this.renderActionRow({
              focusKey: "layout:cardDepthFineTune",
              title: t("settings_card_depth_fine_tune"),
              subtitle: t("settings_card_depth_fine_tune_hint_tv")
            })}
            ${label(t("settings_card_depth_apply_to"))}
            ${CARD_DEPTH_SURFACES.map(([suffix, key]) =>
              this.renderToggleRow({
                focusKey: `layout:cardDepth${suffix}`,
                title: t(key),
                checked: layout[`cardDepth${suffix}`] !== false
              })
            ).join("")}`
                : ""
            }
            ${this.renderActionRow({ focusKey: "layout:cardDepthReset", title: t("layout_reset_default"), icon: "" })}
          </div>`;

  const trailerAutoplayEnabled = Boolean(model.player?.trailerAutoplay);
  const detailRatings = String(layout.detailImdbRatingsVisibility || "SHOW_ALL");
  const overlayStyle = String(layout.episodeOptionsOverlayStyle || "BLUR");
  const detailPageBody = `
          <div class="settings-stack">
            ${backgroundModeRow("layout:detail:backgroundMode", layout.detailBackgroundMode)}
            ${label(t("layout_detail_group_episodes"))}
            ${this.renderActionRow({
              focusKey: "layout:detail:episodeOptionsOverlay",
              title: t("layout_episode_options_overlay"),
              subtitle: t("layout_episode_options_overlay_sub"),
              value: t(
                overlayStyle === "NONE"
                  ? "layout_episode_options_overlay_none"
                  : overlayStyle === "ARTWORK"
                    ? "layout_episode_options_overlay_artwork"
                    : "layout_episode_options_overlay_blur"
              )
            })}
            ${this.renderToggleRow({
              focusKey: "layout:detail:shuffle",
              title: t("random_episode_title"),
              subtitle: t("layout_random_episode_sub"),
              checked: Boolean(layout.randomEpisodeEnabled)
            })}
            ${this.renderToggleRow({
              focusKey: "layout:detail:seasonPosters",
              title: t("layout_season_posters"),
              subtitle: t("layout_season_posters_sub"),
              checked: layout.detailSeasonPostersEnabled === true
            })}
            ${this.renderToggleRow({
              focusKey: "layout:detail:blurUnwatched",
              title: t("layout_blur_unwatched"),
              subtitle: t("layout_blur_unwatched_sub"),
              checked: Boolean(layout.blurUnwatchedEpisodes)
            })}
            ${this.renderActionRow({
              focusKey: "layout:detail:episodeRatings",
              title: t("layout_episode_ratings"),
              subtitle: t("layout_episode_ratings_sub"),
              value: t(
                detailRatings === "HIDE_UNWATCHED_EPISODES"
                  ? "layout_ratings_hide_unwatched"
                  : detailRatings === "HIDE_EPISODES" || detailRatings === "HIDE_ALL"
                    ? "layout_ratings_hide"
                    : "layout_ratings_show"
              )
            })}
            ${label(t("layout_detail_group_trailers"))}
            ${this.renderToggleRow({
              focusKey: "layout:detail:trailerAutoplay",
              title: t("audio_autoplay_trailers"),
              subtitle: t("audio_autoplay_trailers_sub"),
              checked: trailerAutoplayEnabled
            })}
            ${
              trailerAutoplayEnabled
                ? `${this.renderToggleRow({
                    focusKey: "layout:detail:trailerBackground",
                    title: t("layout_trailer_play_in_background"),
                    subtitle: t("layout_trailer_play_in_background_sub"),
                    checked: layout.trailerPlayInBackground === true
                  })}${
                    layout.trailerPlayInBackground === true
                      ? this.renderToggleRow({
                          focusKey: "layout:detail:trailerPauseOnScroll",
                          title: t("layout_trailer_pause_on_scroll"),
                          subtitle: t("layout_trailer_pause_on_scroll_sub"),
                          checked: layout.trailerPauseOnScroll !== false
                        })
                      : ""
                  }${this.renderActionRow({
                    focusKey: "layout:detail:trailerDelay",
                    title: t("audio_trailer_delay"),
                    value: `${model.player?.trailerDelaySeconds ?? 7}s`
                  })}`
                : ""
            }
            ${this.renderToggleRow({
              focusKey: "layout:detail:trailerSubtitles",
              title: t("layout_trailer_subtitles"),
              subtitle: t("layout_trailer_subtitles_sub"),
              checked: model.player?.trailerSubtitles === true
            })}
            ${this.renderToggleRow({
              focusKey: "layout:detail:trailerButton",
              title: t("layout_trailer_button"),
              subtitle: t("layout_trailer_button_sub"),
              checked: Boolean(layout.detailPageTrailerButtonEnabled)
            })}
            ${label(t("layout_detail_group_metadata"))}
            ${this.renderToggleRow({
              focusKey: "layout:detail:preferExternalMeta",
              title: t("layout_prefer_external_meta"),
              subtitle: t("layout_prefer_external_meta_sub"),
              checked: layout.preferExternalMetaAddonDetail !== false
            })}
            ${this.renderToggleRow({
              focusKey: "layout:showFullReleaseDate",
              title: t("layout_show_full_release_date"),
              subtitle: t("layout_show_full_release_date_sub"),
              checked: layout.showFullReleaseDate !== false
            })}
          </div>
        `;

  const groups = [
    ["homeLayout", "dashboard", "layout_section_home", "layout_section_home_desc", homeLayoutBody],
    ["homeContent", "view_agenda", "layout_section_content", "layout_section_content_desc", homeContentBody],
    ["sidebar", "view_sidebar", "layout_section_sidebar", "layout_section_sidebar_desc", sidebarBody],
    ["continueWatching", "history", "layout_section_continue_watching", "layout_section_continue_watching_desc", continueWatchingBody],
    layoutFocusedPosterHasOptions(layout)
      ? ["focusedPoster", "center_focus_strong", "layout_section_focused", "layout_section_focused_desc", focusedPosterBody]
      : null,
    ["posterCard", "rounded_corner", "layout_section_card_style", "layout_section_card_style_desc", posterCardBody],
    ["cardDepth", "view_in_ar", "settings_card_depth_title", "layout_section_card_depth_desc", cardDepthBody],
    [
      "customPosters",
      "photo_library",
      "layout_custom_poster_title",
      "layout_section_custom_poster_desc",
      `<div class="settings-stack">${renderCustomPosterSettings.call(this)}</div>`
    ],
    ["detailPage", "description", "layout_section_detail", "layout_section_detail_desc", detailPageBody],
    [
      "streams",
      "view_list",
      "layout_section_streams",
      "layout_section_streams_desc",
      `<div class="settings-stack">${this.renderStreamsGroupBody(model)}</div>`
    ]
  ].filter(Boolean);

  return `
          ${this.renderSectionHeader(SECTION_META.find((item) => item.id === "layout"))}
          <div class="settings-group-card settings-group-card-fill">
            <div class="settings-stack">
              ${groups
                .map(([id, leadingIcon, titleKey, subtitleKey, bodyHtml]) =>
                  this.renderCollapsibleRow({
                    focusKey: `layout:toggle:${id}`,
                    leadingIcon,
                    title: t(titleKey),
                    subtitle: t(subtitleKey),
                    expanded: Boolean(expanded[id]),
                    bodyHtml
                  })
                )
                .join("")}
            </div>
          </div>
        `;
}
