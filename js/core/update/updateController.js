import { I18n } from "../../i18n/index.js";
import { LocalStore } from "../storage/localStore.js";
import { Platform } from "../../platform/index.js";
import { getLatestAppUpdateWithRetry } from "./appUpdateService.js";
import { shouldShowUpdate } from "./updateBannerPolicy.js";
import {
  activateReadyUpdate,
  applyWhenHidden,
  autoUpdate,
  automaticUpdatesEnabled,
  getReadyUpdate,
  isSelfUpdateSupported,
  isUpdateStaged,
  scheduleUpdateChecks,
  setAutomaticUpdates,
  stageSelfUpdate,
  takeAppliedUpdateNotice
} from "./tizenSelfUpdate.js";
import {
  autoUpdateWebos,
  installWebosUpdate,
  setWebosAutomaticUpdates,
  takeWebosAppliedUpdateNotice,
  webosAutomaticUpdatesEnabled
} from "./webosSelfUpdate.js";
import {
  initUpdateBanner,
  renderUpdateBanner,
  showUpdateToast
} from "../../ui/components/updateBanner.js";

const BANNER_KEY = "app_update_banner_enabled";
const NOTICE_KEY = "app_update_auto_install_notice_enabled";
const DISMISSED_KEY = "app_update_dismissed_tag";

let initialized = false;
let currentVersion = "0.0.0";
let isBusyFn = () => false;
let isPlayerRouteFn = () => false;
let checkId = 0;

const state = {
  isChecking: false,
  update: null,
  isUpdateAvailable: false,
  isDownloading: false,
  isInstalling: false,
  downloadProgress: null,
  downloaded: false,
  showBanner: false,
  errorMessage: null,
  updateBannerEnabled: true,
  autoInstallEnabled: false,
  autoInstallNoticeEnabled: true,
  installedUpdate: null,
  installerRequired: false,
  installMode: "download",
  webosSelfUpdateSupported: false
};

function t(key, fallback, params = {}) {
  return I18n.t(key, params, { fallback });
}

function vegaUpdater() {
  return globalThis.__NUVIO_PLATFORM__ === "vega" ? globalThis.__NUVIO_VEGA_UPDATE__ : null;
}

function automaticInstallEnabled() {
  if (vegaUpdater()) return vegaUpdater().enabled();
  return Platform.isWebOS() ? webosAutomaticUpdatesEnabled() : automaticUpdatesEnabled();
}

function selfUpdateSupported() {
  if (vegaUpdater()) return vegaUpdater().available;
  return Platform.isWebOS() ? state.webosSelfUpdateSupported : isSelfUpdateSupported();
}

function readFlag(key, fallback) {
  const value = LocalStore.get(key, fallback);
  return value === undefined || value === null ? fallback : Boolean(value);
}

function dispatchPreferenceEvent() {
  if (typeof globalThis.dispatchEvent === "function" && typeof Event === "function") {
    globalThis.dispatchEvent(new Event("nuvio-update-preference"));
  } else {
    globalThis.dispatchEvent?.({ type: "nuvio-update-preference" });
  }
}

function render() {
  renderUpdateBanner({
    state,
    installedUpdate: state.installedUpdate,
    isPlayerRoute: isPlayerRouteFn()
  });
}

function localizedDownloadError(error) {
  const message = String(error?.message || "");
  if (/Nuvio TV Installer/i.test(message)) {
    return t("update_installer_required", "Use Nuvio TV Installer to update the app on your TV.");
  }
  if (Platform.isWebOS() && message) {
    return t(
      "update_homebrew_failed",
      "The update could not be installed. Try again, or use Nuvio TV Installer."
    );
  }
  return message || t("update_error_download_failed", "Download failed");
}

