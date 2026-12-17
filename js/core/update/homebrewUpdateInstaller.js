import { Platform } from "../../platform/index.js";
import { WebOsLunaService } from "../../platform/webos/webosLunaService.js";

// Installs a release through Homebrew Channel's own service. It is offered only
// on webOS, inside the official package, when Homebrew Channel answers
// and the release carries a checksum for its IPK. Anything else resolves to
// null, which keeps the "use the installer" prompt.

const HOMEBREW_SERVICE = "luna://org.webosbrew.hbchannel.service";
const APP_ID = "space.nuvio.webos";
const DETECT_TIMEOUT_MS = 3000;
const INSTALL_IDLE_TIMEOUT_MS = 180000;

function getAppId() {
  const identifier = globalThis.webOSSystem?.identifier || globalThis.PalmSystem?.identifier || "";
  // Some firmwares append the process id ("space.nuvio.webos 1042").
  return String(identifier).trim().split(/\s+/)[0];
}

export async function hasHomebrewChannel({ platform = Platform, luna = WebOsLunaService } = {}) {
  if (!platform.isWebOS() || !luna.isAvailable()) {
    return false;
  }
  try {
    const result = await luna.request(HOMEBREW_SERVICE, {
      method: "getConfiguration",
      timeoutMs: DETECT_TIMEOUT_MS
    });
    return result?.returnValue !== false;
  } catch (_) {
    return false;
  }
}

export async function resolveHomebrewInstaller(
  update,
  { platform = Platform, luna = WebOsLunaService, appId = getAppId() } = {}
) {
  const ipk = update?.webosPackage;
  if (!ipk || appId !== APP_ID) {
    return null;
  }
  if (!(await hasHomebrewChannel({ platform, luna }))) {
    return null;
  }

  return {
    install: (onProgress) => installPackage(ipk, { luna, onProgress })
  };
}

function installPackage(ipk, { luna, onProgress }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = 0;
    let subscription = null;
    const cancelSubscription = () => {
      try {
        subscription?.cancel?.();
      } catch (_) {
        // The install service already ended the subscription.
      }
    };
    const settle = (callback, value) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      cancelSubscription();
      callback(value);
    };
    const restartTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () => settle(reject, new Error("Homebrew Channel stopped responding")),
        INSTALL_IDLE_TIMEOUT_MS
      );
    };

    restartTimer();
    try {
      subscription = luna.subscribe(HOMEBREW_SERVICE, {
        method: "install",
        parameters: { id: APP_ID, ipkUrl: ipk.url, ipkHash: ipk.sha256 },
        // An install must never be repeated behind the user's back.
        resubscribe: false,
        onSuccess: (message) => {
          if (settled) {
            return;
          }
          if (message?.finished) {
            settle(resolve);
            return;
          }
          restartTimer();
          const progress = Number(message?.progress);
          onProgress?.({
            installing: /^install/i.test(String(message?.statusText || "")),
            percent: Number.isFinite(progress) ? Math.round(progress) : null
          });
        },
        onFailure: (error) =>
          settle(reject, new Error(String(error?.errorText || "Homebrew Channel install failed")))
      });
      // A fake or very fast service can answer before subscribe() returns the handle.
      if (settled) {
        cancelSubscription();
      }
    } catch (error) {
      settle(reject, error);
    }
  });
}
