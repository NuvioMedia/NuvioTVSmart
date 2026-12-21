/* eslint-disable no-unused-vars */
import * as internals from "./playerScreenContext.js";
import { subtitleFontName } from "../../../core/player/subtitleFonts.js";
import { isEditingHdrSubtitleStyle, normalizeHdrBrightness, normalizeHdrTextColor } from "../../../core/player/hdrSubtitleStyle.js";

export function createPlayerScreenMethods52() {
  const {
    SubtitleAppearance,
    PlayerController,
    selectStartupAudioFallbackOption,
    resolveSubtitleStyleControlAvailability,
    Environment,
    TizenCapabilities,
    formatSubtitleVerticalOffset,
    normalizeSubtitleTextOpacity,
    SUBTITLE_LANGUAGE_OFF_KEY,
    isAssSubtitleCodec,
    t,
    normalizeComparableText,
    formatSubtitleDelay,
    normalizeSubtitleFontSize,
    normalizeSubtitleLanguageKey,
    subtitleLanguageLabel,
    styleChipLabel
  } = internals;

  return {
    applyStartupAudioFallback() {
      this.clearStartupAudioPreferenceRetry();
      this.startupAudioFallbackApplied = true;
      const fallbackOption = selectStartupAudioFallbackOption(this.collectAudioOptionItems());
      if (!this.isEmbeddedTrackDiscoverySupported?.() && fallbackOption?.entry?.implicitAudioTrack) {
        // Nothing to select: the container cannot expose its tracks, so the
        // runtime's default audio track is already the only fallback.
        this.startupAudioPreferenceApplied = true;
        return true;
      }
      if (!fallbackOption?.entry || !Number.isFinite(fallbackOption.entryIndex)) {
        this.startupAudioPreferenceApplied = true;
        return true;
      }

      const conversionPending =
        fallbackOption.requiresAudioConversion &&
        !PlayerController.webOsDtsAudioState &&
        !PlayerController.tizenDtsAudioState;
      if (!fallbackOption.selected || conversionPending) {
        this.startupAudioPreferenceApplying = true;
        try {
          this.applyAudioTrack(fallbackOption.entryIndex, { automaticFallback: true });
        } finally {
          this.startupAudioPreferenceApplying = false;
        }
      }

      if (Environment.isWebOS() && this.pendingWebOsAudioSelection) {
        this.startupAudioPreferenceApplied = false;
        return false;
      }

      // The preferred language is unavailable or discovery hit its bounded limit.
      // If the runtime cannot expose/select tracks, its default first track remains
      // the fallback instead of keeping startup muted indefinitely.
      this.startupAudioPreferenceApplied = true;
      return true;
    },
    findStartupPreferredSubtitleOption(targets = this.getStartupAutoSelectSubtitleLanguageTargets(), mode = "language") {
      const normalizedTargets = Array.isArray(targets) ? targets.filter(Boolean) : [];
      if (!normalizedTargets.length) {
        return null;
      }

      const options = this.collectSubtitleOptionItems().filter((entry) => entry.languageKey !== SUBTITLE_LANGUAGE_OFF_KEY);
      const matchTarget = (entry, target) => this.matchesStartupSubtitleTarget(entry, target);
      const findMatch = (target, { sourceType = null, forced = null } = {}) =>
        options.find((entry) => {
          if (sourceType && entry.sourceType !== sourceType) {
            return false;
          }
          if (forced === true && !entry.isForced) {
            return false;
          }
          if (forced === false && entry.isForced) {
            return false;
          }
          return forced === true ? this.matchesStartupSubtitleTargetForForced(entry, target) : matchTarget(entry, target);
        });

      for (const target of normalizedTargets) {
        if (mode === "audio-forced") {
          const forcedInternal = findMatch(target, { sourceType: "internal", forced: true });
          if (forcedInternal) return forcedInternal;
          if (Environment.isWebOS()) {
            // Android can rely on ExoPlayer's forced flag, while webOS can omit
            // it for embedded tracks. Keep embedded tracks ahead of addons and
            // relax only the regional match for an explicitly forced track.
            const compatibleForcedInternal = options.find(
              (entry) => entry.sourceType === "internal" && entry.isForced && matchTarget(entry, target)
            );
            if (compatibleForcedInternal) return compatibleForcedInternal;
          }
          const forcedAddon = findMatch(target, { sourceType: "addon", forced: true });
          if (forcedAddon) return forcedAddon;
          continue;
        }

        const internalMatch = findMatch(target, { sourceType: "internal", forced: false });
        if (internalMatch) return internalMatch;
        const addonMatch = findMatch(target, { sourceType: "addon", forced: false });
        if (addonMatch) return addonMatch;
      }

      return null;
    },
    findRememberedInternalSubtitleOption(preference = {}, { languageOnly = false } = {}) {
      const options = this.collectSubtitleOptionItems().filter(
        (entry) => entry.sourceType === "internal" && !entry.disabled && entry.languageKey !== SUBTITLE_LANGUAGE_OFF_KEY
      );
      const normalizeTrackId = (value) =>
        String(value ?? "")
          .toLowerCase()
          .replace(/\s+/g, " ")
          .trim();
      const targetId = normalizeTrackId(preference.trackId);
      const targetName = normalizeComparableText(preference.name || "");
      const targetLanguage = normalizeSubtitleLanguageKey(preference.language || "");
      const describe = (option) => {
        const current = this.getSubtitleTrackPreference(option);
        return {
          id: normalizeTrackId(current.trackId),
          name: normalizeComparableText(current.name || ""),
          language: normalizeSubtitleLanguageKey(current.language || "")
        };
      };
      const languageMatches = (currentLanguage, { allowBase = false } = {}) => {
        if (!targetLanguage || !currentLanguage) return false;
        if (currentLanguage === targetLanguage) return true;
        return Boolean(allowBase && currentLanguage.split("-")[0] === targetLanguage.split("-")[0]);
      };

      if (languageOnly) {
        const match = options.find((option) => {
          const current = describe(option);
          return languageMatches(current.language, { allowBase: true }) && (preference.isForced !== true || option.isForced);
        });
        return match ? { option: match, strict: false } : null;
      }

      if (targetId) {
        const exactId = options.find((option) => {
          const current = describe(option);
          return (
            current.id === targetId &&
            (!targetLanguage || current.language === targetLanguage) &&
            (!targetName || current.name === targetName || current.name.includes(targetName))
          );
        });
        if (exactId) return { option: exactId, strict: true };
      }

      if (targetName) {
        const exactName = options.find((option) => {
          const current = describe(option);
          return current.name === targetName && (!targetLanguage || current.language === targetLanguage);
        });
        if (exactName) return { option: exactName, strict: true };
        const containedName = options.find((option) => {
          const current = describe(option);
          return current.name.includes(targetName) && (!targetLanguage || current.language === targetLanguage);
        });
        if (containedName) return { option: containedName, strict: true };
      }

      if (!targetLanguage) return null;
      const languageMatch = options.find((option) => {
        const current = describe(option);
        return languageMatches(current.language, { allowBase: true }) && (preference.isForced !== true || option.isForced);
      });
      return languageMatch ? { option: languageMatch, strict: false } : null;
    },
    findRememberedAddonSubtitleOption(preference = {}, { languageFallback = true } = {}) {
      const options = this.collectSubtitleOptionItems().filter(
        (entry) => entry.sourceType === "addon" && !entry.disabled && entry.languageKey !== SUBTITLE_LANGUAGE_OFF_KEY
      );
      const exactText = (value) => String(value ?? "").trim();
      const targetId = exactText(preference.addonId);
      const targetUrl = exactText(preference.addonUrl);
      const targetAddon = exactText(preference.addonName);
      const targetLanguage = normalizeSubtitleLanguageKey(preference.language || "");
      const describe = (option) => {
        const current = this.getSubtitleTrackPreference(option);
        return {
          id: exactText(current.addonId),
          url: exactText(current.addonUrl),
          addon: exactText(current.addonName),
          language: normalizeSubtitleLanguageKey(current.language || "")
        };
      };
      const exact = options.find((option) => {
        const current = describe(option);
        const idMatches = targetId ? current.id === targetId : targetUrl && current.url === targetUrl;
        return Boolean(idMatches && (!targetAddon || current.addon === targetAddon));
      });
      if (exact || !languageFallback || !targetLanguage) return exact || null;

      const languageMatches = (currentLanguage) =>
        Boolean(currentLanguage && (currentLanguage === targetLanguage || currentLanguage.split("-")[0] === targetLanguage.split("-")[0]));
      const sameAddon = targetAddon
        ? options.find((option) => {
            const current = describe(option);
            return current.addon === targetAddon && languageMatches(current.language);
          })
        : null;
      return sameAddon || options.find((option) => languageMatches(describe(option).language)) || null;
    },
    applyStartupRememberedSubtitleOption(option) {
      if (!option?.entry) return false;
      const selectedOption = this.collectSubtitleOptionItems().find((entry) => entry.selected);
      if (selectedOption?.id !== option.id || selectedOption?.sourceType !== option.sourceType) {
        this.startupSubtitlePreferenceApplying = true;
        this.startupSubtitleRestoring = true;
        try {
          this.selectSubtitleOption(option, { focusOptions: false });
        } finally {
          this.startupSubtitlePreferenceApplying = false;
          this.startupSubtitleRestoring = false;
        }
      }
      const appliedOption = this.collectSubtitleOptionItems().find((entry) => entry.selected);
      return appliedOption?.id === option.id && appliedOption?.sourceType === option.sourceType;
    },
    matchesStartupSubtitleTarget(entry, target) {
      if (!entry || !target) {
        return false;
      }
      if (target === "forced") {
        return Boolean(entry.isForced);
      }
      if (entry.languageKey === target) {
        return true;
      }
      const targetBase = String(target).split("-")[0];
      const entryBase = String(entry.languageKey || "").split("-")[0];
      if (targetBase && entryBase && targetBase === entryBase) {
        return true;
      }
      const normalizedTitle = normalizeComparableText(entry.title || "");
      const normalizedLabel = normalizeComparableText(entry.languageLabel || "");
      const targetLabel = normalizeComparableText(subtitleLanguageLabel(target));
      return Boolean(targetLabel && (normalizedTitle === targetLabel || normalizedLabel === targetLabel));
    },
    matchesStartupSubtitleTargetForForced(entry, target) {
      if (!entry || !target) {
        return false;
      }
      const normalizedTarget = normalizeSubtitleLanguageKey(target);
      const entryLanguage = normalizeSubtitleLanguageKey(entry.languageKey);
      if (entryLanguage === normalizedTarget) {
        return true;
      }
      if (normalizedTarget.includes("-")) {
        return false;
      }
      return this.matchesStartupSubtitleTarget(entry, normalizedTarget);
    },
    applyStartupSubtitlePreference() {
      if (this.startupSubtitlePreferenceApplying || this.userSubtitleTrackSelected) {
        return false;
      }

      const configuredPreferenceMode = this.getStartupSubtitlePreferenceMode();
      const preferredSubtitleTargets = this.getStartupAutoSelectSubtitleLanguageTargets();
      if (configuredPreferenceMode !== "off" && !this.startupAudioPreferenceApplied && this.isAudioPreferenceDiscoveryPending()) {
        return false;
      }
      const forcedTarget = configuredPreferenceMode === "audio-forced" ? this.getStartupForcedSubtitleLanguageTarget() : null;
      // Match Android TV: forced-only applies when the selected audio already
      // matches the subtitle language; foreign audio uses normal subtitles.
      const preferenceMode = configuredPreferenceMode === "audio-forced" && !forcedTarget ? "language" : configuredPreferenceMode;
      const preferredTargets =
        preferenceMode === "audio-forced" ? (forcedTarget ? [forcedTarget] : preferredSubtitleTargets) : preferredSubtitleTargets;
      if (this.startupSubtitlePreferenceApplied) {
        // Mirror Android TV (PlayerRuntimeControllerTracks.kt / SubtitleRaceConditionUpgradeTest):
        // once a secondary-language track was auto-selected, allow upgrading to a
        // newly loaded primary-language addon track while keeping manual picks untouched.
        const rememberedTypeForUpgrade = String(this.rememberedSubtitleTrackPreference?.type || "")
          .trim()
          .toUpperCase();
        const primaryTargetForUpgrade = preferredTargets[0] || null;
        if (
          preferenceMode !== "language" ||
          !primaryTargetForUpgrade ||
          rememberedTypeForUpgrade === "INTERNAL" ||
          rememberedTypeForUpgrade === "DISABLED"
        ) {
          return false;
        }
        const currentOptions = this.collectSubtitleOptionItems();
        const activeOption = currentOptions.find((entry) => entry.selected && entry.languageKey !== SUBTITLE_LANGUAGE_OFF_KEY);
        const isPrimarySatisfied = Boolean(activeOption && this.matchesStartupSubtitleTarget(activeOption, primaryTargetForUpgrade));
        const hasBetterAddonMatch =
          !isPrimarySatisfied &&
          currentOptions.some(
            (entry) =>
              entry.sourceType === "addon" &&
              entry.languageKey !== SUBTITLE_LANGUAGE_OFF_KEY &&
              !entry.isForced &&
              this.matchesStartupSubtitleTarget(entry, primaryTargetForUpgrade)
          );
        if (!hasBetterAddonMatch) {
          return false;
        }
      }
      const isStillLoading = this.isSubtitlePreferenceDiscoveryPending();

      if (
        this.shouldUseStartupForcedSubtitles() &&
        !this.collectAudioOptionItems().some((entry) => entry.selected && entry.languageKey) &&
        this.isAudioPreferenceDiscoveryPending()
      ) {
        return false;
      }

      if (preferenceMode === "off") {
        if (
          this.selectedSubtitleTrackIndex >= 0 ||
          this.selectedEmbeddedSubtitleTrackIndex >= 0 ||
          this.selectedAddonSubtitleId ||
          this.selectedManifestSubtitleTrackId
        ) {
          const offEntry = this.getSubtitleEntries("builtIn").find((entry) => entry.id === "subtitle-off") || { trackIndex: -1 };
          this.startupSubtitlePreferenceApplying = true;
          try {
            this.applySubtitleEntry(offEntry);
          } finally {
            this.startupSubtitlePreferenceApplying = false;
          }
          this.startupSubtitlePreferenceApplied = true;
          return true;
        }
        if (!isStillLoading) {
          this.startupSubtitlePreferenceApplied = true;
          return true;
        }
        return false;
      }

      const selectedOption = this.collectSubtitleOptionItems().find(
        (entry) => entry.selected && entry.languageKey !== SUBTITLE_LANGUAGE_OFF_KEY
      );
      const preferredOption = this.findStartupPreferredSubtitleOption(preferredTargets, preferenceMode);
      const builtInSubtitleDiscoveryPending = Boolean(
        this.embeddedSubtitleLoading ||
        this.manifestLoading ||
        (this.trackDiscoveryInProgress && (this.canDiscoverEmbeddedSubtitleTracks() || this.isCurrentSourceAdaptiveManifest())) ||
        this.isWebOsEngineFsEmbeddedTrackDiscoveryPending()
      );
      const rememberedSubtitle = this.rememberedSubtitleTrackPreference;
      const rememberedType = String(rememberedSubtitle?.type || "")
        .trim()
        .toUpperCase();
      if (rememberedType === "DISABLED") {
        const offEntry = this.getSubtitleEntries("builtIn").find((entry) => entry.id === "subtitle-off") || { trackIndex: -1 };
        this.startupSubtitlePreferenceApplying = true;
        try {
          this.applySubtitleEntry(offEntry);
        } finally {
          this.startupSubtitlePreferenceApplying = false;
        }
        this.startupSubtitlePreferenceApplied = true;
        return true;
      }

      if (rememberedType === "ADDON") {
        const exactRememberedAddonOption = this.findRememberedAddonSubtitleOption(rememberedSubtitle, {
          languageFallback: false
        });
        if (exactRememberedAddonOption) {
          const applied = this.applyStartupRememberedSubtitleOption(exactRememberedAddonOption);
          this.startupSubtitlePreferenceApplied = applied;
          return applied;
        }

        const addonDiscoveryPending = Boolean(this.subtitleLoading || (!this.subtitles?.length && this.trackDiscoveryInProgress));
        if (addonDiscoveryPending) {
          const primaryTarget = preferredTargets[0] || null;
          const sameLanguageProvisional = this.findRememberedInternalSubtitleOption(rememberedSubtitle, { languageOnly: true })?.option;
          const primaryProvisional =
            !sameLanguageProvisional &&
            primaryTarget &&
            preferredOption &&
            this.matchesStartupSubtitleTarget(preferredOption, primaryTarget)
              ? preferredOption
              : null;
          const provisionalOption = sameLanguageProvisional || primaryProvisional;
          if (provisionalOption && !provisionalOption.selected) {
            this.applyStartupRememberedSubtitleOption(provisionalOption);
          }
          this.startupSubtitlePreferenceApplied = false;
          return false;
        }

        const rememberedAddonOption = this.findRememberedAddonSubtitleOption(rememberedSubtitle);
        if (rememberedAddonOption) {
          const applied = this.applyStartupRememberedSubtitleOption(rememberedAddonOption);
          this.startupSubtitlePreferenceApplied = applied;
          return applied;
        }
      }

      if (rememberedType === "INTERNAL") {
        const rememberedInternalMatch = this.findRememberedInternalSubtitleOption(rememberedSubtitle);
        if (rememberedInternalMatch) {
          if (builtInSubtitleDiscoveryPending && !rememberedInternalMatch.strict) {
            return false;
          }
          const applied = this.applyStartupRememberedSubtitleOption(rememberedInternalMatch.option);
          this.startupSubtitlePreferenceApplied = applied;
          return applied;
        }
        if (builtInSubtitleDiscoveryPending) {
          return false;
        }
        const rememberedAddonFallback = this.findRememberedAddonSubtitleOption(rememberedSubtitle);
        if (rememberedAddonFallback) {
          const applied = this.applyStartupRememberedSubtitleOption(rememberedAddonFallback);
          this.startupSubtitlePreferenceApplied = applied;
          return applied;
        }
        if (this.isSubtitlePreferenceDiscoveryPending()) {
          return false;
        }
      }

      // Android only reaches the addon fallback after its first internal text-track
      // scan. Smart-TV discovery is asynchronous, so do not latch an addon match
      // while a preferred embedded/manifest track can still be discovered.
      if (preferredOption?.sourceType === "addon" && builtInSubtitleDiscoveryPending) {
        return false;
      }
      // Mirror Android TV (PlayerRuntimeControllerTracks.kt AUTO_SUB defer):
      // do not latch a secondary-language internal track while addon subtitles
      // are still loading so a primary-language addon track can take precedence.
      const primaryTarget = preferredTargets[0] || null;
      const addonSubtitleDiscoveryPending = Boolean(this.subtitleLoading || (!this.subtitles?.length && this.trackDiscoveryInProgress));
      if (
        primaryTarget &&
        preferredOption &&
        !this.matchesStartupSubtitleTarget(preferredOption, primaryTarget) &&
        addonSubtitleDiscoveryPending
      ) {
        return false;
      }
      if (selectedOption && preferredOption?.id === selectedOption.id) {
        this.startupSubtitlePreferenceApplied = true;
        return true;
      }

      if (!preferredOption?.entry) {
        if (!isStillLoading) {
          if (preferenceMode === "audio-forced" || selectedOption) {
            const offEntry = this.getSubtitleEntries("builtIn").find((entry) => entry.id === "subtitle-off") || { trackIndex: -1 };
            this.startupSubtitlePreferenceApplying = true;
            try {
              this.applySubtitleEntry(offEntry);
            } finally {
              this.startupSubtitlePreferenceApplying = false;
            }
          }
          this.startupSubtitlePreferenceApplied = true;
          return true;
        }
        return false;
      }

      this.startupSubtitlePreferenceApplying = true;
      try {
        this.selectSubtitleOption(preferredOption, { focusOptions: false });
      } finally {
        this.startupSubtitlePreferenceApplying = false;
      }

      const appliedOption = this.collectSubtitleOptionItems().find(
        (entry) => entry.selected && entry.languageKey !== SUBTITLE_LANGUAGE_OFF_KEY
      );
      const applied = Boolean(appliedOption && preferredTargets.some((target) => this.matchesStartupSubtitleTarget(appliedOption, target)));
      this.startupSubtitlePreferenceApplied = applied;
      return applied;
    },
    getSubtitleStyleControls() {
      const style = this.subtitleStyleSettings || {};
      const appearance = SubtitleAppearance.normalizeSubtitleAppearance(style);
      const background = SubtitleAppearance.splitSubtitleBackground(style.backgroundColor);
      const subtitleFontLabel = (fontId) =>
        fontId === "serif"
          ? t("sub_font_serif", {}, "Serif")
          : fontId === "mono"
            ? t("sub_font_mono", {}, "Monospace")
            : subtitleFontName(fontId) || t("sub_font_default", {}, "Default");
      const selectedEmbeddedTrack = this.webOsEmbeddedTextSubtitleTrack;
      const embeddedAssStyleManaged = Boolean(
        Environment.isWebOS() &&
        Number(this.selectedEmbeddedSubtitleTrackIndex) >= 0 &&
        selectedEmbeddedTrack &&
        (isAssSubtitleCodec(selectedEmbeddedTrack.codec) ||
          isAssSubtitleCodec(selectedEmbeddedTrack.codec_name) ||
          isAssSubtitleCodec(selectedEmbeddedTrack.codecId) ||
          /\bASS\b|\bSSA\b/i.test(String(selectedEmbeddedTrack.name || "")))
      );
      const assStylesManaged = Boolean(
        this.webOsEmbeddedTextSubtitleUsingAss || this.isAssAddonSubtitleActive() || embeddedAssStyleManaged
      );
      const htmlRendererActive = Boolean(
        this.webOsEmbeddedTextSubtitleUsingAss ||
        this.isAssAddonSubtitleActive() ||
        (this.htmlSubtitleSelectedId &&
          ((Array.isArray(this.htmlSubtitleCues) && this.htmlSubtitleCues.length > 0) ||
            PlayerController.shouldRenderAvPlaySubtitleCallbacksInHtml?.()))
      );
      const usingTizenAvPlay = Boolean(Environment.isTizen() && PlayerController.isUsingAvPlay?.());
      const rendererMode = htmlRendererActive ? "html" : PlayerController.getAvPlaySubtitleOutputMode?.() || "none";
      const usingWebOsNative = Boolean(Environment.isWebOS() && PlayerController.isUsingNativePlayback?.() && !htmlRendererActive);
      const availability = resolveSubtitleStyleControlAvailability({
        isTizenAvPlay: usingTizenAvPlay,
        isWebOsNative: usingWebOsNative,
        rendererMode,
        supportsExternalDelay: PlayerController.supportsAvPlayExternalSubtitleDelay?.() === true,
        preserveAssStyles: assStylesManaged,
        supportsAssPlacement: this.assSubtitleRenderer?.supportsPlacement === true,
        bitmap: Boolean(this.bitmapSubtitleTrack || selectedEmbeddedTrack?.bitmapSubtitle)
      });
      const unavailableValue = assStylesManaged
        ? t("subtitle_style_preserves_ass", {}, "ASS/SSA styles are preserved")
        : TizenCapabilities.isAdvancedSubtitleStylingLimited()
          ? t("player_subtitle_tizen_advanced_unavailable_short", {}, "Not fully supported on this TV")
          : t("subtitle_style_unavailable_native", {}, "Unavailable with native subtitles");
      const isEditingHdrStyle = isEditingHdrSubtitleStyle(style, this.isCurrentPlaybackHdr?.() === true);
      return [
        {
          id: "delay",
          label: t("subtitle_tab_delay", {}, "Delay"),
          value: formatSubtitleDelay(this.subtitleDelayMs)
        },
        {
          id: "font",
          label: t("sub_font", {}, "Font"),
          value: subtitleFontLabel(style.fontId)
        },
        {
          id: "fontSize",
          label: t("subtitle_style_font_size", {}, "Font Size"),
          value: `${normalizeSubtitleFontSize(style.fontSize)}%`
        },
        {
          id: "stripSdh",
          label: t("sub_strip_sdh", {}, "Strip SDH subtitles"),
          value: style.stripSdh ? t("subtitle_style_on", {}, "On") : t("subtitle_style_off", {}, "Off")
        },
        {
          id: "bold",
          label: t("subtitle_style_bold", {}, "Bold"),
          value: style.bold ? t("subtitle_style_on", {}, "On") : t("subtitle_style_off", {}, "Off")
        },
        {
          id: "textColor",
          label: isEditingHdrStyle ? t("sub_hdr_text_color", {}, "HDR Text Color") : t("subtitle_style_text_color", {}, "Text Color"),
          value: styleChipLabel(isEditingHdrStyle ? normalizeHdrTextColor(style.hdrTextColor) : style.textColor || "#FFFFFF")
        },
        {
          id: "textOpacity",
          label: t("subtitle_style_text_opacity", {}, "Text Opacity"),
          value: `${normalizeSubtitleTextOpacity(style.textOpacity)}%`
        },
        {
          id: "backgroundColor",
          label: t("sub_background", {}, "Background"),
          value: background.opacity > 0 ? styleChipLabel(background.color) : t("subtitle_style_off", {}, "Off")
        },
        {
          id: "backgroundOpacity",
          label: t("sub_bg_opacity", {}, "Background Opacity"),
          value: `${background.opacity}%`
        },
        {
          id: "backgroundRadius",
          label: t("sub_bg_roundness", {}, "Corner Roundness"),
          value: String(appearance.backgroundRadius)
        },
        {
          id: "outlineEnabled",
          label: t("subtitle_style_outline", {}, "Outline"),
          value: style.outlineEnabled ? t("subtitle_style_on", {}, "On") : t("subtitle_style_off", {}, "Off")
        },
        {
          id: "outlineColor",
          label: t("subtitle_style_outline_color", {}, "Outline Color"),
          value: styleChipLabel(style.outlineColor || "#000000")
        },
        {
          id: "outlineSize",
          label: t("sub_outline_width", {}, "Outline Width"),
          value: String(appearance.outlineSize)
        },
        {
          id: "shadowEnabled",
          label: t("sub_shadow", {}, "Drop Shadow"),
          value: appearance.shadowEnabled ? t("subtitle_style_on", {}, "On") : t("subtitle_style_off", {}, "Off")
        },
        {
          id: "shadowOpacity",
          label: t("sub_shadow_opacity", {}, "Shadow Opacity"),
          value: `${appearance.shadowOpacity}%`
        },
        {
          id: "shadowSize",
          label: t("sub_shadow_size", {}, "Shadow Size"),
          value: String(appearance.shadowSize)
        },
        {
          id: "verticalOffset",
          label: t("subtitle_style_bottom_offset", {}, "Bottom Offset"),
          value: formatSubtitleVerticalOffset(style.verticalOffset)
        },
        ...(isEditingHdrStyle
          ? [
              {
                id: "hdrBrightness",
                label: t("sub_hdr_brightness", {}, "HDR Brightness"),
                value: `${normalizeHdrBrightness(style.hdrBrightness)}%`
              }
            ]
          : []),
        { id: "reset", label: t("subtitle_style_defaults", {}, "Reset Defaults"), value: "" }
      ].map((item) => {
        const disabled = availability[item.id] === false;
        return {
          ...item,
          disabled,
          value: disabled ? unavailableValue : item.value
        };
      });
    },
    schedulePersistPlayerPresentationSettings(delayMs = 400) {
      clearTimeout(this.persistSettingsTimer);
      this.persistSettingsTimer = setTimeout(() => {
        this.persistSettingsTimer = null;
        this.persistPlayerPresentationSettings();
      }, delayMs);
    },
    flushPersistPlayerPresentationSettings() {
      if (this.persistSettingsTimer) {
        clearTimeout(this.persistSettingsTimer);
        this.persistSettingsTimer = null;
        this.persistPlayerPresentationSettings();
      }
    }
  };
}
