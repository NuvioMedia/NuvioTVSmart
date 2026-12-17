import { LocalStore } from "../storage/localStore.js";

// Android TV UsenetSourceStats: how each indexer and provider did, kept per day
// for a month and in total, split by movies and shows. Sources are kept under
// their ids; nothing names a source or holds a key or credential.

const STORE_KEY = "usenetSourceStats";
const PERIOD_KEY = "usenetSourceStatsPeriod";
const CONTENT_KEY = "usenetSourceStatsContent";
export const USENET_STATS_DAYS = 30;
const SAVE_INTERVAL_MS = 5000;
export const OUTCOME_INTERVAL_MS = 12 * 3600 * 1000;
const RETENTION_MS = 180 * 24 * 3600 * 1000;
const MAX_SOURCES = 32;
const MAX_ATTRIBUTIONS = 4000;
const MAX_PROVIDER_LINKS = 64;
// Engine failure kinds a provider causes: articles it lacks or serves damaged.
export const PROVIDER_FAILURES = new Set(["missing-article", "hole-limit", "invalid-article"]);

export const StatsPeriod = {
  LAST_7_DAYS: "LAST_7_DAYS",
  LAST_30_DAYS: "LAST_30_DAYS",
  ALL_TIME: "ALL_TIME"
};
export const StatsContent = { ALL: "ALL", MOVIES: "MOVIES", SHOWS: "SHOWS" };
export const RequestOutcome = { ANSWERED: "ANSWERED", FAILED: "FAILED", LIMITED: "LIMITED" };
export const SearchOutcome = { ANSWERED: "ANSWERED", FAILED: "FAILED", PAUSED: "PAUSED" };

/** The same rule as a built-in search: every type but a movie is searched as a series. */
export function contentKindOf(type) {
  const value = String(type || "").trim();
  if (!value) return null;
  return value.toLowerCase() === "movie" ? "movie" : "show";
}

const EMPTY_INDEXER = {
  searches: 0,
  emptySearches: 0,
  failedSearches: 0,
  pausedSearches: 0,
  releases: 0,
  requests: 0,
  failedRequests: 0,
  limitedRequests: 0,
  answered: 0,
  responseMs: 0,
  grabs: 0,
  played: 0,
  unavailable: 0
};
const EMPTY_PROVIDER = {
  sessions: 0,
  failedOpens: 0,
  articles: 0,
  bytes: 0,
  missing: 0,
  errors: 0,
  ttfbMs: 0,
  ttfbSessions: 0
};

function plus(left, right) {
  const out = { ...left };
  Object.keys(right || {}).forEach((key) => {
    out[key] = (Number(out[key]) || 0) + (Number(right[key]) || 0);
  });
  return out;
}

function splitKey(kind) {
  return kind === "movie" ? "movie" : kind === "show" ? "show" : "other";
}

function updateSplit(split = {}, kind, empty, change) {
  const key = splitKey(kind);
  return { ...split, [key]: change({ ...empty, ...(split[key] || {}) }) };
}

function selectSplit(split = {}, content) {
  if (content === StatsContent.MOVIES) return split.movie || null;
  if (content === StatsContent.SHOWS) return split.show || null;
  const parts = [split.movie, split.show, split.other].filter(Boolean);
  return parts.length ? parts.reduce(plus) : null;
}

/** Which account a server is: its address and username, never its password. */
export function providerAccount(serverUrl) {
  try {
    const url = new URL(String(serverUrl || ""));
    const host = url.hostname.toLowerCase();
    if (!host) return null;
    const port = url.port ? Number(url.port) : url.protocol === "nntps:" ? 563 : 119;
    let user = url.username || "";
    try {
      user = decodeURIComponent(user.replace(/\+/g, "%2B"));
    } catch (_) {
      // Keep the raw username.
    }
    return `${host}:${port}\n${user}`;
  } catch (_) {
    return null;
  }
}

