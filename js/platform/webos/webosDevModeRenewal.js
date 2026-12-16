import { LocalStore } from "../../core/storage/localStore.js";
import { Platform } from "../index.js";
import { WebOsLunaService } from "./webosLunaService.js";
import {
  requestWebOsCompanionService,
  supportsWebOsCompanionService
} from "./webosCompanionService.js";

// The companion service keeps the webOS Developer Mode session alive through
// Android-like scheduled activity. Always on: Android TV has no such setting.

const SYNCED_VERSION_KEY = "webos_dev_mode_renewal_synced_version";

export function isWebOsDevModeRenewalSupported() {
  return (
    Platform.isWebOS() &&
    supportsWebOsCompanionService(Platform.getWebOsMajorVersion()) &&
    WebOsLunaService.isAvailable()
  );
}

export async function configureWebOsDevModeRenewal(enabled = true) {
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
