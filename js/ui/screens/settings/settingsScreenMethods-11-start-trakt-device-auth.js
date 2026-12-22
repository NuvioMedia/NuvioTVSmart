import * as internals from "./settingsScreenContext.js";

export function createSettingsScreenMethods11() {
  const {
    Router,
    TraktAuthService,
    t,
    
  } = internals;

  return {
    async startTraktDeviceAuth() {
      this.traktLoading = true;
      this.traktErrorMessage = null;
      this.traktStatusMessage = null;
      this.contentFocusKey = "trakt:back";
      await this.render();
      try {
        await TraktAuthService.startDeviceAuth();
        this.traktStatusMessage = "Enter code on trakt.tv/activate";
        this.startTraktPolling();
      } catch (error) {
        this.traktErrorMessage = String(error?.message || error || t("qr_login_start_failed", {}, "Failed to start QR login"));
      } finally {
        this.traktLoading = false;
        await this.render();
      }
    },
    startTraktPolling(force = false) {
      if (this.traktPollTimer && !force) {
        return;
      }
      this.stopTraktPolling();
      const poll = async () => {
        const state = TraktAuthService.getCurrentAuthState();
        if (!state.deviceCode || Router.getCurrent() !== "settings" || this.activeSection !== "trakt") {
          this.stopTraktPolling();
          return;
        }
        const result = await TraktAuthService.pollDeviceToken().catch((error) => ({
          type: "failed",
          message: String(error?.message || error || "Network error, will retry")
        }));
        if (result.type === "approved") {
          this.stopTraktPolling();
          this.traktStatusMessage = `Connected as ${result.username || "Trakt user"}`;
          this.traktErrorMessage = null;
          await this.loadTraktStats(true);
          await this.render();
          return;
        }
        if (result.type === "pending") {
          this.traktStatusMessage = t("trakt_waiting_approval", {}, "Waiting for approval...");
          this.traktErrorMessage = null;
        } else if (result.type === "slow_down") {
          this.traktStatusMessage = "Rate limited, slowing down polling...";
          this.traktErrorMessage = null;
        } else if (result.type === "expired") {
          this.stopTraktPolling();
          this.traktStatusMessage = null;
          this.traktErrorMessage = t("trakt_error_code_expired", {}, "Code expired. Generate a new code.");
        } else if (result.type === "denied") {
          this.stopTraktPolling();
          this.traktStatusMessage = null;
          this.traktErrorMessage = t("trakt_error_denied", {}, "Trakt authorization was denied.");
        } else if (result.type === "already_used") {
          this.stopTraktPolling();
          this.traktStatusMessage = null;
          this.traktErrorMessage = t("trakt_error_code_used", {}, "This Trakt code was already used.");
        } else if (result.type === "failed") {
          this.traktStatusMessage = null;
          this.traktErrorMessage = result.message || "Token polling failed";
        }
        await this.render();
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
      };
      void poll();
    },
    stopTraktPolling() {
      if (this.traktPollTimer) {
        clearTimeout(this.traktPollTimer);
        this.traktPollTimer = null;
      }
    },
    async loadTraktStats(forceRefresh = false) {
      if (!TraktAuthService.isAuthenticated()) {
        this.traktStats = null;
        this.traktStatsLoading = false;
        return;
      }
      this.traktStatsLoading = true;
      try {
        this.traktStats = await TraktAuthService.fetchStats(forceRefresh);
      } catch (error) {
        console.warn("Failed to load Trakt stats", error);
      } finally {
        this.traktStatsLoading = false;
      }
    }  };
}
