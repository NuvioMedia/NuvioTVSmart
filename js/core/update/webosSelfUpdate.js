import { Platform } from "../../platform/index.js";
import { LocalStore } from "../storage/localStore.js";
import { normalizeAppVersion } from "./appUpdateService.js";
import { resolveHomebrewInstaller } from "./homebrewUpdateInstaller.js";
import { resolveWebOsDirectInstaller } from "./webosDirectInstaller.js";

// webOS installs updates through Homebrew Channel's service. The native store
// closes the app while it swaps the package, so the only state that has to
// survive is the "updated automatically" notice checked on the next start.

const AUTO_INSTALL_KEY = "app_update_webos_auto_install_enabled";
const PENDING_AUTO_KEY = "app_update_webos_pending_auto";
const NOTES_LIMIT = 8000;
const BUSY_POLL_MS = 5000;
const AUTO_START_DELAY_MS = 30000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function dispatchPreferenceEvent() {
  if (typeof globalThis.dispatchEvent === "function" && typeof Event === "function") {
    globalThis.dispatchEvent(new Event("nuvio-update-preference"));
  } else {
    globalThis.dispatchEvent?.({ type: "nuvio-update-preference" });
  }
}

function storePendingAutoUpdate(update) {
  LocalStore.set(PENDING_AUTO_KEY, {
    tag: String(update.tag || ""),
    title: String(update.title || update.tag || "").slice(0, 200),
    notes: String(update.notes || "").slice(0, NOTES_LIMIT)
  });
}

export function webosAutomaticUpdatesEnabled() {
  return LocalStore.get(AUTO_INSTALL_KEY, false) === true;
}

export function setWebosAutomaticUpdates(enabled) {
  LocalStore.set(AUTO_INSTALL_KEY, Boolean(enabled));
  dispatchPreferenceEvent();
}

export function takeWebosAppliedUpdateNotice(currentVersion) {
  const pending = LocalStore.get(PENDING_AUTO_KEY, null);
  if (!pending || !pending.tag) return null;
  if (normalizeAppVersion(pending.tag) !== normalizeAppVersion(currentVersion)) {
    LocalStore.remove(PENDING_AUTO_KEY);
    return null;
  }
  LocalStore.remove(PENDING_AUTO_KEY);
  return {
    tag: pending.tag,
    title: pending.title || pending.tag,
    notes: pending.notes || "",
    shellChanged: false,
    auto: true
  };
}

export async function resolveWebosUpdateInstaller(update) {
  const direct = await resolveWebOsDirectInstaller(update);
  if (direct) return direct;
  return resolveHomebrewInstaller(update);
}

export async function installWebosUpdate(
  update,
  { onProgress, automatic = false, resolveInstaller = resolveWebosUpdateInstaller } = {}
) {
  if (!update?.webosPackage) {
    throw new Error("Release package is not ready");
  }
  const installer = await resolveInstaller(update);
  if (!installer) {
    throw new Error("Use Nuvio TV Installer to update the app on your TV.");
  }
  if (automatic) storePendingAutoUpdate(update);
  try {
    await installer.install(onProgress);
  } catch (error) {
    if (automatic) LocalStore.remove(PENDING_AUTO_KEY);
    throw error;
  }
}

export async function autoUpdateWebos(
  update,
  {
    isBusy,
    startDelayMs = AUTO_START_DELAY_MS,
    resolveInstaller = resolveWebosUpdateInstaller,
    sleepFn = sleep
  } = {}
) {
  if (!Platform.isWebOS() || !webosAutomaticUpdatesEnabled()) return false;
  if (!update?.webosPackage) {
    throw new Error("Release package is not ready");
  }
  if (startDelayMs > 0) {
    await sleepFn(startDelayMs);
  }
  while (isBusy?.()) {
    await sleepFn(BUSY_POLL_MS);
  }
  if (!webosAutomaticUpdatesEnabled()) return false;
  const installer = await resolveInstaller(update);
  if (!installer) {
    throw new Error("Use Nuvio TV Installer to update the app on your TV.");
  }
  while (isBusy?.()) {
    await sleepFn(BUSY_POLL_MS);
  }
  if (!webosAutomaticUpdatesEnabled()) return false;
  await installWebosUpdate(update, { automatic: true, resolveInstaller: async () => installer });
  return true;
}
