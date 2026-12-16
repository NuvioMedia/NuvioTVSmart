/* eslint-disable no-unused-vars */
import * as internals from "./settingsScreenContext.js";

// Android PlaybackStreamSelectionSection, PlaybackUpNextSection and PlaybackSkipSegmentsSection.
export function renderPlaybackGroups(model) {
  const {
    formatHalfStepSettingValue,
    STREAM_AUTOPLAY_MODE_OPTIONS,
    STREAM_AUTOPLAY_SOURCE_OPTIONS,
    STREAM_AUTOPLAY_TIMEOUT_OPTIONS,
    labelForOptionId,
    formatReuseCacheDuration,
    t,
    arePluginsSupported
  } = internals;
  const player = model.player;
  const mode = String(player.streamAutoPlayMode || "MANUAL");
  const source =
    !arePluginsSupported() && player.streamAutoPlaySource === "ENABLED_PLUGINS_ONLY"
      ? "INSTALLED_ADDONS_ONLY"
      : String(player.streamAutoPlaySource || "ALL_SOURCES");
  const selectionSummary = (selected, allKey) => (selected?.length ? t("autoplay_selected_count", [selected.length]) : t(allKey));
  const thresholdMinutes = String(player.nextEpisodeThresholdMode || "PERCENTAGE").toUpperCase() === "MINUTES_BEFORE_END";
  const autoSkipEnabled = Boolean(player.skipIntroEnabled);
  return {
    stream: `
          <div class="settings-stack">
            ${this.renderActionRow({
              focusKey: "playback:autoStreamMode",
              title: t("autoplay_stream_selection"),
              value: labelForOptionId(STREAM_AUTOPLAY_MODE_OPTIONS, mode, t("autoplay_mode_manual"))
            })}
            ${
              mode === "REGEX_MATCH"
                ? this.renderActionRow({
                    focusKey: "playback:autoStreamRegex",
                    title: t("autoplay_regex_title"),
                    subtitle: String(player.streamAutoPlayRegex || "").trim() || t("autoplay_regex_placeholder")
                  })
                : ""
            }
            ${
              mode !== "MANUAL"
                ? `${this.renderToggleRow({
                    focusKey: "playback:autoStreamFallback",
                    title: t("autoplay_fallback_next_source"),
                    subtitle: t("autoplay_fallback_next_source_sub"),
                    checked: player.streamAutoPlayFallbackOnFailure === true
                  })}${
                    player.streamAutoPlayFallbackOnFailure === true
                      ? `${this.renderActionRow({
                          focusKey: "playback:autoStreamFallbackMaxSources",
                          title: t("autoplay_fallback_max_sources"),
                          subtitle: t("autoplay_fallback_max_sources_sub"),
                          value: String(player.streamAutoPlayFallbackMaxSources)
                        })}${this.renderActionRow({
                          focusKey: "playback:autoStreamFallbackTimeout",
                          title: t("autoplay_fallback_startup_timeout"),
                          subtitle: t("autoplay_fallback_startup_timeout_sub"),
                          value: t("autoplay_fallback_startup_timeout_value", [player.streamAutoPlayFallbackStartupTimeoutSeconds])
                        })}`
                      : ""
                  }${this.renderActionRow({
                    focusKey: "playback:autoStreamSource",
                    title: t("autoplay_scope"),
                    value: labelForOptionId(STREAM_AUTOPLAY_SOURCE_OPTIONS, source, t("autoplay_scope_all"))
                  })}${
                    source !== "ENABLED_PLUGINS_ONLY"
                      ? this.renderActionRow({
                          focusKey: "playback:autoStreamAddons",
                          title: t("autoplay_allowed_addons"),
                          value: selectionSummary(player.streamAutoPlaySelectedAddons, "autoplay_all_addons")
                        })
                      : ""
                  }${
                    arePluginsSupported() && source !== "INSTALLED_ADDONS_ONLY"
                      ? this.renderActionRow({
                          focusKey: "playback:autoStreamPlugins",
                          title: t("autoplay_allowed_plugins"),
                          value: selectionSummary(player.streamAutoPlaySelectedPlugins, "autoplay_all_plugins")
                        })
                      : ""
                  }`
                : ""
            }
            ${this.renderActionRow({
              focusKey: "playback:autoStreamTimeout",
              title: t("autoplay_timeout_title"),
              subtitle: t("autoplay_timeout_sub"),
              value: labelForOptionId(
                STREAM_AUTOPLAY_TIMEOUT_OPTIONS,
                player.streamAutoPlayTimeoutSeconds,
                `${player.streamAutoPlayTimeoutSeconds}s`
              )
            })}
            ${this.renderToggleRow({
              focusKey: "playback:preloadNextEpisode",
              title: t("autoplay_preload_next_episode"),
              subtitle: t("autoplay_preload_next_episode_sub"),
              checked: player.preloadNextEpisodeSources === true
            })}
            ${this.renderToggleRow({
              focusKey: "playback:reuseLastLink",
              title: t("autoplay_reuse_last_link"),
              subtitle: t("autoplay_reuse_last_link_sub"),
              checked: Boolean(player.streamReuseLastLinkEnabled)
            })}
            ${
              player.streamReuseLastLinkEnabled
                ? this.renderActionRow({
                    focusKey: "playback:reuseLastLinkCache",
                    title: t("autoplay_last_link_cache"),
                    value: formatReuseCacheDuration(player.streamReuseLastLinkCacheHours)
                  })
                : ""
            }
          </div>
        `,
    upNext: `
          <div class="settings-stack">
            ${this.renderToggleRow({
              focusKey: "playback:autoplay",
              title: t("autoplay_next_episode"),
              subtitle: t("autoplay_next_episode_sub"),
              checked: Boolean(player.autoplayNextEpisode)
            })}
            ${
              player.autoplayNextEpisode && mode === "MANUAL"
                ? this.renderToggleRow({
                    focusKey: "playback:nextEpisodeFallback",
                    title: t("autoplay_next_episode_fallback"),
                    subtitle: t("autoplay_next_episode_fallback_sub"),
                    checked: player.streamAutoPlayNextEpisodeFallbackEnabled !== false
                  })
                : ""
            }
            ${this.renderActionRow({
              focusKey: "playback:nextEpisodeThresholdMode",
              title: t("autoplay_threshold_mode"),
              value: thresholdMinutes ? t("autoplay_threshold_min") : t("autoplay_threshold_pct")
            })}
            ${this.renderActionRow({
              focusKey: "playback:nextEpisodeThresholdValue",
              title: thresholdMinutes ? t("autoplay_threshold_min_title") : t("autoplay_threshold_pct_title"),
              subtitle: t("autoplay_threshold_pct_sub"),
              value: thresholdMinutes
                ? formatHalfStepSettingValue(player.nextEpisodeThresholdMinutesBeforeEnd ?? 2, " min")
                : `${formatHalfStepSettingValue(player.nextEpisodeThresholdPercent ?? 99, "")}%`
            })}
            ${
              player.autoplayNextEpisode
                ? `${this.renderToggleRow({
                    focusKey: "playback:stillWatching",
                    title: t("still_watching_setting_title"),
                    subtitle: t("still_watching_setting_sub"),
                    checked: Boolean(player.stillWatchingEnabled)
                  })}${
                    player.stillWatchingEnabled
                      ? this.renderActionRow({
                          focusKey: "playback:stillWatchingThreshold",
                          title: t("still_watching_threshold_title"),
                          subtitle: t("still_watching_threshold_sub"),
                          value: String(player.stillWatchingEpisodeThreshold ?? 3)
                        })
                      : ""
                  }`
                : ""
            }
            ${this.renderToggleRow({
              focusKey: "playback:preferBingeGroup",
              title: t("autoplay_prefer_binge_group"),
              subtitle: t("autoplay_prefer_binge_group_sub"),
              checked: Boolean(player.streamAutoPlayPreferBingeGroupForNextEpisode)
            })}
            ${
              player.streamAutoPlayPreferBingeGroupForNextEpisode
                ? this.renderToggleRow({
                    focusKey: "playback:reuseBingeGroup",
                    title: t("autoplay_reuse_binge_group"),
                    subtitle: t("autoplay_reuse_binge_group_sub"),
                    checked: Boolean(player.streamAutoPlayReuseBingeGroup)
                  })
                : ""
            }
            ${this.renderToggleRow({
              focusKey: "playback:postPlayRecommendations",
              title: t("autoplay_post_play_recommendations"),
              subtitle: t("autoplay_post_play_recommendations_sub"),
              checked: player.postPlayRecommendationsEnabled !== false
            })}
            ${
              player.postPlayRecommendationsEnabled !== false
                ? this.renderActionRow({
                    focusKey: "playback:postPlayMovieThreshold",
                    title: t("autoplay_post_play_movie_threshold"),
                    subtitle: t("autoplay_post_play_movie_threshold_sub"),
                    value: `${player.postPlayMovieThresholdPercent ?? 96}%`
                  })
                : ""
            }
          </div>
        `,
    skip: `
          <div class="settings-stack">
            ${this.renderToggleRow({
              focusKey: "playback:skipIntro",
              title: t("playback_skip_intro"),
              subtitle: t("playback_skip_intro_sub"),
              checked: Boolean(player.skipIntroEnabled)
            })}
            ${this.renderSectionLabel(t("playback_auto_skip_segments"), t("playback_auto_skip_segments_sub"))}
            ${["intro", "recap", "outro", "movie-credits"]
              .map((type) => {
                const key = `auto_skip_${type.replace(/-/g, "_")}`;
                return this.renderToggleRow({
                  focusKey: `playback:autoSkip:${type}`,
                  title: t(key),
                  subtitle: t(`${key}_sub`),
                  checked: player.autoSkipSegmentTypes?.includes(type),
                  disabled: !autoSkipEnabled
                });
              })
              .join("")}
          </div>
        `
  };
}
