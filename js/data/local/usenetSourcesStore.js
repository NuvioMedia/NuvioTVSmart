import { LocalStore } from "../../core/storage/localStore.js";
import { ProfileManager } from "../../core/profile/profileManager.js";
import { isValidUserAgent, NUVIO_USER_AGENT } from "./usenetSettingsStore.js";
import { normalizeStreamRankingSettings } from "../../core/streams/streamRanking.js";

export const USENET_SOURCES_KEY = "usenetSources";
export const DEFAULT_API_PATH = "/api";
export const DEFAULT_USENET_ADDON_NAME_FORMAT = "{indexer.name}";
export const USENET_PRIORITIES = [1, 2, 3, 4, 5];
export const DEFAULT_MOVIE_CATEGORIES = "2000";
export const DEFAULT_TV_CATEGORIES = "5000";
export const USENET_INDEXER_DEFAULT_TIMEOUT_SECONDS = 25;
export const USENET_INDEXER_TIMEOUT_CHOICES = [5, 10, 15, 20, 30, 45, 60, 90];
export const USENET_INDEXER_RESULT_CHOICES = [100, 200, 500, 1000];
export const USENET_UNLIMITED_RESULTS = 0;
export const USENET_MAX_LISTED_RESULTS = 500;
export const USENET_DEFAULT_INDEXER_RESULTS = 200;
export const USENET_MAX_INDEXER_RESULTS = 1000;
export const USENET_AUTO_INDEXER_RESULTS = 0;

export const USENET_SEARCH_MODES = ["AUTO", "FORCED_QUERY", "BOTH"];
export const USENET_SORTS = ["QUALITY", "LARGEST", "SMALLEST", "NEWEST", "INDEXER"];

export const USENET_SOURCE_DEFAULTS = Object.freeze({
  enabled: false,
  firstUseAccepted: false,
  providers: [],
  indexers: [],
  sort: "QUALITY",
  minResolution: 0,
  maxSizeGb: 0,
  maxAgeDays: 0,
  maxResults: 50,
  indexerResultsLimit: USENET_AUTO_INDEXER_RESULTS,
  excludeLowQuality: true,
  excludeFullDisc: false,
  indexerFallback: false,
  hideDuplicates: false,
  showReleaseNames: true,
  useStreamFormatter: false,
  availableFirst: false,
  progressiveResults: false,
  addonsAbove: null,
  preferredAudioLanguage: null,
  preferredSubtitleLanguage: null,
  audioLanguageFilters: null,
  subtitleLanguageFilters: null,
  categoryFilters: {},
  sortPriority: null,
  ranking: { preset: "ORIGINAL", custom: null, preferredLanguage: "" },
  smallestFirst: false,
  oldestFirst: false,
  addonNameFormat: DEFAULT_USENET_ADDON_NAME_FORMAT,
  customAddonName: ""
});

function activeProfileId(profileId = null) {
  return String(profileId ?? ProfileManager.getActiveProfileId() ?? "1").trim() || "1";
}

function randomId(prefix = "id") {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch (_) {}
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizePriority(value) {
  const number = Number(value);
  return USENET_PRIORITIES.includes(number) ? number : 1;
}

export function normalizeCategories(value = "") {
  return String(value || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part, index, all) => all.indexOf(part) === index)
    .join(",");
}

