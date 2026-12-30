import { vidaaAdapter } from "./adapters/vidaaAdapter.js";
import { vegaAdapter } from "./adapters/vegaAdapter.js";
import { xboxAdapter } from "./adapters/xboxAdapter.js";
import { browserAdapter } from "./adapters/browserAdapter.js";
import { webosAdapter } from "./adapters/webosAdapter.js";
import { tizenAdapter } from "./adapters/tizenAdapter.js";

const ADAPTERS = {
  vidaa: vidaaAdapter,
  vega: vegaAdapter,
  xbox: xboxAdapter,
  browser: browserAdapter,
  webos: webosAdapter,
  tizen: tizenAdapter
};

const TV_PLATFORMS = new Set(["tizen", "vega", "vidaa", "webos", "xbox"]);

let cachedWebOsMajorVersion = null;

function parseWebOsMajorVersion() {
  const candidates = [
    String(globalThis.PalmSystem?.deviceInfo || ""),
    String(globalThis.webOSSystem?.deviceInfo || ""),
    String(globalThis.navigator?.userAgent || "")
  ].filter(Boolean);

  const patterns = [
    { regex: /web0s\.tv[\s/-]?(\d{1,2})/i, isChromium: false },
    { regex: /webos\.tv[\s/-]?(\d{1,2})/i, isChromium: false },
    { regex: /web0s[\s/-]?(\d{1,2})/i, isChromium: false },
    { regex: /webos[\s/-]?(\d{1,2})/i, isChromium: false },
    { regex: /chromium\/(\d{2,3})/i, isChromium: true },
    { regex: /chrome\/(\d{2,3})/i, isChromium: true }
  ];

  for (const candidate of candidates) {
    for (const { regex, isChromium } of patterns) {
      const match = candidate.match(regex);
      if (!match) {
        continue;
      }
      const value = Number(match[1] || 0);
      if (!Number.isFinite(value) || value <= 0) {
        continue;
      }
      if (isChromium) {
        if (value <= 38) return 3;
        if (value <= 53) return 4;
        if (value <= 68) return 5;
        if (value <= 79) return 6;
        if (value <= 87) return 22;
        if (value <= 94) return 23;
        if (value <= 108) return 24;
        return 25;
      }
      return value;
    }
  }
  return 0;
}

function detectPlatformName() {
  const override = String(globalThis.__NUVIO_PLATFORM__ || "")
    .trim()
    .toLowerCase();
  if (override && ADAPTERS[override]) {
    return override;
  }
  const searchParams = String(globalThis.location?.search || "").toLowerCase();
  if (searchParams.includes("wrapper=tizen")) {
    return "tizen";
  }
  const userAgent = String(globalThis.navigator?.userAgent || "").toLowerCase();
  if (globalThis.webOS || globalThis.PalmSystem || globalThis.webOSSystem) {
    return "webos";
  }
  if (userAgent.includes("webos") || userAgent.includes("web0s")) {
    return "webos";
  }
  const webapis = globalThis.webapis || {};
  if (
    globalThis.tizen ||
    globalThis.avplay ||
    webapis.avplay ||
    webapis.avPlay ||
    webapis.productinfo ||
    userAgent.includes("tizen")
  ) {
    return "tizen";
  }
  return "browser";
}

function getAdapter() {
  if (!Platform.current) {
    Platform.current = ADAPTERS[detectPlatformName()];
  }
  return Platform.current;
}

export const Platform = {
  current: null,

  init() {
    const adapter = getAdapter();
    adapter.init?.();
    return adapter;
  },

  getName() {
    return getAdapter().name;
  },

  isWebOS() {
    return this.getName() === "webos";
  },

  getWebOsMajorVersion() {
    if (!this.isWebOS()) {
      return 0;
    }
    // PalmSystem.deviceInfo is a native bridge call (~6 ms on a G5) and the
    // firmware cannot change while the app runs.
    if (cachedWebOsMajorVersion === null) {
      cachedWebOsMajorVersion = parseWebOsMajorVersion();
    }
    return cachedWebOsMajorVersion;
  },

  isTizen() {
    return this.getName() === "tizen";
  },

  isVidaa() {
    return this.getName() === "vidaa";
  },

  isXbox() {
    return this.getName() === "xbox";
  },

  isBrowser() {
    return this.getName() === "browser";
  },

  // Use it for whatever does not depend on one TV platform in particular.
  isTv() {
    return TV_PLATFORMS.has(this.getName());
  },

  exitApp() {
    if (globalThis.document && typeof globalThis.CustomEvent === "function") {
      const beforeExitEvent = new CustomEvent("nuvio:beforeExitApp", {
        cancelable: true
      });
      globalThis.document.dispatchEvent(beforeExitEvent);
      if (beforeExitEvent.defaultPrevented) {
        return false;
      }
    }
    return getAdapter().exitApp();
  },

  isBackEvent(event) {
    return getAdapter().isBackEvent(event);
  },

  normalizeKey(event) {
    return getAdapter().normalizeKey(event);
  },

  handleTextInputKey(event, options) {
    return getAdapter().handleTextInputKey?.(event, options) ?? false;
  },

  getDeviceLabel() {
    return getAdapter().getDeviceLabel();
  },

  getCapabilities() {
    return getAdapter().getCapabilities();
  },

  prepareVideoElement(videoElement) {
    return getAdapter().prepareVideoElement?.(videoElement);
  }
};
