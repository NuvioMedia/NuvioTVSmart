import { Platform } from "../../platform/index.js";
import { WebOsLunaService } from "../../platform/webos/webosLunaService.js";
import {
  requestWebOsCompanionService,
  supportsWebOsCompanionService
} from "../../platform/webos/webosCompanionService.js";

// Uses the bundled webOS companion service and LG's public developer install
// service directly. No Homebrew Channel or other app is needed on webOS 5+.

const POLL_INTERVAL_MS = 500;
const MAX_WAIT_MS = 10 * 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function isWebOsDirectUpdaterSupported() {
  return (
    Platform.isWebOS() &&
    supportsWebOsCompanionService(Platform.getWebOsMajorVersion()) &&
    WebOsLunaService.isAvailable()
  );
}

async function callService(request, method, parameters, timeoutMs) {
  const response = await request({
    method,
    parameters,
    timeoutMs
  });
  const payload = response?.payload || response;
  if (!payload || payload.returnValue !== true) {
    throw new Error(String(payload?.errorText || "Update service unavailable"));
  }
  return payload;
}

export async function installWebOsDirectUpdate(ipk, onProgress, options = {}) {
  const request = options.request || requestWebOsCompanionService;
  const sleepFn = options.sleepFn || sleep;
  const now = options.nowFn || Date.now;
  const pollIntervalMs =
    Number(options.pollIntervalMs) > 0 ? Number(options.pollIntervalMs) : POLL_INTERVAL_MS;
  const maxWaitMs = Number(options.maxWaitMs) > 0 ? Number(options.maxWaitMs) : MAX_WAIT_MS;

  await callService(
    request,
    "startAppUpdate",
    { url: ipk?.url, sha256: ipk?.sha256 },
    Number(options.startTimeoutMs) > 0 ? Number(options.startTimeoutMs) : 8000
  );

  const startedAt = now();
  let lastState = "";
  let lastPercent = null;
  while (now() - startedAt < maxWaitMs) {
    await sleepFn(pollIntervalMs);
    const payload = await callService(
      request,
      "appUpdateStatus",
      {},
      Number(options.statusTimeoutMs) > 0 ? Number(options.statusTimeoutMs) : 5000
    );
    const state = String(payload.state || "");
    const progress = Number(payload.progress);
    const percent = Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : null;
    if (state === "downloading") {
      if (lastState !== state || percent !== lastPercent) {
        onProgress?.({ installing: false, percent });
        lastState = state;
        lastPercent = percent;
      }
      continue;
    }
    if (state === "verifying") {
      if (lastState !== state) {
        onProgress?.({ installing: false, percent: 100 });
        lastState = state;
        lastPercent = 100;
      }
      continue;
    }
    if (state === "installing") {
      if (lastState !== state) {
        onProgress?.({ installing: true, percent: null });
        lastState = state;
        lastPercent = null;
      }
      continue;
    }
    if (state === "installed") {
      if (lastState !== "installing") onProgress?.({ installing: true, percent: null });
      return;
    }
    if (state === "failed") {
      throw new Error(String(payload.errorText || "Update installation failed"));
    }
    if (state === "idle") {
      throw new Error("Update service restarted");
    }
  }
  throw new Error("Update timed out");
}

export async function resolveWebOsDirectInstaller(update) {
  const ipk = update?.webosPackage;
  if (!ipk || !isWebOsDirectUpdaterSupported()) return null;
  return {
    install: (onProgress) => installWebOsDirectUpdate(ipk, onProgress)
  };
}