export function isValidCategories(value = "") {
  const parts = String(value || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length <= 32 && parts.every((part) => /^\d{1,7}$/.test(part));
}

function encodeUrlComponent(value = "") {
  return encodeURIComponent(String(value)).replace(/%20/g, "%20");
}

export function normalizeUsenetProvider(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  return {
    id: String(source.id || randomId("provider")),
    name: String(source.name || "").trim(),
    host: String(source.host || "").trim(),
    port: Number.isFinite(Number(source.port)) ? Math.trunc(Number(source.port)) : 563,
    tls: source.tls !== false,
    username: String(source.username || ""),
    password: String(source.password || ""),
    connections: Number.isFinite(Number(source.connections))
      ? Math.max(1, Math.min(4096, Math.trunc(Number(source.connections))))
      : 20,
    enabled: source.enabled !== false,
    priority: normalizePriority(source.priority)
  };
}

export function usenetProviderServerUrl(provider = {}) {
  const item = normalizeUsenetProvider(provider);
  const host =
    item.host.includes(":") && !item.host.startsWith("[")
      ? `[${item.host.replace(/^\[|\]$/g, "")}]`
      : item.host;
  const credentials =
    item.username || item.password
      ? `${encodeUrlComponent(item.username)}:${encodeUrlComponent(item.password)}@`
      : "";
  return `${item.tls ? "nntps" : "nntp"}://${credentials}${host}:${item.port}/${item.connections}?priority=${item.priority}`;
}

export function validateUsenetProvider(provider = {}) {
  const item = normalizeUsenetProvider(provider);
  if (!item.name || !item.host) throw new Error("Name and server host are required");
  if (
    !(item.port >= 1 && item.port <= 65535) ||
    !(item.connections >= 1 && item.connections <= 4096)
  ) {
    throw new Error("Invalid port or connection limit");
  }
  if (!USENET_PRIORITIES.includes(item.priority)) throw new Error("Invalid priority");
  if (/[\s/@?#]/.test(item.host)) throw new Error("Enter a server host without a URL or port");
  if (item.username.includes(":") || /[\r\n\0]/.test(item.username + item.password)) {
    throw new Error("Invalid provider credentials");
  }
  try {
    new URL(usenetProviderServerUrl(item));
  } catch (error) {
    throw new Error("Invalid provider host", { cause: error });
  }
  return item;
}

export function normalizeUsenetIndexer(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const fetchResultsLimit =
    source.fetchResultsLimit == null || source.fetchResultsLimit === ""
      ? null
      : Math.max(
          0,
          Math.min(USENET_MAX_INDEXER_RESULTS, Math.trunc(Number(source.fetchResultsLimit) || 0))
        );
  const timeoutSeconds =
    source.timeoutSeconds == null || source.timeoutSeconds === ""
      ? null
      : Math.max(1, Math.min(120, Math.trunc(Number(source.timeoutSeconds) || 0)) || 25);
  const searchMode = USENET_SEARCH_MODES.includes(String(source.searchMode || "").toUpperCase())
    ? String(source.searchMode).toUpperCase()
    : "AUTO";
  return {
    id: String(source.id || randomId("indexer")),
    name: String(source.name || "").trim(),
    apiUrl: String(source.apiUrl || "").trim(),
    apiKey: String(source.apiKey || "").trim(),
    enabled: source.enabled !== false,
    priority: normalizePriority(source.priority),
    apiPath: String(source.apiPath ?? "").trim(),
    fetchResultsLimit,
    searchMode,
    strictTitleMatching: Boolean(source.strictTitleMatching),
    rejectConflictingIds: source.rejectConflictingIds !== false,
    searchUserAgent: String(source.searchUserAgent || "").trim(),
    downloadUserAgent: String(source.downloadUserAgent || "").trim(),
    movieCategories: normalizeCategories(source.movieCategories),
    tvCategories: normalizeCategories(source.tvCategories),
    timeoutSeconds
  };
}

export function usenetIndexerCategories(indexer, series = false) {
  const explicit = normalizeCategories(series ? indexer?.tvCategories : indexer?.movieCategories);
  if (explicit) return explicit;
  return series ? DEFAULT_TV_CATEGORIES : DEFAULT_MOVIE_CATEGORIES;
}

export function usenetIndexerEndpointUrl(indexer = {}) {
  const item =
    typeof indexer.endpointUrl === "function" ? indexer : normalizeUsenetIndexer(indexer);
  let url;
  try {
    url = new URL(item.apiUrl);
  } catch (_) {
    return null;
  }
  const path = String(item.apiPath || "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  if (!path) return url;
  const segments = path.split("/");
  const current = url.pathname.split("/").filter(Boolean);
  const tail = current.slice(-segments.length);
  if (tail.length === segments.length && tail.every((part, index) => part === segments[index])) {
    return url;
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/${path}`;
  return url;
}

export function usenetIndexerEndpoint(indexer = {}) {
  const item = normalizeUsenetIndexer(indexer);
  if (!String(item.apiPath || "").trim()) return item.apiUrl;
  return usenetIndexerEndpointUrl(item)?.toString() || item.apiUrl;
}

export function validateUsenetIndexer(indexer = {}) {
  const item = normalizeUsenetIndexer(indexer);
  const url = usenetIndexerEndpointUrl(item);
  if (!item.name || !url || !/^https?:$/.test(url.protocol)) {
    throw new Error("A name and valid HTTP(S) API URL are required");
  }
  if (!USENET_PRIORITIES.includes(item.priority)) throw new Error("Invalid priority");
  if (
    item.fetchResultsLimit != null &&
    !(item.fetchResultsLimit >= 0 && item.fetchResultsLimit <= USENET_MAX_INDEXER_RESULTS)
  ) {
    throw new Error("Invalid fetch limit");
  }
  if (
    /[?#\\\s]/.test(item.apiPath) ||
    item.apiPath.split("/").some((part) => part === "." || part === "..")
  ) {
    throw new Error("Enter an API path such as /api");
  }
  if (url.username || url.password || url.hash) {
    throw new Error("Use an API URL without user credentials or a fragment");
  }
  if (
    !isValidUserAgent(item.searchUserAgent.trim()) ||
    !isValidUserAgent(item.downloadUserAgent.trim())
  ) {
    throw new Error("Invalid User-Agent");
  }
  if (!isValidCategories(item.movieCategories) || !isValidCategories(item.tvCategories)) {
    throw new Error("Enter category numbers separated by commas");
  }
  if (item.timeoutSeconds != null && !(item.timeoutSeconds >= 1 && item.timeoutSeconds <= 120)) {
    throw new Error("Invalid timeout");
  }
  return item;
}

export function usenetIndexerSearchAgent(indexer, globalAgent = NUVIO_USER_AGENT) {
  return String(indexer?.searchUserAgent || "").trim() || globalAgent;
}

export function usenetIndexerDownloadAgent(indexer, globalAgent = NUVIO_USER_AGENT) {
  return String(indexer?.downloadUserAgent || "").trim() || globalAgent;
}

export function normalizeUsenetSourceConfiguration(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const providers = (Array.isArray(source.providers) ? source.providers : [])
    .map(normalizeUsenetProvider)
    .sort((left, right) => left.priority - right.priority);
  const indexers = (Array.isArray(source.indexers) ? source.indexers : [])
    .map(normalizeUsenetIndexer)
    .sort((left, right) => left.priority - right.priority);
  const maxResultsNumber = Number(source.maxResults);
  const maxResults =
    maxResultsNumber === USENET_UNLIMITED_RESULTS
      ? 0
      : Math.max(1, Math.min(USENET_MAX_LISTED_RESULTS, Math.trunc(maxResultsNumber) || 50));
  const indexerResultsNumber = Math.trunc(Number(source.indexerResultsLimit));
  const indexerResultsLimit =
    indexerResultsNumber >= USENET_AUTO_INDEXER_RESULTS &&
    indexerResultsNumber <= USENET_MAX_INDEXER_RESULTS
      ? indexerResultsNumber
      : USENET_AUTO_INDEXER_RESULTS;
  const categoryFilters = {};
  if (source.categoryFilters && typeof source.categoryFilters === "object") {
    Object.entries(source.categoryFilters).forEach(([key, rules]) => {
      categoryFilters[key] = normalizeFilterRules(rules);
    });
  }
  const addonsAbove = Array.isArray(source.addonsAbove)
    ? source.addonsAbove.map(String).filter(Boolean)
    : null;
  return {
    ...USENET_SOURCE_DEFAULTS,
    ...source,
    enabled: Boolean(source.enabled),
    firstUseAccepted: Boolean(source.firstUseAccepted),
    providers,
    indexers,
    sort: USENET_SORTS.includes(String(source.sort || "").toUpperCase())
      ? String(source.sort).toUpperCase()
      : "QUALITY",
    minResolution: [0, 480, 720, 1080, 2160].includes(Number(source.minResolution))
      ? Number(source.minResolution)
      : 0,
    maxSizeGb: Math.max(0, Math.min(1000, Math.trunc(Number(source.maxSizeGb) || 0))),
    maxAgeDays: Math.max(0, Math.min(10000, Math.trunc(Number(source.maxAgeDays) || 0))),
    maxResults,
    indexerResultsLimit,
    excludeLowQuality: source.excludeLowQuality !== false,
    excludeFullDisc: Boolean(source.excludeFullDisc),
    indexerFallback: Boolean(source.indexerFallback),
    hideDuplicates: Boolean(source.hideDuplicates),
    showReleaseNames: source.showReleaseNames !== false,
    useStreamFormatter: Boolean(source.useStreamFormatter),
    availableFirst: Boolean(source.availableFirst),
    progressiveResults: Boolean(source.progressiveResults),
    addonsAbove,
    preferredAudioLanguage: source.preferredAudioLanguage || null,
    preferredSubtitleLanguage: source.preferredSubtitleLanguage || null,
    audioLanguageFilters: source.audioLanguageFilters
      ? normalizeFilterRules(source.audioLanguageFilters)
      : null,
    subtitleLanguageFilters: source.subtitleLanguageFilters
      ? normalizeFilterRules(source.subtitleLanguageFilters)
      : null,
    categoryFilters,
    sortPriority: Array.isArray(source.sortPriority) ? source.sortPriority.map(String) : null,
    ranking: normalizeStreamRankingSettings(source.ranking),
    smallestFirst: Boolean(source.smallestFirst),
    oldestFirst: Boolean(source.oldestFirst),
    addonNameFormat: normalizeUsenetAddonNameFormat(source.addonNameFormat),
    customAddonName: String(source.customAddonName || "").trim()
  };
}

export function normalizeFilterRules(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const list = (items) =>
    Array.isArray(items)
      ? items
          .map((item) => String(item))
          .filter((item, index, all) => item && all.indexOf(item) === index)
      : [];
  return {
    required: list(source.required),
    excluded: list(source.excluded),
    included: list(source.included),
    preferred: list(source.preferred),
    sortEnabled: source.sortEnabled !== false
  };
}

export function normalizeUsenetAddonNameFormat(value = "") {
  return String(value || "").trim() || DEFAULT_USENET_ADDON_NAME_FORMAT;
}

export function formatUsenetAddonName(format, customName = "", indexer = {}) {
  const template = normalizeUsenetAddonNameFormat(format);
  const name = indexer.name || customName;
  const replacements = {
    "{indexer}": customName,
    "{indexer.customName}": customName,
    "{indexer.name}": name,
    "{indexer.aggregator}": indexer.aggregator || "",
    "{indexer.host}": indexer.host || "",
    "{indexer.url}": indexer.url || "",
    "{indexer.tagline}": indexer.tagline || ""
  };
  const result = template
    .replace(/\{indexer(?:\.[a-zA-Z]+)?\}/g, (token) =>
      Object.prototype.hasOwnProperty.call(replacements, token) ? replacements[token] : token
    )
    .trim();
  return result || name;
}

export function usenetSourceIsReady(config = {}) {
  return Boolean(
    config?.enabled &&
    (config.providers || []).some((provider) => provider.enabled) &&
    (config.indexers || []).some((indexer) => indexer.enabled)
  );
}

export function usenetSourceIsConfigured(config = {}) {
  return Boolean(
    Array.isArray(config?.providers) &&
    config.providers.length &&
    Array.isArray(config?.indexers) &&
    config.indexers.length
  );
}

export function usenetResultLimit(config = {}) {
  const max = Number(config?.maxResults);
  return max === USENET_UNLIMITED_RESULTS || !Number.isFinite(max)
    ? Number.MAX_SAFE_INTEGER
    : Math.max(0, Math.trunc(max));
}

export function usenetIndexerResultsLimit(config = {}, indexer = {}) {
  if (indexer?.fetchResultsLimit != null) return indexer.fetchResultsLimit;
  const limit = Number(config?.indexerResultsLimit);
  if (limit >= 1 && limit <= USENET_MAX_INDEXER_RESULTS) return limit;
  const max = Number(config?.maxResults);
  if (max === USENET_UNLIMITED_RESULTS) return USENET_MAX_INDEXER_RESULTS;
  return Math.max(USENET_DEFAULT_INDEXER_RESULTS, max || 0);
}

export function usenetServers(config = {}) {
  return (config.providers || [])
    .filter((provider) => provider.enabled)
    .map(usenetProviderServerUrl);
}

export function readAllUsenetSources() {
  const stored = LocalStore.get(USENET_SOURCES_KEY, {});
  return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
}

export const UsenetSourcesStore = {
  getForProfile(profileId = null) {
    const id = activeProfileId(profileId);
    return normalizeUsenetSourceConfiguration(readAllUsenetSources()[id] || {});
  },

  get() {
    return this.getForProfile();
  },

  setForProfile(profileId, configuration) {
    const id = activeProfileId(profileId);
    const normalized = normalizeUsenetSourceConfiguration(configuration);
    const all = { ...readAllUsenetSources(), [id]: normalized };
    LocalStore.set(USENET_SOURCES_KEY, all);
    return normalized;
  },

  set(configuration, options = {}) {
    return this.setForProfile(options.profileId ?? null, configuration, options);
  },

  updateForProfile(profileId, updater) {
    const current = this.getForProfile(profileId);
    const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
    return this.setForProfile(profileId, next);
  },

  update(updater, profileId = null) {
    return this.updateForProfile(profileId, updater);
  },

  removeProfile(profileId) {
    const id = activeProfileId(profileId);
    const all = { ...readAllUsenetSources() };
    delete all[id];
    LocalStore.set(USENET_SOURCES_KEY, all);
  },

  replaceProvider(provider, profileId = null) {
    const saved = validateUsenetProvider(provider);
    return this.updateForProfile(profileId, (config) => ({
      ...config,
      providers: config.providers.some((entry) => entry.id === saved.id)
        ? config.providers.map((entry) => (entry.id === saved.id ? saved : entry))
        : [...config.providers, saved]
    }));
  },

  removeProvider(providerId, profileId = null) {
    return this.updateForProfile(profileId, (config) => ({
      ...config,
      providers: config.providers.filter((provider) => provider.id !== providerId)
    }));
  },

  replaceIndexer(indexer, profileId = null) {
    const saved = validateUsenetIndexer(indexer);
    return this.updateForProfile(profileId, (config) => ({
      ...config,
      indexers: config.indexers.some((entry) => entry.id === saved.id)
        ? config.indexers.map((entry) => (entry.id === saved.id ? saved : entry))
        : [...config.indexers, saved]
    }));
  },

  removeIndexer(indexerId, profileId = null) {
    return this.updateForProfile(profileId, (config) => ({
      ...config,
      indexers: config.indexers.filter((indexer) => indexer.id !== indexerId),
      categoryFilters: Object.fromEntries(
        Object.entries(config.categoryFilters || {}).filter(([key]) => key !== "INDEXER")
      )
    }));
  }
};