async function performCheck({ force = false, showNoUpdateFeedback = false } = {}) {
  if (vegaUpdater() && state.isDownloading) return state.update;
  if (!force && !state.updateBannerEnabled && !automaticInstallEnabled()) return null;
  const id = ++checkId;
  state.isChecking = true;
  state.showBanner = false;
  state.errorMessage = null;
  render();
  try {
    const update = await getLatestAppUpdateWithRetry({ currentVersion });
    if (id !== checkId) return update;
    const dismissedTag = LocalStore.get(DISMISSED_KEY, null);
    state.isChecking = false;
    if (update) {
      const vega = vegaUpdater();
      const ready = vega
        ? vega.ready(update.tag)
        : Platform.isWebOS()
          ? false
          : getReadyUpdate(update.tag);
      state.installerRequired = Boolean(vega && (!vega.available || !update.vegaPackage));
      state.update = update;
      state.isUpdateAvailable = true;
      state.isDownloading = false;
      state.isInstalling = false;
      state.downloadProgress = null;
      state.downloaded = !state.installerRequired && Boolean(ready);
      state.errorMessage = state.installerRequired
        ? t("update_installer_required", "Use Nuvio TV Installer to update the app on your TV.")
        : null;
      state.showBanner =
        shouldShowUpdate({
          isRemoteNewer: true,
          force,
          bannerEnabled: state.updateBannerEnabled,
          dismissedTag,
          updateTag: update.tag
        }) || Boolean(state.installedUpdate);
      render();
      if (vega && state.autoInstallEnabled && !state.installerRequired) {
        void stageVega(update, true);
      } else if (!vega && state.autoInstallEnabled && selfUpdateSupported()) {
        const automatic = Platform.isWebOS()
          ? autoUpdateWebos(update, { isBusy: isBusyFn })
          : autoUpdate(update, { isBusy: isBusyFn });
        void automatic.catch((error) => {
          console.warn("Automatic update check failed", error);
        });
      }
      return update;
    }
    state.update = null;
    state.isUpdateAvailable = false;
    state.isDownloading = false;
    state.isInstalling = false;
    state.downloadProgress = null;
    state.downloaded = false;
    state.errorMessage = null;
    state.installerRequired = false;
    state.showBanner = Boolean(state.installedUpdate);
    render();
    if (showNoUpdateFeedback) {
      showUpdateToast(t("update_latest_version", "You’re using the latest version."));
    }
    return null;
  } catch (error) {
    if (id !== checkId) throw error;
    state.isChecking = false;
    state.update = null;
    state.isUpdateAvailable = false;
    state.isDownloading = false;
    state.isInstalling = false;
    state.downloadProgress = null;
    state.downloaded = false;
    state.errorMessage = null;
    state.installerRequired = false;
    state.showBanner = Boolean(state.installedUpdate);
    render();
    if (showNoUpdateFeedback) {
      showUpdateToast(error?.message || t("update_error_check_failed", "Update check failed"));
    }
    throw error;
  }
}

function showAppliedUpdateNotice() {
  const applied = vegaUpdater()
    ? vegaUpdater().notice()
    : Platform.isWebOS()
      ? takeWebosAppliedUpdateNotice(currentVersion)
      : takeAppliedUpdateNotice();
  if (applied) {
    if (applied.auto && state.autoInstallNoticeEnabled) {
      state.installedUpdate = {
        tag: applied.tag,
        title: applied.title || applied.tag,
        notes: applied.notes || "",
        releaseUrl: null,
        assetSizeBytes: null
      };
      state.showBanner = true;
    }
    if (applied.shellChanged) {
      showUpdateToast(
        t(
          "update_applied_installer_note",
          "Update installed. App name, icon or bundled services need Nuvio TV Installer to apply. Automatic updates keep working; reinstall only if you want them."
        )
      );
    }
  }
}

export function initUpdateController({
  currentVersion: version = "0.0.0",
  isBusy,
  isPlayerRoute
} = {}) {
  if (initialized) return;
  initialized = true;
  currentVersion = String(version || "0.0.0");
  isBusyFn = typeof isBusy === "function" ? isBusy : () => false;
  isPlayerRouteFn = typeof isPlayerRoute === "function" ? isPlayerRoute : () => false;
  state.webosSelfUpdateSupported = Platform.isWebOS();
  state.installMode = Platform.isWebOS() ? "install" : "download";
  state.updateBannerEnabled = readFlag(BANNER_KEY, true);
  state.autoInstallEnabled = automaticInstallEnabled();
  state.autoInstallNoticeEnabled = readFlag(NOTICE_KEY, true);
  initUpdateBanner({
    onDownload: () => void downloadUpdate(),
    onInstall: () => installUpdate(),
    onDismiss: () => dismissBanner()
  });
  if (typeof globalThis.addEventListener === "function") {
    globalThis.addEventListener("nuvio-route-changed", render);
  }
  // An update applied on hide restarts the app in the background: like Android,
  // consume its notice only once the app is on screen.
  if (document.hidden) {
    document.addEventListener("visibilitychange", function onVisible() {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", onVisible);
      showAppliedUpdateNotice();
      render();
    });
  } else {
    showAppliedUpdateNotice();
  }
  render();
  void scheduleUpdateChecks(performCheck, isBusyFn, globalThis, {
    isEnabled: () => state.updateBannerEnabled || automaticInstallEnabled(),
    intervalMs: 12 * 3600000
  });
}

export function isUpdateControllerActive() {
  return initialized;
}

export function getUpdateState() {
  return {
    ...state,
    autoInstallSupported: selfUpdateSupported()
  };
}

export async function requestManualUpdateCheck() {
  await performCheck({ force: true, showNoUpdateFeedback: true }).catch(() => {});
}

async function stageVega(update, automatic) {
  const vega = vegaUpdater();
  if (!vega || isBusyFn() || state.isDownloading || state.installerRequired) return;
  state.isDownloading = true;
  state.errorMessage = null;
  render();
  try {
    await vega.stage(update, {
      automatic,
      isBusy: isBusyFn,
      onProgress: (percent) => {
        if (update !== state.update) return;
        state.downloadProgress = percent / 100;
        render();
      }
    });
    if (update === state.update) state.downloaded = vega.ready(update.tag);
  } catch (error) {
    if (update === state.update) state.errorMessage = localizedDownloadError(error);
  } finally {
    if (update === state.update) {
      state.isDownloading = false;
      state.downloadProgress = null;
      render();
    }
  }
}

