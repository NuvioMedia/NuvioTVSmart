import { registerMdbListAccountActions } from "./settingsMdbListAccount.js";
import { focusWithoutScroll } from "../../navigation/focusWithoutScroll.js";
import { MdbListAccount } from "../../../data/repository/mdbListAccount.js";
import { MdbListLibrary } from "../../../data/repository/mdbListLibrary.js";
/* eslint-disable no-unused-vars */
import { ScreenUtils } from "../../navigation/screen.js";
import { Router } from "../../navigation/routerState.js";
import { Platform } from "../../../platform/index.js";
import { TraktAuthService } from "../../../data/repository/traktAuthService.js";
import { watchProgressRepository } from "../../../data/repository/watchProgressRepository.js";
import { requestTraktRefreshAfterWatchAction } from "../../../data/repository/traktActivityRefreshState.js";
import { SimklAuthService } from "../../../data/repository/simklAuthService.js";
import { SimklSyncService } from "../../../data/repository/simklSyncService.js";
import { TrackingRatings } from "../../../core/tracking/trackingRatings.js";
import {
  SimklAnimeIdPreference,
  SimklRewatchMode,
  MoreLikeThisSourcePreference,
  TraktLibrarySourceMode,
  TraktSettingsStore,
  WatchProgressSource,
  normalizeTraktContinueWatchingDaysCap,
  SIMKL_WATCHED_THRESHOLD_MIN_PERCENT,
  SIMKL_WATCHED_THRESHOLD_MAX_PERCENT
} from "../../../data/local/traktSettingsStore.js";
import { isSimklRewatchPlanEligible } from "../../../data/repository/simklRewatchMode.js";
import { I18n } from "../../../i18n/index.js";
import { ensureQrCodeLibrary } from "../../../core/qr/qrCodeGenerator.js";
import { createTraktQrDataUrl } from "./settingsScreenHelpers-05-mask-value.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function t(key, params = {}, fallback = key) {
  return I18n.t(key, params, { fallback });
}

function focusNode(node) {
  focusWithoutScroll(node);
}

function captureTraktScrollState(container) {
  const scrollArea = container?.querySelector?.(".settings-trakt-scroll-area");
  return {
    traktScrollTop: Number(scrollArea?.scrollTop || 0)
  };
}

function restoreTraktScrollState(container, scrollState) {
  const scrollArea = container?.querySelector?.(".settings-trakt-scroll-area");
  if (scrollArea && scrollState) {
    scrollArea.scrollTop = Number(scrollState.traktScrollTop || 0);
  }
}

