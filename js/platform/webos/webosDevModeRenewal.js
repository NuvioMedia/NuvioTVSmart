import { LocalStore } from "../../core/storage/localStore.js";
import { Platform } from "../index.js";
import { WebOsLunaService } from "./webosLunaService.js";
import {
  requestWebOsCompanionService,
  supportsWebOsCompanionService
} from "./webosCompanionService.js";

// The companion service keeps the webOS Developer Mode session alive through
// Android-like scheduled activity; these helpers only persist the preference
// and configure the service.

const ENABLED_KEY = "webos_dev_mode_renewal_enabled";
const SYNCED_VERSION_KEY = "webos_dev_mode_renewal_synced_version";

export function isWebOsDevModeRenewalSupported() {
  return (
    Platform.isWebOS() &&
    supportsWebOsCompanionService(Platform.getWebOsMajorVersion()) &&
    WebOsLunaService.isAvailable()
  );
}

export function isWebOsDevModeRenewalEnabled() {
  return LocalStore.get(ENABLED_KEY, true) !== false;
}

export async function configureWebOsDevModeRenewal(enabled = isWebOsDevModeRenewalEnabled()) {
  if (!isWebOsDevModeRenewalSupported()) return false;
  try {
    const { payload } = await requestWebOsCompanionService({
      method: "devModeRenewalConfigure",
      parameters: { enabled: Boolean(enabled) },
      timeoutMs: 6000
    });
    return Boolean(payload && payload.returnValue);
  } catch (_) {
    return false;
  }
}

export async function syncWebOsDevModeRenewal(appVersion) {
  if (!isWebOsDevModeRenewalSupported()) return false;
  const version = String(appVersion || "");
  if (LocalStore.get(SYNCED_VERSION_KEY, "") === version) return true;
  const ok = await configureWebOsDevModeRenewal();
  if (ok) LocalStore.set(SYNCED_VERSION_KEY, version);
  return ok;
}

export async function setWebOsDevModeRenewalEnabled(enabled) {
  const next = Boolean(enabled);
  LocalStore.set(ENABLED_KEY, next);
  const ok = await configureWebOsDevModeRenewal(next);
  if (!ok) LocalStore.remove(SYNCED_VERSION_KEY);
  return ok;
}