export async function downloadUpdate() {
  if (state.isDownloading || !state.update || state.downloaded) return;
  if (vegaUpdater()) return stageVega(state.update, false);
  if (!selfUpdateSupported()) {
    state.errorMessage = t(
      "update_installer_required",
      "Use Nuvio TV Installer to update the app on your TV."
    );
    state.showBanner = true;
    render();
    return;
  }
  state.isDownloading = true;
  state.isInstalling = false;
  state.downloadProgress = 0;
  state.errorMessage = null;
  render();
  try {
    if (Platform.isWebOS()) {
      await installWebosUpdate(state.update, {
        onProgress: (progress = {}) => {
          state.isInstalling = Boolean(progress.installing);
          state.downloadProgress =
            progress.percent === null || progress.percent === undefined
              ? null
              : Math.max(0, Math.min(100, Number(progress.percent) || 0)) / 100;
          render();
        }
      });
      state.isDownloading = false;
      state.isInstalling = false;
      state.downloadProgress = null;
      render();
      return;
    }
    await stageSelfUpdate(state.update, {
      isBusy: isBusyFn,
      onProgress: (percent) => {
        const value = Math.max(0, Math.min(100, Number(percent) || 0));
        state.downloadProgress = value / 100;
        render();
      }
    });
    state.isDownloading = false;
    state.isInstalling = false;
    state.downloadProgress = null;
    state.downloaded = Boolean(
      getReadyUpdate(state.update.tag) || isUpdateStaged(state.update.tag)
    );
    state.errorMessage = state.downloaded
      ? null
      : t("update_error_download_failed", "Download failed");
    render();
  } catch (error) {
    state.isDownloading = false;
    state.isInstalling = false;
    state.downloadProgress = null;
    state.downloaded = false;
    state.errorMessage = localizedDownloadError(error);
    state.showBanner = true;
    render();
  }
}

export function installUpdate() {
  const update = state.update;
  if (!update || state.isDownloading || Platform.isWebOS()) return;
  if (vegaUpdater()) {
    try {
      if (!isBusyFn()) vegaUpdater().activate(update.tag);
    } catch (error) {
      state.errorMessage = localizedDownloadError(error);
      render();
    }
    return;
  }
  if (!getReadyUpdate(update.tag) && !isUpdateStaged(update.tag)) return;
  try {
    if (getReadyUpdate(update.tag)) activateReadyUpdate({ auto: false });
    globalThis.location?.reload?.();
  } catch (error) {
    state.errorMessage = localizedDownloadError(error);
    render();
  }
}

export function dismissBanner() {
  const tag = state.update?.tag;
  state.showBanner = false;
  state.errorMessage = null;
  state.installedUpdate = null;
  if (tag) {
    LocalStore.set(DISMISSED_KEY, String(tag));
  }
  render();
}

export function setUpdateBannerEnabled(enabled) {
  const next = Boolean(enabled);
  const changed = state.updateBannerEnabled !== next;
  state.updateBannerEnabled = next;
  LocalStore.set(BANNER_KEY, next);
  if (!next) {
    state.showBanner = false;
    state.errorMessage = null;
  }
  render();
  if (next && changed) {
    dispatchPreferenceEvent();
  }
  return state.updateBannerEnabled;
}

export function setAutoInstallEnabled(enabled) {
  const next = Boolean(enabled);
  const changed = state.autoInstallEnabled !== next;
  state.autoInstallEnabled = next;
  if (vegaUpdater()) {
    try {
      vegaUpdater().enable(next);
    } catch (error) {
      state.autoInstallEnabled = vegaUpdater().enabled();
      showUpdateToast(localizedDownloadError(error));
      return state.autoInstallEnabled;
    }
    if (next && changed && state.update) void stageVega(state.update, true);
    render();
    return next;
  }
  if (Platform.isWebOS()) {
    setWebosAutomaticUpdates(next);
  } else {
    setAutomaticUpdates(next);
  }
  if (next && changed) {
    if (Platform.isWebOS()) {
      if (state.update && selfUpdateSupported()) {
        void autoUpdateWebos(state.update, { isBusy: isBusyFn }).catch((error) => {
          console.warn("Automatic update failed", error);
        });
      }
    } else {
      const ready = state.update ? getReadyUpdate(state.update.tag) : getReadyUpdate();
      if (ready) {
        try {
          activateReadyUpdate({ auto: true });
          applyWhenHidden({ isBusy: isBusyFn });
        } catch (error) {
          console.warn("Could not activate downloaded update", error);
        }
      } else if (state.update && selfUpdateSupported()) {
        void autoUpdate(state.update, { isBusy: isBusyFn }).catch((error) => {
          console.warn("Automatic update failed", error);
        });
      }
    }
  }
  render();
  return state.autoInstallEnabled;
}

export function setAutoInstallNoticeEnabled(enabled) {
  state.autoInstallNoticeEnabled = Boolean(enabled);
  LocalStore.set(NOTICE_KEY, state.autoInstallNoticeEnabled);
  render();
  return state.autoInstallNoticeEnabled;
}