function boundedMap(limit) {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      map.delete(key);
      map.set(key, value);
      while (map.size > limit) map.delete(map.keys().next().value);
    }
  };
}

export function createUsenetSourceStats({
  storage = {
    load: () => LocalStore.get(STORE_KEY, null),
    save: (value) => LocalStore.set(STORE_KEY, value),
    clear: () => LocalStore.remove(STORE_KEY),
    loadPreference: (key) => LocalStore.get(key, null),
    savePreference: (key, value) => LocalStore.set(key, value)
  },
  now = () => Date.now(),
  timezoneOffsetMinutes = () => new Date().getTimezoneOffset()
} = {}) {
  let records = null;
  let dirty = false;
  let savedAt = -Infinity;
  let revision = 0;
  const listeners = new Set();
  const attributions = boundedMap(MAX_ATTRIBUTIONS);
  const providerIds = boundedMap(MAX_PROVIDER_LINKS);
  const accountIds = boundedMap(MAX_PROVIDER_LINKS);

  const today = () => Math.floor((now() - timezoneOffsetMinutes() * 60000) / 86400000);

  function load() {
    if (records) return records;
    const stored = storage.load();
    records = {
      indexers: stored && typeof stored.indexers === "object" ? { ...stored.indexers } : {},
      providers: stored && typeof stored.providers === "object" ? { ...stored.providers } : {}
    };
    return records;
  }

  function changed() {
    revision += 1;
    dirty = true;
    if (now() - savedAt >= SAVE_INTERVAL_MS) save();
    listeners.forEach((listener) => {
      try {
        listener(revision);
      } catch (_) {
        // A settings screen that went away must not stop counting.
      }
    });
  }

  function prune(map, at, firstDay) {
    Object.keys(map).forEach((key) => {
      if (at - Number(map[key].touchedAt || 0) > RETENTION_MS) delete map[key];
    });
    const keys = Object.keys(map).sort((a, b) => map[a].touchedAt - map[b].touchedAt);
    while (keys.length > MAX_SOURCES) delete map[keys.shift()];
    Object.keys(map).forEach((key) => {
      const days = map[key].days || {};
      Object.keys(days).forEach((day) => {
        if (Number(day) < firstDay) delete days[day];
      });
    });
  }

  function save() {
    const at = now();
    const current = load();
    const firstDay = today() - USENET_STATS_DAYS + 1;
    prune(current.indexers, at, firstDay);
    prune(current.providers, at, firstDay);
    dirty = false;
    savedAt = at;
    storage.save({ indexers: current.indexers, providers: current.providers });
  }

  function add(map, key, kind, empty, change) {
    const at = now();
    const day = String(today());
    const old = map[key] || { since: at, touchedAt: at, total: {}, days: {} };
    const days = { ...(old.days || {}) };
    days[day] = updateSplit(days[day], kind, empty, change);
    map[key] = { ...old, touchedAt: at, total: updateSplit(old.total, kind, empty, change), days };
  }

  function countIndexer(key, kind, change) {
    if (!key) return;
    add(load().indexers, String(key), kind, EMPTY_INDEXER, change);
    changed();
  }

  function counts(record, period, content) {
    if (!record) return null;
    if (period === StatsPeriod.ALL_TIME) return selectSplit(record.total, content);
    const first = today() - (period === StatsPeriod.LAST_7_DAYS ? 7 : USENET_STATS_DAYS) + 1;
    const parts = Object.keys(record.days || {})
      .filter((day) => Number(day) >= first)
      .map((day) => selectSplit(record.days[day], content))
      .filter(Boolean);
    return parts.length ? parts.reduce(plus) : null;
  }

  function providerId(server) {
    if (!server) return null;
    return providerIds.get(server) || accountIds.get(providerAccount(server)) || null;
  }

  function outcome(nzbUrl, change) {
    const attribution = nzbUrl ? attributions.get(nzbUrl) : null;
    if (!attribution) return;
    // Player restarts and decoder switches show the first frame again.
    if (now() - attribution.outcomeAt < OUTCOME_INTERVAL_MS) return;
    attribution.outcomeAt = now();
    countIndexer(attribution.indexer, attribution.kind, change);
  }

  return {
    get revision() {
      return revision;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get period() {
      return storage.loadPreference(PERIOD_KEY) || StatsPeriod.LAST_30_DAYS;
    },
    get content() {
      return storage.loadPreference(CONTENT_KEY) || StatsContent.ALL;
    },
    setPeriod(period) {
      if (StatsPeriod[period]) storage.savePreference(PERIOD_KEY, period);
      changed();
    },
    setContent(content) {
      if (StatsContent[content]) storage.savePreference(CONTENT_KEY, content);
      changed();
    },
    indexerRequest(key, kind, result, elapsedMs = 0) {
      countIndexer(key, kind, (c) =>
        result === RequestOutcome.ANSWERED
          ? {
              ...c,
              requests: c.requests + 1,
              answered: c.answered + 1,
              responseMs: c.responseMs + Math.max(0, Number(elapsedMs) || 0)
            }
          : result === RequestOutcome.LIMITED
            ? { ...c, requests: c.requests + 1, limitedRequests: c.limitedRequests + 1 }
            : { ...c, requests: c.requests + 1, failedRequests: c.failedRequests + 1 }
      );
    },
    indexerSearch(key, kind, result, releases = 0) {
      const found = Math.max(0, Number(releases) || 0);
      countIndexer(key, kind, (c) =>
        result === SearchOutcome.ANSWERED
          ? {
              ...c,
              searches: c.searches + 1,
              releases: c.releases + found,
              emptySearches: c.emptySearches + (found <= 0 ? 1 : 0)
            }
          : result === SearchOutcome.PAUSED
            ? { ...c, searches: c.searches + 1, pausedSearches: c.pausedSearches + 1 }
            : { ...c, searches: c.searches + 1, failedSearches: c.failedSearches + 1 }
      );
    },
    /** The providers as configured, so engine reports, which name servers by URL, count for them. */
    knowProviders(providers = [], serverUrl = (provider) => provider?.serverUrl) {
      (Array.isArray(providers) ? providers : []).forEach((provider) => {
        const url = serverUrl(provider);
        if (!url || !provider?.id) return;
        providerIds.set(url, provider.id);
        const account = providerAccount(url);
        if (account) accountIds.set(account, provider.id);
      });
    },
    remember(nzbUrls = [], indexerKey, kind) {
      (Array.isArray(nzbUrls) ? nzbUrls : []).forEach((url) => {
        if (!url) return;
        const known = attributions.get(url);
        attributions.set(url, {
          indexer: indexerKey,
          kind,
          outcomeAt: known ? known.outcomeAt : -Infinity
        });
      });
    },
    grabbed(nzbUrl) {
      const attribution = nzbUrl ? attributions.get(nzbUrl) : null;
      if (attribution)
        countIndexer(attribution.indexer, attribution.kind, (c) => ({ ...c, grabs: c.grabs + 1 }));
    },
    played(nzbUrl) {
      outcome(nzbUrl, (c) => ({ ...c, played: c.played + 1 }));
    },
    unavailable(nzbUrl) {
      outcome(nzbUrl, (c) => ({ ...c, unavailable: c.unavailable + 1 }));
    },
    /**
     * What the engine reported for a session: per-server deltas named by the
     * session's server URLs. A refused open counts as a failed open only for
     * providers that lacked or broke an article.
     */
    providerSession(servers = [], kind, body = "", { refused = false, failure = null } = {}) {
      if (body == null || body === "") return;
      const providerFailure = refused && PROVIDER_FAILURES.has(failure);
      let parsed = null;
      try {
        parsed = typeof body === "string" ? JSON.parse(body) : body;
      } catch (_) {
        return;
      }
      const reports = Array.isArray(parsed?.providers) ? parsed.providers : null;
      if (!reports) return;
      const sessions = new Map();
      const serverList = Array.isArray(servers) ? servers : [];
      reports.forEach((report) => {
        const key = providerId(serverList[Number(report?.server)]);
        if (!key) return;
        const ttfb =
          Number(report.ttfbMs) > 0 && Number.isFinite(Number(report.ttfbMs))
            ? Math.round(Number(report.ttfbMs))
            : null;
        const counts = {
          articles: Math.max(0, Number(report.articles) || 0),
          bytes: Math.max(0, Number(report.bytes) || 0),
          missing: Math.max(0, Number(report.missing) || 0),
          errors: Math.max(0, Number(report.errors) || 0),
          ttfbMs: ttfb || 0,
          ttfbSessions: ttfb != null ? 1 : 0
        };
        if (refused && counts.articles + counts.missing + counts.errors === 0) return;
        const known = sessions.get(key);
        sessions.set(
          key,
          !known
            ? counts
            : known.ttfbSessions > 0
              ? plus(known, { ...counts, ttfbMs: 0, ttfbSessions: 0 })
              : plus(known, counts)
        );
      });
      if (!sessions.size) return;
      const map = load().providers;
      sessions.forEach((counts, key) => {
        const failedHere = providerFailure && counts.missing + counts.errors > 0;
        add(map, key, kind, EMPTY_PROVIDER, (c) =>
          plus(c, { ...counts, sessions: 1, failedOpens: failedHere ? 1 : 0 })
        );
      });
      changed();
    },
    indexer(key, period, content) {
      return counts(load().indexers[key], period, content);
    },
    indexerToday(key, content) {
      return selectSplit(load().indexers[key]?.days?.[String(today())], content);
    },
    indexerSince(key) {
      return load().indexers[key]?.since ?? null;
    },
    provider(key, period, content) {
      return counts(load().providers[key], period, content);
    },
    providerSince(key) {
      return load().providers[key]?.since ?? null;
    },
    reset() {
      records = { indexers: {}, providers: {} };
      dirty = false;
      storage.clear();
      revision += 1;
      listeners.forEach((listener) => listener(revision));
    },
    flush() {
      if (dirty) save();
    }
  };
}

export const UsenetSourceStats = createUsenetSourceStats();

/** Android IndexerCounts.searchYield: null without an answered search. */
export function searchYield(counts) {
  const answered = counts.searches - counts.failedSearches - counts.pausedSearches;
  if (answered <= 0) return null;
  const withResults = Math.min(answered, Math.max(0, answered - counts.emptySearches));
  return {
    percent: Math.round((withResults * 100) / answered),
    averageReleases: withResults === 0 ? 0 : Math.round(counts.releases / withResults)
  };
}

export function averageResponseMs(counts) {
  return counts.answered <= 0 ? null : Math.round(counts.responseMs / counts.answered);
}

/** The share of asked articles a provider had, to one decimal; errors left out. */
export function providerCompletion(counts) {
  const asked = counts.articles + counts.missing;
  if (asked <= 0) return null;
  return Math.round((counts.articles * 1000) / asked) / 10;
}

export function averageFirstByteMs(counts) {
  return counts.ttfbSessions <= 0 ? null : Math.round(counts.ttfbMs / counts.ttfbSessions);
}

/** One bar per source, largest first, as a share of the largest; empty with fewer than two or no counts. */
export function statsBars(sources = []) {
  const max = Math.max(0, ...sources.map((source) => Number(source.value) || 0));
  if (sources.length < 2 || max <= 0) return [];
  return [...sources]
    .sort(
      (a, b) =>
        b.value - a.value ||
        String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase())
    )
    .map((source) => ({ ...source, fraction: Math.max(0, source.value) / max }));
}