function formatCountdown(valueMs) {
  const totalSeconds = Math.max(0, Math.floor(Number(valueMs || 0) / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor(totalSeconds / 3600) % 24;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function renderCountdownCopy(key, remainingMs, fallbackPrefix, attributeName) {
  const duration = formatCountdown(remainingMs);
  const text = t(key, [duration], `${fallbackPrefix} ${duration}`);
  const escapedDuration = escapeHtml(duration);
  return escapeHtml(text).replace(
    escapedDuration,
    `<span ${attributeName}>${escapedDuration}</span>`
  );
}

import { ProfileManager } from "../../../core/profile/profileManager.js";
function isTrackingActive(screen) {
  return (
    Router.getCurrent() === "trakt" ||
    (Router.getCurrent() === "settings" && screen.activeSection === "trakt" && screen.isMounted)
  );
}
export function createTrackingSettingsMethods() {
  return {
    stopTrackingWork() {
      this.trackingWorkGeneration = (this.trackingWorkGeneration || 0) + 1;
      this.traktPollInFlight = null;
      this.simklPollInFlight = null;
      this.stopTraktPolling?.();
      this.stopTraktClock?.();
      if (this.simklPollTimer) clearTimeout(this.simklPollTimer);
      this.simklPollTimer = null;
    },
    startTraktClock() {
      if (this.traktClockTimer) {
        return;
      }
      this.updateTraktCountdowns();
      this.traktClockTimer = setInterval(() => {
        if (!isTrackingActive(this)) {
          this.stopTraktClock();
          return;
        }
        this.updateTraktCountdowns();
      }, 1000);
    },

    stopTraktClock() {
      if (!this.traktClockTimer) {
        return;
      }
      clearInterval(this.traktClockTimer);
      this.traktClockTimer = null;
    },

    updateTraktCountdowns() {
      if (!this.container) {
        return;
      }
      const auth = TraktAuthService.getCurrentAuthState();
      const deviceCountdown = this.container.querySelector("[data-trakt-device-countdown]");
      if (deviceCountdown && auth.expiresAt) {
        deviceCountdown.textContent = formatCountdown(Number(auth.expiresAt) - Date.now());
      }

      const tokenCountdown = this.container.querySelector("[data-trakt-token-countdown]");
      if (tokenCountdown && auth.createdAt && auth.expiresIn) {
        const expiresAtMs = (Number(auth.createdAt) + Number(auth.expiresIn)) * 1000;
        tokenCountdown.textContent = formatCountdown(expiresAtMs - Date.now());
      }
      const simklAuth = SimklAuthService.getCurrentAuthState();
      const simklCountdown = this.container.querySelector("[data-simkl-device-countdown]");
      if (simklCountdown && simklAuth.expiresAt) {
        simklCountdown.textContent = formatCountdown(Number(simklAuth.expiresAt) - Date.now());
      }
    },

    openTrackingChoice({
      title,
      message = "",
      optionRenderer,
      options,
      selectedId,
      returnFocusKey,
      onSelect
    }) {
      const profileId = ProfileManager.getActiveProfileId();
      const generation = this.trackingWorkGeneration || 0;
      this.openOptionDialog({
        title,
        message,
        ...(optionRenderer ? { optionRenderer } : {}),
        options: options.map((option) => ({ ...option, label: option.label || option.id })),
        selectedId,
        returnFocusKey,
        onSelect: (option) => {
          if (
            isTrackingActive(this) &&
            ProfileManager.getActiveProfileId() === profileId &&
            (this.trackingWorkGeneration || 0) === generation
          )
            return onSelect(option);
          return false;
        }
      });
    },

    async startTraktDeviceAuth() {
      const profileId = ProfileManager.getActiveProfileId();
      const generation = this.trackingWorkGeneration || 0;
      const current = () =>
        isTrackingActive(this) &&
        ProfileManager.getActiveProfileId() === profileId &&
        (this.trackingWorkGeneration || 0) === generation;
      this.traktLoading = true;
      this.traktErrorMessage = null;
      this.traktStatusMessage = null;
      this.contentFocusKey = "tracking:traktConnect";
      await this.render({ refreshModel: false });
      if (!current()) return;
      try {
        await TraktAuthService.startDeviceAuth();
        if (!current()) return;
        this.contentFocusKey = "tracking:traktCancel";
        this.traktStatusMessage = t(
          "trakt_status_enter_activation_code",
          {},
          "Enter the code on trakt.tv/activate"
        );
        this.startTraktPolling();
      } catch (error) {
        if (current()) {
          this.contentFocusKey = "tracking:traktConnect";
          this.traktErrorMessage = String(
            error?.message || t("qr_login_start_failed", {}, "Failed to start login")
          );
        }
      } finally {
        if (current()) {
          this.traktLoading = false;
          await this.render({ refreshModel: false });
        }
      }
    },

    async loadTraktStats(forceRefresh = false) {
      const profileId = ProfileManager.getActiveProfileId();
      const generation = this.trackingWorkGeneration || 0;
      const current = () =>
        isTrackingActive(this) &&
        ProfileManager.getActiveProfileId() === profileId &&
        (this.trackingWorkGeneration || 0) === generation;
      if (!TraktAuthService.isAuthenticated()) {
        this.traktStats = null;
        this.traktStatsLoading = false;
        return;
      }
      this.traktStatsLoading = true;
      try {
        const stats = await TraktAuthService.fetchStats(forceRefresh);
        if (current()) this.traktStats = stats;
      } catch (_) {
        if (current()) this.traktStats = null;
      } finally {
        if (current()) this.traktStatsLoading = false;
      }
    },

    renderTrackingSection() {
      const profileId = ProfileManager.getActiveProfileId();
      if (this.trackingRenderProfile !== profileId) {
        this.stopTrackingWork();
        this.trackingRenderProfile = profileId;
        this.traktStats = null;
        this.traktStatsLoading = false;
        this.traktLoading = false;
        this.traktErrorMessage = null;
        this.simklErrorMessage = null;
        this.traktStatusMessage = null;
        this.simklStatusMessage = null;
        this.expandedProvider = null;
      }
      const generation = this.trackingWorkGeneration || 0;
      const current = () =>
        isTrackingActive(this) &&
        ProfileManager.getActiveProfileId() === profileId &&
        (this.trackingWorkGeneration || 0) === generation;
      const setAction = (key, callback) =>
        this.actionMap.set(key, (...args) => (current() ? callback(...args) : false));
      this.startTraktClock();
      registerMdbListAccountActions.call(this);
      if (TraktAuthService.getCurrentAuthState().deviceCode) this.startTraktPolling();
      if (SimklAuthService.getCurrentAuthState().userCode) this.startSimklPolling();
      const trakt = TraktAuthService.getCurrentAuthState();
      const simkl = SimklAuthService.getCurrentAuthState();
      const settings = TraktSettingsStore.get();
      const traktConnected = TraktAuthService.isAuthenticated();
      const simklConnected = SimklAuthService.isAuthenticated();
      const traktWaiting = Boolean(trakt.deviceCode && trakt.expiresAt > Date.now());
      const simklWaiting = Boolean(simkl.userCode && simkl.expiresAt > Date.now());
      const connectedWatchSources = [
        ...(MdbListAccount.connected()
          ? [{ id: WatchProgressSource.MDBLIST, label: "MDBList" }]
          : []),
        { id: WatchProgressSource.NUVIO_SYNC, label: "Nuvio Sync" },
        ...(traktConnected ? [{ id: WatchProgressSource.TRAKT, label: "Trakt" }] : []),
        ...(simklConnected ? [{ id: WatchProgressSource.SIMKL, label: "Simkl" }] : [])
      ];
      const connectedLibrarySources = [
        ...(MdbListAccount.connected()
          ? [{ id: TraktLibrarySourceMode.MDBLIST, label: "MDBList" }]
          : []),
        { id: TraktLibrarySourceMode.LOCAL, label: "Nuvio" },
        ...(traktConnected ? [{ id: TraktLibrarySourceMode.TRAKT, label: "Trakt" }] : []),
        ...(simklConnected ? [{ id: TraktLibrarySourceMode.SIMKL, label: "Simkl" }] : [])
      ];

      const startSimklPinAuth = async () => {
        this.simklErrorMessage = null;
        this.expandedProvider = "simkl";
        try {
          await SimklAuthService.startPinAuth();
          if (!current()) return;
          this.contentFocusKey = "tracking:simklCancel";
          this.simklStatusMessage = t(
            "simkl_status_enter_code",
            {},
            "Enter the code on Simkl to finish connecting."
          );
          this.startSimklPolling();
        } catch (error) {
          if (!current()) return;
          this.contentFocusKey = "tracking:simklConnect";
          this.simklErrorMessage = String(
            error?.message ||
              error ||
              t("simkl_error_network", {}, "Unable to reach Simkl. Try again.")
          );
        }
      };
      setAction("tracking:trakt", async () => {
        if (this.expandedProvider === "trakt") {
          this.expandedProvider = null;
          return;
        }
        this.expandedProvider = "trakt";
        if (traktConnected) {
          this.contentFocusKey = "tracking:traktSync";
          return;
        }
        if (traktWaiting) {
          this.contentFocusKey = "tracking:traktCancel";
          return;
        }
        await this.startTraktDeviceAuth();
      });
      setAction("tracking:simkl", async () => {
        if (this.expandedProvider === "simkl") {
          this.expandedProvider = null;
          return;
        }
        this.expandedProvider = "simkl";
        if (simklConnected) {
          this.contentFocusKey = "tracking:simklSync";
          return;
        }
        if (simklWaiting) {
          this.contentFocusKey = "tracking:simklCancel";
          return;
        }
        await startSimklPinAuth();
      });
      setAction("tracking:traktConnect", async () => {
        this.expandedProvider = "trakt";
        await this.startTraktDeviceAuth();
      });
      setAction("tracking:simklConnect", async () => {
        await startSimklPinAuth();
      });
      setAction("tracking:traktCancel", async () => {
        this.stopTraktPolling();
        await TraktAuthService.disconnect();
        if (!current()) return;
        this.traktStatusMessage = null;
        this.traktErrorMessage = null;
        this.expandedProvider = null;
        this.contentFocusKey = "tracking:trakt";
      });
      setAction("tracking:simklCancel", () => {
        SimklAuthService.cancelPinAuth();
        if (this.simklPollTimer) {
          clearTimeout(this.simklPollTimer);
          this.simklPollTimer = null;
        }
        this.simklStatusMessage = null;
        this.simklErrorMessage = null;
        this.expandedProvider = null;
        this.contentFocusKey = "tracking:simkl";
      });
      setAction("tracking:traktDisconnect", () => {
        this.openOptionDialog({
          title: t("trakt_disconnect_title", {}, "Disconnect Trakt?"),
          options: [
            { id: "disconnect", label: t("trakt_disconnect", {}, "Disconnect") },
            { id: "cancel", label: t("action_cancel", {}, "Cancel") }
          ],
          selectedId: "cancel",
          returnFocusKey: "tracking:trakt",
          onSelect: async (option) => {
            if (!current() || option.id !== "disconnect") return;
            await TraktAuthService.disconnect();
          }
        });
      });
      setAction("tracking:simklDisconnect", () => {
        this.openOptionDialog({
          title: t("simkl_disconnect_title", {}, "Disconnect Simkl?"),
          options: [
            { id: "disconnect", label: t("simkl_disconnect", {}, "Disconnect") },
            { id: "cancel", label: t("action_cancel", {}, "Cancel") }
          ],
          selectedId: "cancel",
          returnFocusKey: "tracking:simkl",
          onSelect: async (option) => {
            if (!current() || option.id !== "disconnect") return;
            await SimklAuthService.disconnect();
            if (current()) SimklSyncService.clearCurrentProfile();
          }
        });
      });
      // Android: Sync now in the Trakt account dialog, as Simkl and MDBList have.
      setAction("tracking:traktSync", async () => {
        this.traktSyncMessage = t("mdblist_status_syncing", {}, "Syncing…");
        requestTraktRefreshAfterWatchAction({ movies: true, shows: true });
        try {
          await watchProgressRepository.getRecent(1, { enrichMetadata: false });
          await this.loadTraktStats(true);
          if (!current()) return;
          this.traktSyncMessage = null;
        } catch (_) {
          if (current()) this.traktSyncMessage = null;
        }
      });
      setAction("tracking:simklSync", async () => {
        this.simklStatusMessage = t("simkl_status_syncing", {}, "Syncing Simkl…");
        this.simklErrorMessage = null;
        try {
          await SimklSyncService.refresh({ force: true });
          if (!current()) return;
          this.simklStatusMessage = t("simkl_status_synced", {}, "Simkl sync completed.");
        } catch (error) {
          this.simklStatusMessage = null;
          this.simklErrorMessage = String(
            error?.message ||
              error ||
              t("simkl_error_network", {}, "Unable to reach Simkl. Try again.")
          );
        }
      });
      setAction("tracking:simklInfo", () => {
        this.showSimklInfo = !this.showSimklInfo;
      });
      setAction("tracking:simklVisit", () => window.open?.("https://simkl.com", "_blank"));
      setAction("tracking:simklDocs", () =>
        window.open?.("https://api.simkl.org/guides/sync", "_blank")
      );
      setAction("tracking:librarySource", () =>
        this.openTrackingChoice({
          title: t("trakt_library_source_title", {}, "Library source"),
          options: connectedLibrarySources,
          selectedId: settings.librarySourceMode,
          returnFocusKey: "tracking:librarySource",
          onSelect: (option) => TraktSettingsStore.setLibrarySourceMode(option.id)
        })
      );
      setAction("tracking:progressSource", () =>
        this.openTrackingChoice({
          title: t("trakt_watch_progress_title", {}, "Watch progress source"),
          options: connectedWatchSources,
          selectedId: settings.watchProgressSource,
          returnFocusKey: "tracking:progressSource",
          onSelect: (option) => TraktSettingsStore.setWatchProgressSource(option.id)
        })
      );
      setAction("tracking:cwWindow", () => {
        const values = [14, 30, 60, 90, 180, 365, 0];
        this.openTrackingChoice({
          title: t("trakt_continue_watching_window", {}, "Continue Watching window"),
          options: values.map((days) => ({
            id: String(days),
            label:
              days === 0
                ? t("trakt_all_history", {}, "All history")
                : t("trakt_days_format", [days], `${days} days`)
          })),
          selectedId: String(settings.continueWatchingDaysCap),
          returnFocusKey: "tracking:cwWindow",
          onSelect: (option) =>
            TraktSettingsStore.setContinueWatchingDaysCap(
              normalizeTraktContinueWatchingDaysCap(Number(option.id))
            )
        });
      });
      setAction("tracking:comments", () => {
        TraktSettingsStore.setShowMetaComments(!settings.showMetaComments);
      });
      setAction("tracking:moreLikeThis", () =>
        this.openTrackingChoice({
          title: t("trakt_more_like_this_source_title", {}, "More Like This source"),
          options: [
            { id: MoreLikeThisSourcePreference.TRAKT, label: "Trakt" },
            { id: MoreLikeThisSourcePreference.TMDB, label: "TMDB" }
          ],
          selectedId: settings.moreLikeThisSource,
          returnFocusKey: "tracking:moreLikeThis",
          onSelect: (option) => TraktSettingsStore.setMoreLikeThisSource(option.id)
        })
      );
      // Android TrackingSettingsScreen ratings source picker.
      setAction("tracking:ratings", () =>
        this.openTrackingChoice({
          title: t("tracking_ratings_title", {}, "Ratings"),
          message: t(
            "tracking_ratings_dialog_subtitle",
            {},
            "Rate titles from their details page. Your ratings are saved to and shown from the service you pick."
          ),
          optionRenderer: "single-choice",
          options: [
            {
              id: "off",
              label: t("trakt_setting_off", {}, "Off"),
              description: t("tracking_ratings_off_description", {}, "Hide the rate button.")
            },
            ...TrackingRatings.availableSources().map((source) => ({
              id: source,
              label:
                source === "trakt"
                  ? t("trakt_name", {}, "Trakt")
                  : source === "simkl"
                    ? t("simkl_name", {}, "Simkl")
                    : t("mdblist_name", {}, "MDBList"),
              description:
                source === "trakt"
                  ? t("tracking_ratings_trakt_description", {}, "Rate movies, shows and episodes.")
                  : source === "simkl"
                    ? t("tracking_ratings_simkl_description", {}, "Rate movies and shows.")
                    : t(
                        "tracking_ratings_mdblist_description",
                        {},
                        "Rate movies, shows and episodes."
                      )
            }))
          ],
          selectedId: TrackingRatings.source() || "off",
          returnFocusKey: "tracking:ratings",
          onSelect: (option) => TrackingRatings.setSource(option.id === "off" ? null : option.id)
        })
      );
      setAction("tracking:animeId", () =>
        this.openTrackingChoice({
          title: t("tracking_simkl_anime_id_title", {}, "Simkl anime ID"),
          options: [
            { id: SimklAnimeIdPreference.IMDB, label: "IMDb / TMDB" },
            { id: SimklAnimeIdPreference.MAL, label: "MyAnimeList" },
            { id: SimklAnimeIdPreference.KITSU, label: "Kitsu" },
            { id: SimklAnimeIdPreference.TVDB, label: "TVDB" }
          ],
          selectedId: settings.simklAnimeIdPreference,
          returnFocusKey: "tracking:animeId",
          onSelect: (option) => {
            TraktSettingsStore.setSimklAnimeIdPreference(option.id);
            if (current()) SimklSyncService.clearCurrentProfile();
            void SimklSyncService.refresh({ force: true });
          }
        })
      );
      const openWatchedThresholdChoice = (selectedId, returnFocusKey, save) => {
        const options = [];
        for (
          let value = SIMKL_WATCHED_THRESHOLD_MIN_PERCENT;
          value <= SIMKL_WATCHED_THRESHOLD_MAX_PERCENT;
          value += 1
        ) {
          options.push({
            id: value,
            label: t("settings_tracking_completion_value", [String(value)], `${value}%`)
          });
        }
        this.openTrackingChoice({
          title: t("settings_tracking_completion_title", {}, "Watched threshold"),
          message: t(
            "settings_tracking_completion_subtitle",
            {},
            "Playback percentage required to mark a title as watched."
          ),
          options,
          selectedId,
          returnFocusKey,
          onSelect: (option) => {
            save(Number(option.id));
            void this.render({ refreshModel: false });
          }
        });
      };
      setAction("tracking:completionThreshold", () =>
        openWatchedThresholdChoice(
          settings.simklWatchedThresholdPercent,
          "tracking:completionThreshold",
          (percent) => TraktSettingsStore.setSimklWatchedThresholdPercent(percent)
        )
      );
      // Android f343c42b: MDBList has its own watched threshold, same range as Simkl.
      setAction("tracking:mdblistCompletionThreshold", () =>
        openWatchedThresholdChoice(
          settings.mdbListWatchedThresholdPercent,
          "tracking:mdblistCompletionThreshold",
          (percent) => TraktSettingsStore.setMdbListWatchedThresholdPercent(percent)
        )
      );
      setAction("tracking:rewatchMode", () => {
        const options = [
          {
            id: SimklRewatchMode.OFF,
            label: t("settings_tracking_rewatch_off", {}, "Off"),
            description: t(
              "settings_tracking_rewatch_off_subtitle",
              {},
              "Don't log repeat viewings to Simkl or display active rewatch sessions in Continue Watching."
            )
          },
          {
            id: SimklRewatchMode.SEMI_AUTOMATIC,
            label: t("settings_tracking_rewatch_semi", {}, "Semi-automatic"),
            description: t(
              "settings_tracking_rewatch_semi_subtitle",
              {},
              "Ask once before starting a new rewatch session. Once active, remaining episodes in the run log automatically."
            )
          },
          {
            id: SimklRewatchMode.AUTOMATIC,
            label: t("settings_tracking_rewatch_automatic", {}, "Automatic"),
            description: t(
              "settings_tracking_rewatch_automatic_subtitle",
              {},
              "Automatically start a rewatch session and log repeat viewings whenever you replay a completed title."
            )
          }
        ];
        this.openOptionDialog({
          title: t("settings_tracking_rewatch_dialog_title", {}, "Track Rewatches"),
          message: t(
            "settings_tracking_rewatch_dialog_subtitle",
            {},
            "Rewatch sessions require Simkl PRO or VIP and are only created for titles you already finished."
          ),
          optionRenderer: "single-choice",
          options,
          selectedId: settings.simklRewatchMode,
          returnFocusKey: "tracking:rewatchMode",
          onSelect: async (option) => {
            const mode = String(option.id || SimklRewatchMode.OFF);
            if (mode !== SimklRewatchMode.OFF) {
              const plan = await SimklAuthService.ensurePlanLoaded();
              if (!isSimklRewatchPlanEligible(plan)) {
                if (!current()) return;
                this.openOptionDialog({
                  title: t(
                    "settings_tracking_rewatch_pro_title",
                    {},
                    "Rewatch tracking requires Simkl PRO or VIP."
                  ),
                  message: t(
                    "settings_tracking_rewatch_pro_description",
                    {},
                    "Simkl records rewatches only for Pro or VIP accounts. Sessions already on your Simkl account stay there if your plan changes."
                  ),
                  options: [
                    {
                      id: "upgrade",
                      label: t("settings_tracking_rewatch_pro_upgrade", {}, "Upgrade")
                    },
                    {
                      id: "notNow",
                      label: t("settings_tracking_rewatch_pro_not_now", {}, "Not now")
                    }
                  ],
                  selectedId: "notNow",
                  returnFocusKey: "tracking:rewatchMode",
                  onSelect: (choice) => {
                    if (choice.id === "upgrade") {
                      window.open?.("https://simkl.com/vip/", "_blank");
                    }
                  }
                });
                return;
              }
            }
            TraktSettingsStore.setSimklRewatchMode(mode);
            SimklSyncService.refreshRewatchRuns();
            if (
              mode !== SimklRewatchMode.OFF &&
              !SimklSyncService.getSnapshot().rewatchSessionsComplete
            ) {
              void SimklSyncService.refresh({ force: true }).catch(() => false);
            }
            if (current()) void this.render({ refreshModel: false });
          }
        });
      });

      const providerRow = ({ id, title, connected, waiting, username }) =>
        this.renderActionRow({
          focusKey: `tracking:${id}`,
          leadingIconSrc:
            id === "simkl"
              ? "assets/icons/simkl_tv_glyph.svg"
              : "assets/icons/trakt_tv_favicon.svg",
          title,
          subtitle: connected
            ? t(
                id === "simkl" ? "simkl_connected_as" : "trakt_connected_as",
                [username || `${title} user`],
                `Connected as ${username || `${title} user`}`
              )
            : waiting
              ? t("tracking_finish_connection", {}, "Finish approving the connection")
              : t(
                  id === "simkl" ? "simkl_description" : "trakt_description",
                  {},
                  id === "simkl"
                    ? "Connect Simkl to sync lists, watched history, playback progress, and scrobbles."
                    : "Sync your watchlist, watch progress, continue watching, scrobbles, and personal lists with Trakt."
                ),
          value: connected
            ? t("tracking_status_connected", {}, "Connected")
            : waiting
              ? t("tracking_status_waiting", {}, "Waiting")
              : t("tracking_status_disconnected", {}, "Not connected"),
          classes: connected ? "is-tracking-connected" : waiting ? "is-tracking-waiting" : ""
        });
      let mdbListListsSummary = null;
      try {
        mdbListListsSummary = MdbListAccount.connected()
          ? MdbListLibrary.cachedListsSummary()
          : null;
      } catch (_) {
        mdbListListsSummary = null;
      }

      return `
      <section class="settings-slide-panel settings-trakt-panel settings-tracking-panel">
        <div class="settings-trakt-hero settings-tracking-hero">
          <div>
            <div class="settings-trakt-title">${escapeHtml(t("settings_tracking_title", {}, "Tracking"))}</div>
            <p class="settings-trakt-description">${escapeHtml(t("settings_tracking_description", {}, "Connect tracking providers and choose which one powers your Library and Continue Watching."))}</p>
          </div>
        </div>
        <div class="settings-trakt-scroll-area">
          <div class="settings-trakt-card">
            <h3 class="settings-trakt-card-title">${escapeHtml(t("tracking_accounts_title", {}, "Accounts"))}</h3>
            <p class="settings-tracking-card-subtitle">${escapeHtml(t("tracking_accounts_subtitle", {}, "Connect and manage tracking services"))}</p>
            <div class="settings-trakt-options-stack">
              ${providerRow({ id: "trakt", title: "Trakt", connected: traktConnected, waiting: traktWaiting, username: trakt.username })}
              ${providerRow({ id: "simkl", title: "Simkl", connected: simklConnected, waiting: simklWaiting, username: simkl.username })}
              ${this.renderActionRow({ focusKey: "integration:mdblist:account", leadingIconSrc: "assets/icons/mdblist_logo.svg", title: "MDBList", subtitle: MdbListAccount.connected() ? t("mdblist_connected_as", [MdbListAccount.user()?.name || t("mdblist_account_fallback")]) : t("mdblist_tracking_description"), value: MdbListAccount.connected() ? t("tracking_status_connected", {}, "Connected") : t("tracking_status_disconnected", {}, "Not connected"), classes: MdbListAccount.connected() ? "is-tracking-connected" : "", disabled: !MdbListAccount.configured() && !MdbListAccount.connected() })}
            </div>
          </div>
          ${this.mdbListAccountMessage ? `<p class="settings-trakt-message" role="status">${escapeHtml(this.mdbListAccountMessage)}</p>` : ""}
          ${this.expandedProvider === "trakt" ? this.renderTrackingTraktAccount(trakt, traktConnected, traktWaiting) : ""}
          ${this.expandedProvider === "simkl" ? this.renderTrackingSimklAccount(simkl, simklConnected, simklWaiting) : ""}
          <div class="settings-trakt-card">
            <h3 class="settings-trakt-card-title">${escapeHtml(t("tracking_sources_title", {}, "Sources"))}</h3>
            <p class="settings-tracking-card-subtitle">${escapeHtml(t("tracking_sources_subtitle", {}, "Choose where Nuvio reads your library and watch progress. Playback scrobbles to every connected service."))}</p>
            <div class="settings-trakt-options-stack">
              ${this.renderActionRow({ focusKey: "tracking:librarySource", title: t("trakt_library_source_title", {}, "Library source"), subtitle: t("tracking_library_source_dialog_subtitle", {}, "Choose the service Nuvio reads for your Library."), value: connectedLibrarySources.find((item) => item.id === settings.librarySourceMode)?.label || "Nuvio" })}
              ${this.renderActionRow({ focusKey: "tracking:progressSource", title: t("trakt_watch_progress_title", {}, "Watch progress source"), subtitle: t("tracking_watch_progress_dialog_subtitle", {}, "Choose the service Nuvio reads for resume and Continue Watching."), value: connectedWatchSources.find((item) => item.id === settings.watchProgressSource)?.label || "Nuvio Sync" })}
              ${traktConnected || simklConnected ? this.renderActionRow({ focusKey: "tracking:moreLikeThis", title: t("trakt_more_like_this_source_title", {}, "More Like This source"), subtitle: t("trakt_more_like_this_source_subtitle", {}, "Choose related titles from Trakt or TMDB"), value: settings.moreLikeThisSource === MoreLikeThisSourcePreference.TMDB ? "TMDB" : "Trakt" }) : ""}
              ${TrackingRatings.availableSources().length ? this.renderActionRow({ focusKey: "tracking:ratings", title: t("tracking_ratings_title", {}, "Ratings"), subtitle: t("tracking_ratings_subtitle", {}, "Where your ratings are saved and shown from"), value: TrackingRatings.source() === "simkl" ? t("simkl_name", {}, "Simkl") : TrackingRatings.source() === "mdblist" ? t("mdblist_name", {}, "MDBList") : t("trakt_setting_off", {}, "Off") }) : ""}
            </div>
          </div>
          ${
            traktConnected
              ? `
            <div class="settings-trakt-card">
              <h3 class="settings-trakt-card-title">${escapeHtml(t("tracking_trakt_features_title", {}, "Trakt features"))}</h3>
              <p class="settings-tracking-card-subtitle">${escapeHtml(t("tracking_trakt_features_subtitle", {}, "Trakt-specific history, reviews, and recommendations"))}</p>
              <div class="settings-trakt-options-stack">
                ${this.renderActionRow({ focusKey: "tracking:cwWindow", title: t("trakt_continue_watching_window", {}, "Continue Watching window"), subtitle: t("trakt_continue_watching_subtitle", {}, "Trakt history considered for Continue Watching"), value: settings.continueWatchingDaysCap === 0 ? t("trakt_all_history", {}, "All history") : t("trakt_days_format", [settings.continueWatchingDaysCap], `${settings.continueWatchingDaysCap} days`) })}
                ${this.renderToggleRow({ focusKey: "tracking:comments", title: t("trakt_comments_title", {}, "Trakt comments"), subtitle: t("trakt_comments_subtitle", {}, "Show Trakt reviews on metadata pages"), checked: Boolean(settings.showMetaComments) })}
              </div>
            </div>
          `
              : ""
          }
          ${
            simklConnected
              ? `
            <div class="settings-trakt-card">
              <h3 class="settings-trakt-card-title">${escapeHtml(t("tracking_simkl_features_title", {}, "Simkl features"))}</h3>
              <p class="settings-tracking-card-subtitle">${escapeHtml(t("tracking_simkl_features_subtitle", {}, "Simkl-specific settings"))}</p>
              <div class="settings-trakt-options-stack">
                ${this.renderActionRow({ focusKey: "tracking:animeId", title: t("tracking_simkl_anime_id_title", {}, "Anime ID preference"), subtitle: t("tracking_simkl_anime_id_subtitle", {}, "Controls how anime series are identified"), value: settings.simklAnimeIdPreference === "mal" ? "MyAnimeList" : settings.simklAnimeIdPreference === "kitsu" ? "Kitsu" : settings.simklAnimeIdPreference === "tvdb" ? "TVDB" : "IMDb / TMDB" })}
                ${this.renderActionRow({
                  focusKey: "tracking:completionThreshold",
                  title: t("settings_tracking_completion_title", {}, "Watched threshold"),
                  subtitle: t(
                    "settings_tracking_completion_subtitle",
                    {},
                    "Playback percentage required to mark a title as watched. End-credits markers take priority when available."
                  ),
                  value: t(
                    "settings_tracking_completion_value",
                    [String(settings.simklWatchedThresholdPercent)],
                    `${settings.simklWatchedThresholdPercent}%`
                  )
                })}
                ${this.renderActionRow({
                  focusKey: "tracking:rewatchMode",
                  title: t("settings_tracking_rewatch_title", {}, "Track Rewatches"),
                  subtitle: t(
                    "settings_tracking_rewatch_subtitle",
                    {},
                    "Log repeat viewings of titles finished over 2 days ago as separate Simkl rewatch sessions, and track active runs in Continue Watching."
                  ),
                  value:
                    settings.simklRewatchMode === SimklRewatchMode.SEMI_AUTOMATIC
                      ? t("settings_tracking_rewatch_semi", {}, "Semi-automatic")
                      : settings.simklRewatchMode === SimklRewatchMode.AUTOMATIC
                        ? t("settings_tracking_rewatch_automatic", {}, "Automatic")
                        : t("settings_tracking_rewatch_off", {}, "Off")
                })}
              </div>
            </div>
          `
              : ""
          }
          ${
            MdbListAccount.connected()
              ? `
            <div class="settings-trakt-card">
              <h3 class="settings-trakt-card-title">${escapeHtml(t("tracking_mdblist_features_title"))}</h3>
              <p class="settings-tracking-card-subtitle">${escapeHtml(t("tracking_mdblist_features_subtitle"))}</p>
              <div class="settings-trakt-options-stack">
                ${this.renderActionRow({ focusKey: "integration:mdblist:lists", title: t("mdblist_library_lists"), subtitle: t("mdblist_library_lists_description"), value: mdbListListsSummary ? t("mdblist_library_lists_summary", [mdbListListsSummary.visible, mdbListListsSummary.total], `${mdbListListsSummary.visible} of ${mdbListListsSummary.total} shown`) : "" })}
                ${this.renderActionRow({
                  focusKey: "tracking:mdblistCompletionThreshold",
                  title: t("settings_tracking_completion_title", {}, "Watched threshold"),
                  subtitle: t(
                    "settings_tracking_completion_subtitle",
                    {},
                    "Playback percentage required to mark a title as watched. End-credits markers take priority when available."
                  ),
                  value: t(
                    "settings_tracking_completion_value",
                    [String(settings.mdbListWatchedThresholdPercent)],
                    `${settings.mdbListWatchedThresholdPercent}%`
                  )
                })}
              </div>
            </div>
          `
              : ""
          }
          ${simklConnected ? `<p class="settings-trakt-meta-copy settings-tracking-attribution">${escapeHtml(t("licenses_attributions_simkl_body", {}, "Library and tracking data provided by Simkl."))}</p>` : ""}
        </div>
      </section>
    `;
    },

    renderTrackingTraktAccount(auth, connected, waiting) {
      if (connected) {
        const tokenRemainingMs =
          auth.createdAt && auth.expiresIn
            ? Math.max(0, (Number(auth.createdAt) + Number(auth.expiresIn)) * 1000 - Date.now())
            : 0;
        return `<div class="settings-trakt-card settings-tracking-account-card"><h3 class="settings-trakt-card-title">${escapeHtml(t("trakt_account_login", {}, "Trakt account"))}</h3><p class="settings-trakt-body-copy">${escapeHtml(t("trakt_connected_as", [auth.username || "Trakt user"], `Connected as ${auth.username || "Trakt user"}`))}</p>${tokenRemainingMs ? `<p class="settings-trakt-meta-copy">${renderCountdownCopy("trakt_token_refreshes", tokenRemainingMs, "Token refreshes in", "data-trakt-token-countdown")}</p>` : ""}${this.renderTraktStatsStrip(this.traktStats, this.traktStatsLoading)}${this.renderActionRow({ focusKey: "tracking:traktSync", title: t("simkl_sync_now", {}, "Sync now") })}${this.traktSyncMessage ? `<p class="settings-trakt-message">${escapeHtml(this.traktSyncMessage)}</p>` : ""}${this.renderActionRow({ focusKey: "tracking:traktDisconnect", title: t("trakt_disconnect", {}, "Disconnect Trakt"), subtitle: t("trakt_disconnect_subtitle", {}, "Remove this profile's Trakt connection") })}</div>`;
      }
      if (waiting && typeof globalThis.qrcode !== "function") {
        void ensureQrCodeLibrary()
          .then(() => {
            if (isTrackingActive(this)) void this.render({ refreshModel: false });
          })
          .catch(() => {});
      }
      const qrDataUrl = waiting ? createTraktQrDataUrl(auth.userCode) : "";
      return `<div class="settings-trakt-card settings-tracking-account-card"><h3 class="settings-trakt-card-title">${escapeHtml(t("trakt_login", {}, "Connect Trakt"))}</h3>${waiting ? `<p class="settings-trakt-body-copy">${escapeHtml(t("trakt_awaiting_instruction", {}, "Open the Trakt activation page on another device and enter this code."))}</p>${this.renderActionRow({ focusKey: "tracking:traktCancel", title: t("action_cancel", {}, "Cancel"), icon: "" })}${qrDataUrl ? `<img class="settings-trakt-qr" src="${escapeHtml(qrDataUrl)}" alt="${escapeHtml(t("cd_trakt_qr", {}, "Trakt QR code"))}" />` : ""}<strong>${escapeHtml(auth.verificationUrl || "https://trakt.tv/activate")}</strong><div class="settings-trakt-code">${escapeHtml(auth.userCode || "-")}</div><p class="settings-trakt-meta-copy">${renderCountdownCopy("trakt_code_expires", Number(auth.expiresAt) - Date.now(), "Code expires in", "data-trakt-device-countdown")}</p>` : `<p class="settings-trakt-body-copy">${escapeHtml(t("trakt_manual_code_description", {}, "Connect Trakt to get an activation code or QR code."))}</p>${this.renderActionRow({ focusKey: "tracking:traktConnect", title: t("trakt_login", {}, "Connect Trakt"), subtitle: TraktAuthService.hasRequiredCredentials() ? t("trakt_awaiting_instruction", {}, "Generate activation code") : t("trakt_missing_credentials", {}, "Missing Trakt client credentials") })}`}${this.traktStatusMessage ? `<p class="settings-trakt-message">${escapeHtml(this.traktStatusMessage)}</p>` : ""}${this.traktErrorMessage ? `<p class="settings-trakt-error">${escapeHtml(this.traktErrorMessage)}</p>` : ""}</div>`;
    },

    renderTrackingSimklAccount(auth, connected, waiting) {
      if (connected) {
        return `<div class="settings-trakt-card settings-tracking-account-card"><h3 class="settings-trakt-card-title">${escapeHtml(t("simkl_account_title", {}, "Simkl account"))}</h3><p class="settings-trakt-body-copy">${escapeHtml(t("simkl_connected_as", [auth.username || "Simkl user"], `Connected as ${auth.username || "Simkl user"}`))}</p>${this.renderActionRow({ focusKey: "tracking:simklSync", title: t("simkl_sync_now", {}, "Sync now"), subtitle: t("simkl_status_syncing", {}, "Check Simkl immediately for remote changes") })}${this.renderActionRow({ focusKey: "tracking:simklVisit", title: t("simkl_visit", {}, "Visit Simkl") })}${this.renderActionRow({ focusKey: "tracking:simklInfo", title: t("simkl_sync_info_action", {}, "How syncing works"), subtitle: t("simkl_sync_info_title", {}, "Automatic refresh and Continue Watching rules") })}${this.showSimklInfo ? `<div class="settings-tracking-sync-info"><p>${escapeHtml(t("simkl_sync_info_description", [15], "Nuvio checks Simkl automatically at most once every 15 minutes."))}</p><p>${escapeHtml(t("simkl_sync_info_activity", {}, "Each refresh downloads only changes."))}</p><p>${escapeHtml(t("simkl_sync_info_manual", {}, "Changes made in Nuvio are sent immediately."))}</p><p>${escapeHtml(t("simkl_sync_info_library_statuses", {}, "On Hold and Dropped shows stay hidden from Continue Watching."))}</p>${this.renderActionRow({ focusKey: "tracking:simklDocs", title: t("simkl_sync_info_docs", {}, "Read the Simkl sync guide") })}</div>` : ""}${this.renderActionRow({ focusKey: "tracking:simklDisconnect", title: t("simkl_disconnect", {}, "Disconnect Simkl"), subtitle: t("simkl_disconnect_subtitle", {}, "Remove this profile's Simkl connection") })}${this.simklStatusMessage ? `<p class="settings-trakt-message">${escapeHtml(this.simklStatusMessage)}</p>` : ""}${this.simklErrorMessage ? `<p class="settings-trakt-error">${escapeHtml(this.simklErrorMessage)}</p>` : ""}</div>`;
      }
      return `<div class="settings-trakt-card settings-tracking-account-card"><h3 class="settings-trakt-card-title">${escapeHtml(t("simkl_connect", {}, "Connect Simkl"))}</h3>${waiting ? `<p class="settings-trakt-body-copy">${escapeHtml(t("simkl_awaiting_instruction", {}, "Open the Simkl verification page and enter this code."))}</p>${this.renderActionRow({ focusKey: "tracking:simklCancel", title: t("action_cancel", {}, "Cancel"), icon: "" })}<strong>${escapeHtml(auth.verificationUrl || "https://simkl.com/pin")}</strong><div class="settings-trakt-code">${escapeHtml(auth.userCode || "-")}</div><p class="settings-trakt-meta-copy">${renderCountdownCopy("simkl_code_expires", Number(auth.expiresAt) - Date.now(), "Code expires in", "data-simkl-device-countdown")}</p>` : `<p class="settings-trakt-body-copy">${escapeHtml(t("simkl_description", {}, "A manual PIN will be shown here. Enter it on Simkl from a phone or computer."))}</p>${this.renderActionRow({ focusKey: "tracking:simklConnect", title: t("simkl_connect", {}, "Connect Simkl"), subtitle: SimklAuthService.hasRequiredCredentials() ? t("simkl_status_enter_code", {}, "Generate manual PIN") : t("simkl_missing_credentials", {}, "Missing SIMKL_CLIENT_ID") })}`}${this.simklStatusMessage ? `<p class="settings-trakt-message">${escapeHtml(this.simklStatusMessage)}</p>` : ""}${this.simklErrorMessage ? `<p class="settings-trakt-error">${escapeHtml(this.simklErrorMessage)}</p>` : ""}</div>`;
    },

    startSimklPolling(force = false) {
      if (this.simklPollInFlight && !force) return;
      if (this.simklPollTimer && !force) return;
      if (this.simklPollTimer) clearTimeout(this.simklPollTimer);
      const generation = this.trackingWorkGeneration || 0;
      const profileId = ProfileManager.getActiveProfileId();
      const isCurrent = () =>
        isTrackingActive(this) &&
        (this.trackingWorkGeneration || 0) === generation &&
        ProfileManager.getActiveProfileId() === profileId;
      const poll = async () => {
        if (!isCurrent()) return;
        const lease = {};
        if (this.simklPollInFlight) return;
        this.simklPollInFlight = lease;
        try {
          const state = SimklAuthService.getCurrentAuthState();
          if (!state.userCode || !isTrackingActive(this)) {
            this.simklPollTimer = null;
            return;
          }
          const result = await SimklAuthService.pollPin().catch((error) => ({
            type: "failed",
            message: String(
              error?.message ||
                error ||
                t("simkl_error_network", {}, "Unable to reach Simkl. Try again.")
            )
          }));
          if (!isCurrent()) return;
          const prevStatusMessage = this.simklStatusMessage;
          const prevErrorMessage = this.simklErrorMessage;
          if (result.type === "approved") {
            this.simklPollTimer = null;
            this.contentFocusKey = "tracking:simklSync";
            this.simklStatusMessage = t(
              "simkl_connected_as",
              [result.username || "Simkl"],
              `Connected as ${result.username || "Simkl"}`
            );
            this.simklErrorMessage = null;
            await SimklSyncService.refresh({ force: true }).catch(() => false);
            if (!isCurrent()) return;
            await this.render({ refreshModel: false });
            return;
          }
          if (result.type === "pending") {
            this.simklStatusMessage = t("simkl_status_waiting", {}, "Waiting for Simkl approval…");
            this.simklErrorMessage = null;
          } else if (result.type === "expired" || result.type === "invalidated") {
            this.simklErrorMessage = t(
              "simkl_error_code_expired",
              {},
              "Simkl code expired. Start again."
            );
            this.simklPollTimer = null;
            await this.render({ refreshModel: false });
            return;
          } else if (result.type === "failed") {
            this.simklErrorMessage = result.message;
            this.simklPollTimer = null;
            await this.render({ refreshModel: false });
            return;
          }
          if (
            this.simklStatusMessage !== prevStatusMessage ||
            this.simklErrorMessage !== prevErrorMessage
          ) {
            await this.render({ refreshModel: false });
          }
          if (!isCurrent()) return;
          const next = SimklAuthService.getCurrentAuthState();
          this.simklPollTimer = setTimeout(
            () => {
              this.simklPollTimer = null;
              void poll();
            },
            Math.max(1, Number(next.pollInterval || 5)) * 1000
          );
        } finally {
          if (this.simklPollInFlight === lease) this.simklPollInFlight = null;
        }
      };
      void poll();
    },

    startTraktPolling(force = false) {
      if (this.traktPollInFlight && !force) return;
      if (this.traktPollTimer && !force) {
        return;
      }
      this.stopTraktPolling();
      const generation = this.trackingWorkGeneration || 0;
      const profileId = ProfileManager.getActiveProfileId();
      const isCurrent = () =>
        isTrackingActive(this) &&
        (this.trackingWorkGeneration || 0) === generation &&
        ProfileManager.getActiveProfileId() === profileId;
      const poll = async () => {
        if (!isCurrent()) return;
        const lease = {};
        if (this.traktPollInFlight) return;
        this.traktPollInFlight = lease;
        try {
          const state = TraktAuthService.getCurrentAuthState();
          if (!state.deviceCode || !isTrackingActive(this)) {
            this.stopTraktPolling();
            return;
          }
          const result = await TraktAuthService.pollDeviceToken().catch((error) => ({
            type: "failed",
            message: String(
              error?.message ||
                error ||
                t("trakt_error_network_will_retry", {}, "Network error, will retry")
            )
          }));
          if (!isCurrent()) return;
          const prevStatusMessage = this.traktStatusMessage;
          const prevErrorMessage = this.traktErrorMessage;
          if (result.type === "approved") {
            this.stopTraktPolling();
            this.contentFocusKey = "tracking:traktSync";
            this.traktStatusMessage = t(
              "trakt_connected_as",
              [result.username || "Trakt"],
              `Connected as ${result.username || "Trakt"}`
            );
            this.traktErrorMessage = null;
            await this.loadTraktStats(true);
            if (!isCurrent()) return;
            await this.render({ refreshModel: false });
            return;
          }
          if (result.type === "pending") {
            this.traktStatusMessage = t("tracking_status_waiting", {}, "Waiting for approval");
            this.traktErrorMessage = null;
          } else if (result.type === "slow_down") {
            this.traktStatusMessage = t(
              "trakt_status_rate_limited_slowing_polling",
              {},
              "Rate limited, slowing down polling..."
            );
            this.traktErrorMessage = null;
          } else if (result.type === "expired") {
            this.stopTraktPolling();
            this.traktStatusMessage = null;
            this.traktErrorMessage = t(
              "trakt_error_code_expired",
              {},
              "Device code expired. Start again."
            );
            await this.render({ refreshModel: false });
            return;
          } else if (result.type === "denied") {
            this.stopTraktPolling();
            this.traktStatusMessage = null;
            this.traktErrorMessage = t("trakt_error_denied", {}, "Authorization denied on Trakt.");
            await this.render({ refreshModel: false });
            return;
          } else if (result.type === "already_used") {
            this.stopTraktPolling();
            this.traktStatusMessage = null;
            this.traktErrorMessage = t(
              "trakt_error_code_used",
              {},
              "Device code already used. Start again."
            );
            await this.render({ refreshModel: false });
            return;
          } else if (result.type === "failed") {
            this.traktStatusMessage = null;
            this.traktErrorMessage =
              result.message ||
              t("trakt_error_network_retry", {}, "Network error, please try again");
          }
          if (
            this.traktStatusMessage !== prevStatusMessage ||
            this.traktErrorMessage !== prevErrorMessage
          ) {
            await this.render({ refreshModel: false });
          }
          if (!isCurrent()) return;
          const nextState = TraktAuthService.getCurrentAuthState();
          if (nextState.deviceCode && !this.traktPollTimer) {
            this.traktPollTimer = setTimeout(
              () => {
                this.traktPollTimer = null;
                void poll();
              },
              Math.max(1, Number(nextState.pollInterval || 5)) * 1000
            );
          }
        } finally {
          if (this.traktPollInFlight === lease) this.traktPollInFlight = null;
        }
      };
      void poll();
    }
  };
}
