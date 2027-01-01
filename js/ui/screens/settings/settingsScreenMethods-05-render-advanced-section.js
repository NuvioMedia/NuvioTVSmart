import { setVidaaHomeMotion } from "../../../platform/vidaa/homeMotion.js";
import * as internals from "./settingsScreenContext.js";
import { CalendarRepository } from "../../../data/repository/calendarRepository.js";
import { NO_NEXT_UP_SEEDS_STORAGE_KEY, OLDER_NEXT_UP_CHECKS_STORAGE_KEY } from "../home/continueWatchingStability.js";
import { continueWatchingEnrichmentCacheKey } from "../home/homeScreenHelpers-09-normalize-continue-watching-item.js";
import { APP_ICON_OPTIONS, getAppIconOption, setAppIconOption } from "../../../data/local/appIconSettings.js";
import { queueProfileSettingsCloudSync } from "../../../data/local/profileScopedStore.js";
import { renderAmbientSection } from "./settingsAmbientSection.js";
import { DeviceLocalPlayerPreferences } from "../../../data/local/deviceLocalPlayerPreferences.js";

function scaleUiPx(value) {
  return Number(value) * (Number(globalThis.__NUVIO_WEBOS_UI_PLANE__?.scale) || 1);
}

export function createSettingsScreenMethods05() {
  const {
    LocalStore,
    ThemeStore,
    ThemeManager,
    ThemeColors,
    MemberAccessRepository,
    availableThemeIds,
    areCustomThemeColorsSolid,
    encodeCustomThemeColors,
    parseCustomThemeColor,
    resolveCustomThemeColors,
    LayoutPreferences,
    ExperienceModeStore,
    ProfileManager,
    isFastHorizontalNavigationEnabled,
    CW_DISPLAY_SNAPSHOT_KEY,
    CW_ENRICHMENT_CACHE_KEY,
    LIBRARY_PREMIERE_CACHE_KEY,
    I18n,
    THEME_OPTIONS,
    FONT_OPTIONS,
    LANGUAGE_OPTIONS,
    SECTION_META,
    t,
    escapeHtml,
    labelForFont,
    labelForLanguage,
    settingsScrollIndicatorMarkup
  } = internals;

  return {
    renderAdvancedSection(model) {
      const root = globalThis.document?.documentElement;
      const isVidaa = root?.classList?.contains("vidaa-tv");
      let motionRow = "";
      if (isVidaa && model.experience?.mode !== "ESSENTIAL") {
        const focusKey = "advanced:homeMotion";
        const title = t("advanced_home_motion", {}, "Modern Home animations (experimental)");
        const subtitle = t("advanced_home_motion_hint", {}, "Off keeps the default behavior. Full may stutter on slower TVs.");
        const options = [
          { id: "off", label: t("advanced_home_motion_off", {}, "Off (default)") },
          { id: "balanced", label: t("advanced_home_motion_balanced", {}, "Balanced") },
          { id: "full", label: t("advanced_home_motion_full", {}, "Full") }
        ];
        const selected = options.find((item) => item.id === root.dataset?.vidaaHomeMotion) || options[0];
        this.actionMap.set(focusKey, () => {
          this.openOptionDialog({
            title,
            message: subtitle,
            options,
            selectedId: selected.id,
            returnFocusKey: focusKey,
            onSelect: (option) => setVidaaHomeMotion(option.id)
          });
        });
        motionRow = this.renderActionRow({ focusKey, title, subtitle, value: selected.label });
      }
      this.actionMap.set("advanced:fastHorizontalNavigation", () => {
        LayoutPreferences.set({
          fastHorizontalNavigationEnabled: !isFastHorizontalNavigationEnabled()
        });
      });
      this.actionMap.set("advanced:startupSplash", () => {
        ProfileManager.setStartupSplashEnabled(!ProfileManager.isStartupSplashEnabled());
        // Android keeps the splash in the profile's synced layout settings.
        queueProfileSettingsCloudSync(ProfileManager.getActiveProfileId());
      });
      this.actionMap.set("advanced:rememberLastProfile", () => {
        ProfileManager.setRememberLastProfileEnabled(!ProfileManager.isRememberLastProfileEnabled());
      });
      this.actionMap.set("advanced:confirmExit", () => {
        ProfileManager.setConfirmExitEnabled(!ProfileManager.isConfirmExitEnabled());
      });
      this.actionMap.set("advanced:playerStatsHud", () => {
        DeviceLocalPlayerPreferences.setPlayerStatsHudButtonEnabled(!DeviceLocalPlayerPreferences.isPlayerStatsHudButtonEnabled());
      });
      const isEssential = model.experience?.mode === "ESSENTIAL";
      this.actionMap.set("advanced:switchExperience", () => {
        const targetMode = isEssential ? "ADVANCED" : "ESSENTIAL";
        this.openOptionDialog({
          title: t(
            targetMode === "ADVANCED" ? "experience_mode_confirm_advanced_title" : "experience_mode_confirm_essential_title",
            {},
            targetMode === "ADVANCED" ? "Switch to Advanced?" : "Switch to Essential?"
          ),
          message: t(
            targetMode === "ADVANCED" ? "experience_mode_confirm_advanced_subtitle" : "experience_mode_confirm_essential_subtitle",
            {},
            "Your saved settings stay unchanged and you can switch back anytime."
          ),
          options: [
            { id: "cancel", labelKey: "action_cancel" },
            { id: "confirm", labelKey: "profile_confirm" }
          ],
          selectedId: "confirm",
          returnFocusKey: "advanced:switchExperience",
          dialogClassName: "settings-action-dialog",
          onSelect: (option) => {
            if (option.id === "confirm") ExperienceModeStore.set({ mode: targetMode });
          }
        });
      });
      this.actionMap.set("advanced:clearContinueWatchingCache", () => {
        const profileId = String(ProfileManager.getActiveProfileId() || "1");
        const snapshotStore = LocalStore.get(CW_DISPLAY_SNAPSHOT_KEY, {});
        const snapshotPrefix = `${profileId}:`;
        const legacyZeroKey = (key) => (typeof key === "string" && key.endsWith("::") ? `${key.slice(0, -2)}:0:0` : "");
        // Shared enrichment cache: keep entries still referenced by another
        // profile's snapshot and drop active-only entries plus orphans.
        const referencedByOtherProfiles = new Set();
        if (snapshotStore && typeof snapshotStore === "object") {
          for (const [scopeKey, entry] of Object.entries(snapshotStore)) {
            if (scopeKey.startsWith(snapshotPrefix)) continue;
            for (const item of Array.isArray(entry?.items) ? entry.items : []) {
              const key = continueWatchingEnrichmentCacheKey(item);
              if (!key) continue;
              referencedByOtherProfiles.add(key);
              const legacyKey = legacyZeroKey(key);
              if (legacyKey) referencedByOtherProfiles.add(legacyKey);
            }
          }
        }
        const enrichment = LocalStore.get(CW_ENRICHMENT_CACHE_KEY, {});
        if (enrichment && typeof enrichment === "object") {
          const next = {};
          let changed = false;
          for (const [key, value] of Object.entries(enrichment)) {
            if (referencedByOtherProfiles.has(key)) {
              next[key] = value;
            } else {
              changed = true;
            }
          }
          if (changed) {
            if (Object.keys(next).length) LocalStore.set(CW_ENRICHMENT_CACHE_KEY, next);
            else LocalStore.remove(CW_ENRICHMENT_CACHE_KEY);
          }
        }
        if (snapshotStore && typeof snapshotStore === "object") {
          const nextSnapshot = Object.fromEntries(Object.entries(snapshotStore).filter(([key]) => !key.startsWith(snapshotPrefix)));
          if (Object.keys(nextSnapshot).length) {
            LocalStore.set(CW_DISPLAY_SNAPSHOT_KEY, nextSnapshot);
          } else if (Object.keys(snapshotStore).length) {
            LocalStore.remove(CW_DISPLAY_SNAPSHOT_KEY);
          }
        }
        const removeProfileBucket = (key) => {
          const stored = LocalStore.get(key, {});
          if (!stored || typeof stored !== "object" || !Object.prototype.hasOwnProperty.call(stored, profileId)) {
            return;
          }
          const next = { ...stored };
          delete next[profileId];
          if (Object.keys(next).length) LocalStore.set(key, next);
          else LocalStore.remove(key);
        };
        removeProfileBucket(LIBRARY_PREMIERE_CACHE_KEY);
        removeProfileBucket(NO_NEXT_UP_SEEDS_STORAGE_KEY);
        removeProfileBucket(OLDER_NEXT_UP_CHECKS_STORAGE_KEY);
        CalendarRepository.expireAll();
        this.advancedCacheCleared = true;
      });
      this.actionMap.set("advanced:networkSpeedTest", () => {
        this.startNetworkSpeedTest();
      });
      this.actionMap.set("advanced:streamSpeedTest", () => {
        this.startStreamSpeedTest();
      });

      if (isEssential) {
        return `
            ${this.renderSectionHeader({
              ...SECTION_META.find((item) => item.id === "advanced"),
              subtitleKey: "experience_mode_switch_to_advanced_header_subtitle"
            })}
            <div class="settings-group-card"><div class="settings-stack">
              ${this.renderActionRow({
                focusKey: "advanced:switchExperience",
                title: t("experience_mode_switch_to_advanced", {}, "Switch to Advanced"),
                subtitle: t(
                  "experience_mode_switch_to_advanced_subtitle",
                  {},
                  "Show full layout, plug-in, integration, catalog, collection, and tuning settings."
                ),
                value: t("experience_mode_essential", {}, "Essential")
              })}
            </div></div>`;
      }

      return `
          ${this.renderSectionHeader(SECTION_META.find((item) => item.id === "advanced"))}
          <div class="settings-group-heading"><div class="settings-group-title">${escapeHtml(t("experience_mode_group_title", {}, "Experience mode"))}</div></div>
          <div class="settings-group-card"><div class="settings-stack">
            ${this.renderActionRow({
              focusKey: "advanced:switchExperience",
              title: t("experience_mode_switch_to_essential", {}, "Switch to Essential"),
              subtitle: t(
                "experience_mode_switch_to_essential_subtitle",
                {},
                "Hide advanced setup surfaces without changing your saved values."
              ),
              value: t("experience_mode_advanced", {}, "Advanced")
            })}
          </div></div>
          <div class="settings-group-heading">
            <div class="settings-group-title">${escapeHtml(t("advanced_section_performance", {}, "Performance & navigation"))}</div>
          </div>
          <div class="settings-group-card">
            <div class="settings-stack">
              ${this.renderToggleRow({
                focusKey: "advanced:fastHorizontalNavigation",
                title: t("advanced_fast_horizontal_navigation", {}, "Fast Horizontal Navigation"),
                subtitle: t(
                  "advanced_fast_horizontal_navigation_subtitle",
                  {},
                  "Increase D-pad repeat speed in rows while keeping repeat throttling enabled."
                ),
                checked: Boolean(model.fastHorizontalNavigation)
              })}
              ${motionRow}
            </div>
          </div>
          <div class="settings-group-heading">
            <div class="settings-group-title">${escapeHtml(t("advanced_section_startup", {}, "Startup & exit"))}</div>
          </div>
          <div class="settings-group-card">
            <div class="settings-stack">
              ${this.renderToggleRow({
                focusKey: "advanced:startupSplash",
                title: t("appearance_startup_splash", {}, "Startup Splash"),
                subtitle: t("appearance_startup_splash_subtitle", {}, "Show logo and loading indicator after selecting a profile"),
                checked: ProfileManager.isStartupSplashEnabled()
              })}
              ${this.renderToggleRow({
                focusKey: "advanced:rememberLastProfile",
                title: t("advanced_remember_last_profile", {}, "Remember Last Profile"),
                subtitle: t("advanced_remember_last_profile_subtitle", {}, "Remember last selected profile at startup"),
                checked: ProfileManager.isRememberLastProfileEnabled()
              })}
              ${this.renderToggleRow({
                focusKey: "advanced:confirmExit",
                title: t("advanced_confirm_exit"),
                subtitle: t("advanced_confirm_exit_subtitle"),
                checked: ProfileManager.isConfirmExitEnabled()
              })}
            </div>
          </div>
          <div class="settings-group-heading">
            <div class="settings-group-title">${escapeHtml(t("advanced_section_diagnostics", {}, "Diagnostics"))}</div>
          </div>
          <div class="settings-group-card">
            <div class="settings-stack">
              ${this.renderToggleRow({
                focusKey: "advanced:playerStatsHud",
                title: t("advanced_player_stats_hud", {}, "Playback stats overlay"),
                subtitle: t(
                  "advanced_player_stats_hud_subtitle",
                  {},
                  "Show a button in stream info to toggle live cpu, memory, buffer, bitrate and thermal readings during playback"
                ),
                checked: DeviceLocalPlayerPreferences.isPlayerStatsHudButtonEnabled()
              })}
            </div>
          </div>
          ${this.renderNetworkTestsSection()}
          <div class="settings-group-heading">
            <div class="settings-group-title">${escapeHtml(t("advanced_section_cache", {}, "Cache"))}</div>
          </div>
          <div class="settings-group-card">
            <div class="settings-stack">
              ${this.renderActionRow({
                focusKey: "advanced:clearContinueWatchingCache",
                title: t("advanced_clear_cw_cache", {}, "Clear Continue Watching Cache"),
                subtitle: this.advancedCacheCleared
                  ? t("advanced_clear_cw_cache_done", {}, "Cache cleared")
                  : t(
                      "advanced_clear_cw_cache_subtitle",
                      {},
                      "Remove cached thumbnails, titles, and enrichment data for Continue Watching"
                    ),
                icon: null,
                disabled: Boolean(this.advancedCacheCleared)
              })}
            </div>
          </div>
        `;
    },
    renderNetworkTestsSection() {
      const networkRunning = this.isNetworkSpeedTestRunning();
      const streamRunning = this.isStreamSpeedTestRunning();
      const streamHost = this.streamSpeedTestServerHost();
      const hasStream = Boolean(streamHost);
      const networkPhaseLabel =
        this.networkSpeedTestState === "latency"
          ? t("network_testing_latency", {}, "Measuring latency")
          : t("network_testing_download", {}, "Measuring download speed");
      const streamPhaseLabel = (() => {
        switch (this.streamSpeedTestState) {
          case "BASELINE":
            return t("stream_test_btn_measuring_baseline", {}, "Measuring Baseline...");
          case "PARALLEL_1":
            return t("stream_test_btn_measuring_parallel1", {}, "Measuring Parallel (1 connection)...");
          case "PARALLEL_4":
            return t("stream_test_btn_measuring_parallel4", {}, "Measuring Parallel (4 connections)...");
          case "PARALLEL_8":
            return t("stream_test_btn_measuring_parallel8", {}, "Measuring Parallel (8 connections)...");
          case "PARALLEL_16":
            return t("stream_test_btn_measuring_parallel16", {}, "Measuring Parallel (16 connections)...");
          default:
            return t("stream_test_btn_running", {}, "Running...");
        }
      })();
      const networkValue = networkRunning ? networkPhaseLabel : "";
      const streamValue = streamRunning ? streamPhaseLabel : "";
      const hasNetworkResults = this.networkSpeedTestState === "done" || this.networkSpeedTestState === "error";
      const networkError =
        this.networkSpeedTestState === "error"
          ? t("network_error_prefix", [this.networkSpeedTestError || ""], `Error: ${this.networkSpeedTestError || ""}`)
          : "";
      const streamError =
        this.streamSpeedTestState === "error"
          ? this.streamSpeedTestError === "no-stream"
            ? t("stream_test_no_stream", {}, "No playback recorded. Play a video to run diagnostic tests on its host.")
            : t(
                "stream_test_error_connection",
                {},
                "Connection failed. The last played stream link may have expired or is unreachable. Please play the video again and retry."
              )
          : "";
      return `
          <div class="settings-group-heading">
            <div class="settings-group-title">${escapeHtml(t("advanced_section_network_tests", {}, "Network tests"))}</div>
          </div>
          <div class="settings-group-card">
            <div class="settings-stack">
              ${this.renderActionRow({
                focusKey: "advanced:networkSpeedTest",
                title: networkRunning
                  ? t("network_speed_test_running", {}, "Running Speed Test")
                  : t("network_speed_test_run", {}, "Run Speed Test"),
                subtitle: t("network_speed_test_subtitle", {}, "Measure download speed and latency"),
                value: networkValue,
                disabled: networkRunning
              })}
              ${
                hasNetworkResults
                  ? this.renderInformationRow({
                      title: t("network_latency_label", {}, "Latency"),
                      value: Number.isFinite(Number(this.networkLatencyMs)) ? `${Math.round(Number(this.networkLatencyMs))} ms` : ""
                    })
                  : ""
              }
              ${
                this.networkSpeedTestState === "done"
                  ? this.renderInformationRow({
                      title: t("network_download_label", {}, "Download"),
                      subtitle: t("network_powered_by_fast", {}, "Powered by fast.com"),
                      value: Number.isFinite(Number(this.networkDownloadMbps)) ? `${Number(this.networkDownloadMbps).toFixed(1)} Mbps` : ""
                    })
                  : ""
              }
              ${networkError ? this.renderInformationRow({ title: networkError }) : ""}
              ${this.renderActionRow({
                focusKey: "advanced:streamSpeedTest",
                title: streamRunning
                  ? t("stream_test_btn_running", {}, "Running...")
                  : t("stream_test_card_title", {}, "Run Last Played Stream Speed Test"),
                subtitle: hasStream
                  ? t("stream_test_server_label", [streamHost], `Server: ${streamHost}`)
                  : t("stream_test_no_stream", {}, "No playback recorded. Play a video to run diagnostic tests on its host."),
                value: streamValue,
                disabled: !hasStream || streamRunning
              })}
              ${
                this.streamSpeedTestState === "done"
                  ? [
                      this.renderInformationRow({
                        title: t("stream_test_label_baseline", {}, "Standard Single Connection (Baseline)"),
                        value: this.formatNetworkMbps(this.streamSpeedTestBaselineMbps)
                      }),
                      ...[1, 4, 8, 16].map((connections) =>
                        this.renderInformationRow({
                          title: t(
                            `stream_test_label_parallel${connections}`,
                            {},
                            `Parallel Connect (${connections} ${connections === 1 ? "connection" : "connections"})`
                          ),
                          value: this.formatNetworkMbps(this.streamSpeedTestParallel?.[connections])
                        })
                      )
                    ].join("")
                  : ""
              }
              ${streamError ? this.renderInformationRow({ title: streamError }) : ""}
            </div>
          </div>
        `;
    },
    openCustomThemeEditorDialog(model = {}) {
      const theme = model.theme || ThemeStore.get();
      const access = model.memberAccess || MemberAccessRepository.getCurrentAccess();
      const allowGradient = Boolean(access?.tier);
      const colors = resolveCustomThemeColors(theme.customThemeColors, allowGradient);
      this.customThemeDraft = {
        colors,
        allowGradient,
        gradientEnabled: allowGradient && !areCustomThemeColorsSolid(colors),
        access
      };
      this.showCustomThemeEditorDialog();
    },
    showCustomThemeEditorDialog(focusId = null) {
      const draft = this.customThemeDraft;
      if (!draft) return;

      const visibleColors = draft.gradientEnabled ? draft.colors : [draft.colors[1], draft.colors[1], draft.colors[1]];
      const previewPalette = ThemeColors.getPalette("CUSTOM", visibleColors);
      const gradient = areCustomThemeColorsSolid(visibleColors)
        ? visibleColors[1]
        : `linear-gradient(90deg, ${visibleColors[0]} 0%, ${visibleColors[1]} 50%, ${visibleColors[2]} 100%)`;
      const title = draft.gradientEnabled
        ? t("custom_theme_title", {}, "Your custom gradient")
        : t("custom_theme_solid_title", {}, "Your custom color");
      const subtitle = draft.gradientEnabled
        ? t("custom_theme_subtitle", {}, "Choose three colors for your theme. Select a color to edit it.")
        : t("custom_theme_solid_subtitle", {}, "Choose a color for your theme.");
      const options = [];

      if (draft.allowGradient) {
        options.push({
          id: "mode",
          label: `${t("custom_theme_mode", {}, "Mode")}: ${t(
            draft.gradientEnabled ? "custom_theme_mode_gradient" : "custom_theme_mode_solid",
            {},
            draft.gradientEnabled ? "Gradient" : "Single color"
          )}`
        });
      }

      const colorIndexes = draft.gradientEnabled ? [0, 1, 2] : [1];
      colorIndexes.forEach((index) => {
        const colorName = t(`custom_theme_color_${index + 1}`, {}, `Color ${index + 1}`);
        options.push({ id: `color:${index}`, label: `${colorName}: ${draft.colors[index]}` });
      });
      options.push(
        { id: "save", label: t("custom_theme_save", {}, "Save theme") },
        { id: "cancel", label: t("common.cancel", {}, "Cancel") }
      );

      const previewLabel = escapeHtml(t("custom_theme_preview", {}, "PREVIEW"));
      const px = (value) => `${Number(scaleUiPx(value).toFixed(2))}px`;
      const messageHtml = `<div style="display:flex;flex-direction:column;gap:${px(10)};padding:${px(4)} 0 ${px(8)};">
        <span style="font-size:${px(16)};letter-spacing:0.08em;opacity:0.75;">${previewLabel}</span>
        <span style="display:block;height:${px(20)};border-radius:999px;background:${gradient};"></span>
        <span style="display:inline-block;align-self:flex-start;padding:${px(8)} ${px(12)};border:${px(2)} solid ${
          previewPalette["--focus-color"]
        };border-radius:${px(10)};background:${visibleColors[1]};color:${
          previewPalette["--on-secondary"]
        };">${escapeHtml(t("custom_theme_preview_ring", {}, "Focused Item"))}</span>
      </div>`;

      this.openOptionDialog({
        title,
        messageHtml: `${messageHtml}<div class="settings-text-dialog-message">${escapeHtml(subtitle)}</div>`,
        options,
        selectedId: focusId || (draft.allowGradient ? "mode" : "color:1"),
        returnFocusKey: "appearance:theme:CUSTOM",
        dialogClassName: "settings-theme-custom-dialog",
        onSelect: (option) => {
          if (option.id === "mode") {
            draft.gradientEnabled = !draft.gradientEnabled;
            this.showCustomThemeEditorDialog("mode");
            return false;
          }
          if (String(option.id).startsWith("color:")) {
            const index = Number(String(option.id).slice("color:".length));
            this.openTextDialog({
              title: t("custom_theme_hex_title", {}, "Hex color"),
              value: draft.colors[index].slice(1),
              placeholder: "RRGGBB",
              returnFocusKey: "appearance:theme:CUSTOM",
              saveLabel: t("custom_theme_use_color", {}, "Use color"),
              onSubmit: (value) => {
                const color = parseCustomThemeColor(value);
                if (!color) {
                  if (this.textDialog) {
                    this.textDialog.statusMessage = t("custom_theme_hex_hint", {}, "Enter a six-character hex color (0–9, A–F).");
                    this.textDialog.statusKind = "error";
                  }
                  return false;
                }
                draft.colors[index] = color;
                this.showCustomThemeEditorDialog(`color:${index}`);
                return false;
              }
            });
            if (this.textDialog) this.textDialog.restoreCustomThemeEditor = true;
            return false;
          }
          if (option.id === "save") {
            const currentAccess = MemberAccessRepository.getCurrentAccess();
            const colors = resolveCustomThemeColors(
              draft.gradientEnabled ? draft.colors : [draft.colors[1], draft.colors[1], draft.colors[1]],
              Boolean(currentAccess?.tier)
            );
            ThemeStore.set({
              themeName: "CUSTOM",
              accentColor: colors[1],
              customThemeColors: encodeCustomThemeColors(colors)
            });
            ThemeManager.apply({ enforceAccess: true, access: currentAccess });
          }
          return true;
        },
        onClose: () => {
          this.customThemeDraft = null;
        }
      });
    },
    renderAppearanceSection(model) {
      const availableIds = new Set(availableThemeIds(model?.memberAccess));
      const themeOptions = THEME_OPTIONS.filter((theme) => availableIds.has(theme.id));
      themeOptions.forEach((theme) => {
        this.actionMap.set(`appearance:theme:${theme.id}`, () => {
          if (theme.id === "CUSTOM") {
            this.openCustomThemeEditorDialog(model);
            return;
          }
          ThemeStore.set({ themeName: theme.id, accentColor: theme.color });
          ThemeManager.apply({ enforceAccess: true, access: model?.memberAccess });
        });
      });

      const customColors = resolveCustomThemeColors(model.theme.customThemeColors, Boolean(model?.memberAccess?.tier));
      const renderedThemeOptions = themeOptions.map((theme) => {
        if (theme.id !== "CUSTOM") return theme;
        const customPalette = ThemeColors.getPalette("CUSTOM", customColors);
        return {
          ...theme,
          customThemeColors: customColors,
          color: customPalette["--secondary-color"],
          onColor: customPalette["--on-secondary"]
        };
      });

      this.actionMap.set("appearance:font", () => {
        this.openOptionDialog({
          title: t("appearance_font_dialog_title", {}, "Choose Font"),
          options: FONT_OPTIONS,
          selectedId: model.theme.fontFamily,
          returnFocusKey: "appearance:font",
          dialogClassName: "settings-appearance-dialog",
          onSelect: (option) => {
            ThemeStore.set({ fontFamily: option.id });
            ThemeManager.apply({ enforceAccess: true, access: model?.memberAccess });
          }
        });
      });

      this.actionMap.set("appearance:language", () => {
        this.openOptionDialog({
          title: t("appearance_language_dialog_title", {}, "Choose Language"),
          options: LANGUAGE_OPTIONS,
          selectedId: model.theme.language,
          returnFocusKey: "appearance:language",
          dialogClassName: "settings-appearance-dialog",
          onSelect: async (option) => {
            ThemeStore.set({ language: option.id });
            await I18n.init();
            ThemeManager.apply({ enforceAccess: true, access: model?.memberAccess });
            I18n.apply();
          }
        });
      });
      this.actionMap.set("appearance:amoled", () => {
        const nextAmoled = !ThemeStore.get().amoledMode;
        ThemeStore.set({
          amoledMode: nextAmoled,
          amoledSurfacesMode: nextAmoled ? Boolean(ThemeStore.get().amoledSurfacesMode) : false
        });
        ThemeManager.apply({ enforceAccess: true, access: model?.memberAccess });
      });
      this.actionMap.set("appearance:amoledSurfaces", () => {
        ThemeStore.set({ amoledSurfacesMode: !ThemeStore.get().amoledSurfacesMode });
        ThemeManager.apply({ enforceAccess: true, access: model?.memberAccess });
      });
      this.actionMap.set("appearance:appIcon", () => {
        this.openOptionDialog({
          title: t("appearance_app_icon_picker_title", {}, "Choose App Icon & Banner"),
          message: t("appearance_app_icon_picker_subtitle", {}, "Each style includes a matching square icon and TV banner"),
          options: APP_ICON_OPTIONS.map((option) => ({
            ...option,
            label: option.labelFallback,
            labelKey: option.labelKey
          })),
          selectedId: getAppIconOption(),
          returnFocusKey: "appearance:appIcon",
          dialogClassName: "settings-app-icon-dialog",
          optionRenderer: "app-icon",
          optionColumns: 3,
          onSelect: (option) => {
            setAppIconOption(option.id);
          }
        });
      });
      const selectedAppIcon = APP_ICON_OPTIONS.find((option) => option.id === getAppIconOption()) || APP_ICON_OPTIONS[0];

      return `
          ${this.renderSectionHeader(SECTION_META.find((item) => item.id === "appearance"))}
          <div class="settings-group-card settings-appearance-group-card settings-theme-grid-card">
            <div class="settings-group-heading">
              <div class="settings-group-title">${escapeHtml(t("appearance_color_theme", {}, "Color Theme"))}</div>
              <div class="settings-group-subtitle">${escapeHtml(t("appearance_color_theme_subtitle", {}, "Pick the accent color used across the app"))}</div>
            </div>
            <div class="settings-horizontal-scroll-frame">
              <div class="settings-theme-row">
                ${renderedThemeOptions
                  .map((theme) =>
                    this.renderThemeCard(theme, String(model.theme.themeName).toUpperCase() === theme.id, `appearance:theme:${theme.id}`)
                  )
                  .join("")}
              </div>
              ${settingsScrollIndicatorMarkup("horizontal")}
            </div>
            ${this.renderToggleRow({
              focusKey: "appearance:amoled",
              title: t("appearance_amoled_mode", {}, "AMOLED Mode"),
              subtitle: t("appearance_amoled_mode_subtitle", {}, "Use pure black for app backgrounds"),
              checked: Boolean(model.theme.amoledMode)
            })}
            ${
              model.theme.amoledMode
                ? this.renderToggleRow({
                    focusKey: "appearance:amoledSurfaces",
                    title: t("appearance_amoled_surfaces_mode", {}, "Pure Black Surfaces"),
                    subtitle: t("appearance_amoled_surfaces_mode_subtitle", {}, "Also make cards, panels, and containers pure black"),
                    checked: Boolean(model.theme.amoledSurfacesMode)
                  })
                : ""
            }
          </div>
          <div class="settings-group-card settings-appearance-group-card">
            <div class="settings-group-heading">
              <div class="settings-group-title">${escapeHtml(t("appearance_settings_style"))}</div>
              <div class="settings-group-subtitle">${escapeHtml(t("appearance_settings_style_subtitle"))}</div>
            </div>
            <div class="settings-choice-card-row" role="radiogroup">
              ${["CLASSIC", "ZEN", "HORIZON"]
                .map((style) => {
                  const focusKey = `appearance:settingsUiStyle:${style}`;
                  this.actionMap.set(focusKey, () => ThemeStore.set({ settingsUiStyle: style }));
                  const selected = String(model.theme.settingsUiStyle || "CLASSIC") === style;
                  const id = style.toLowerCase();
                  return `
                <button class="settings-choice-card settings-content-focusable focusable${selected ? " is-selected" : ""}"
                        role="radio" aria-checked="${selected ? "true" : "false"}" data-zone="content"
                        ${this.registerAction(focusKey, this.actionMap.get(focusKey))}>
                  <span class="settings-choice-card-title">${escapeHtml(t(`settings_style_${id}`))}</span>
                  <span class="settings-choice-card-description">${escapeHtml(t(`settings_style_${id}_desc`))}</span>
                </button>`;
                })
                .join("")}
            </div>
          </div>
          <div class="settings-group-card settings-appearance-group-card">
            <div class="settings-group-heading">
              <div class="settings-group-title">${escapeHtml(t("appearance_launcher_artwork"))}</div>
              <div class="settings-group-subtitle">${escapeHtml(t("appearance_launcher_artwork_subtitle"))}</div>
            </div>
            <div class="settings-stack">
              ${this.renderActionRow({
                focusKey: "appearance:appIcon",
                title: t("appearance_app_icon_and_banner"),
                subtitle: t("appearance_app_icon_and_banner_subtitle"),
                leadingIconSrc: selectedAppIcon.icon,
                value: t(selectedAppIcon.labelKey, {}, selectedAppIcon.labelFallback)
              })}
            </div>
          </div>
          <div class="settings-group-card settings-appearance-group-card">
            <div class="settings-group-heading">
              <div class="settings-group-title">${escapeHtml(t("ambient_mode_title"))}</div>
              <div class="settings-group-subtitle">${escapeHtml(t("ambient_mode_subtitle"))}</div>
            </div>
            ${renderAmbientSection.call(this)}
          </div>
          <div class="settings-group-card settings-appearance-group-card">
            <div class="settings-group-heading">
              <div class="settings-group-title">${escapeHtml(t("appearance_font_and_language"))}</div>
              <div class="settings-group-subtitle">${escapeHtml(t("appearance_font_and_language_subtitle"))}</div>
            </div>
            <div class="settings-stack">
              ${this.renderActionRow({
                focusKey: "appearance:font",
                title: t("appearance_font"),
                subtitle: t("appearance_font_subtitle"),
                value: labelForFont(model.theme.fontFamily)
              })}
              ${this.renderActionRow({
                focusKey: "appearance:language",
                title: t("appearance_language"),
                subtitle: t("appearance_language_subtitle"),
                value: labelForLanguage(model.theme.language)
              })}
            </div>
          </div>
        `;
    }
  };
}
