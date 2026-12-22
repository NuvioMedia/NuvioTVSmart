import { NUVIO_USER_AGENT } from "../../core/network/nuvioClientHeaders.js";
import { LocalStore } from "../../core/storage/localStore.js";
import {
  getDeviceMemoryGb,
  isLowMemoryDevice
} from "../../platform/tvPerformancePolicy.js";

export { NUVIO_USER_AGENT };
const KEY = "usenetPerformance";

export const USENET_PERFORMANCE_PROFILES = ["low-memory", "balanced", "throughput"];

export const USENET_CONFIGURATION_DEFAULTS = Object.freeze({
  profile: "balanced",
  readAhead: 0,
  maxConnections: 0,
  prewarmOnLaunch: false,
  fastMkvStartup: true,
  fastNzbFetch: true,
  prefetchResults: false,
  cacheNzb: true,
  allowPrivateNetwork: false,
  holeFilling: false,
  maxMissingArticles: 5,
  maxConsecutiveMissing: 2,
  fallbackEnabled: false,
  fallbackMaxAttempts: 5,
  searchUserAgent: "",
  downloadUserAgent: ""
});

export function isValidUserAgent(value = "") {
  const text = String(value);
  return text.length <= 256 && Array.from(text).every((char) => {
    const code = char.charCodeAt(0);
    return code >= 0x20 && code <= 0x7e;
  });
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.trunc(number))) : fallback;
}

export function defaultUsenetProfile() {
  return isLowMemoryDevice(getDeviceMemoryGb()) ? "low-memory" : "balanced";
}

export function normalizeUsenetConfiguration(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const profile = USENET_PERFORMANCE_PROFILES.includes(source.profile)
    ? source.profile
    : defaultUsenetProfile();
  const maxMissingArticles = clampInt(
    source.maxMissingArticles,
    1,
    50,
    USENET_CONFIGURATION_DEFAULTS.maxMissingArticles
  );
  const customAgent = (raw) => {
    const text = String(raw || "").trim();
    return text && text !== NUVIO_USER_AGENT && isValidUserAgent(text) ? text : "";
  };
  return {
    profile,
    readAhead: clampInt(source.readAhead, 0, 512, 0),
    maxConnections: clampInt(source.maxConnections, 0, 4096, 0),
    prewarmOnLaunch: Boolean(source.prewarmOnLaunch),
    fastMkvStartup: source.fastMkvStartup !== false,
    fastNzbFetch: source.fastNzbFetch !== false,
    prefetchResults: Boolean(source.prefetchResults),
    cacheNzb: source.cacheNzb !== false,
    allowPrivateNetwork: Boolean(source.allowPrivateNetwork),
    holeFilling: Boolean(source.holeFilling),
    maxMissingArticles,
    maxConsecutiveMissing: clampInt(
      source.maxConsecutiveMissing,
      1,
      Math.min(10, maxMissingArticles),
      Math.min(2, maxMissingArticles)
    ),
    fallbackEnabled: Boolean(source.fallbackEnabled),
    fallbackMaxAttempts: clampInt(source.fallbackMaxAttempts, 1, 50, 5),
    searchUserAgent: customAgent(source.searchUserAgent),
    downloadUserAgent: customAgent(source.downloadUserAgent)
  };
}

function withAgentDefaults(configuration) {
  const config = normalizeUsenetConfiguration(configuration);
  return {
    ...config,
    searchAgent: config.searchUserAgent || NUVIO_USER_AGENT,
    downloadAgent: config.downloadUserAgent || NUVIO_USER_AGENT
  };
}

function readRaw() {
  const stored = LocalStore.get(KEY, null);
  return stored && typeof stored === "object" ? stored : {};
}

export const UsenetSettingsStore = {
  get() {
    const raw = readRaw();
    let profile = raw.profile;
    // One-time migration: a low-RAM TV that never chose a profile moves off balanced.
    if (isLowMemoryDevice(getDeviceMemoryGb()) && raw.lowRamProfileMigrated !== true) {
      const migrated = { ...raw, lowRamProfileMigrated: true };
      if (!profile || profile === "balanced") migrated.profile = "low-memory";
      LocalStore.set(KEY, migrated);
      profile = migrated.profile;
    }
    return withAgentDefaults({ ...raw, profile });
  },

  set(configuration = {}) {
    const next = normalizeUsenetConfiguration(configuration);
    const raw = readRaw();
    LocalStore.set(KEY, {
      ...raw,
      ...next,
      lowRamProfileMigrated: true,
      userAgent: undefined
    });
    return withAgentDefaults(next);
  },

  setPartial(partial = {}) {
    return this.set({ ...this.get(), ...partial });
  }
};

export function usenetSearchAgent(settings = UsenetSettingsStore.get()) {
  return settings.searchAgent || NUVIO_USER_AGENT;
}

export function usenetDownloadAgent(settings = UsenetSettingsStore.get()) {
  return settings.downloadAgent || NUVIO_USER_AGENT;
}
