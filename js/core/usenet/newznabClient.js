import { LocalStore } from "../storage/localStore.js";
import { ProfileManager } from "../profile/profileManager.js";
import { usenetIndexerSearchAgent } from "../../data/local/usenetSourcesStore.js";
import { usenetSearchAgent } from "../../data/local/usenetSettingsStore.js";
import {
  IndexerCooldownException,
  IndexerHttpException,
  NewznabAuthException,
  NewznabQuotaException,
  NewznabUnsupportedSearchException,
  isSearchRejection,
  normalizeCapabilities,
  parseUsenetCapabilities,
  parseUsenetReleases,
  usenetIsIdSearchUrl,
  usenetRequireSearchAnswer,
  usenetSearchUrlRequest,
  usenetThrowIfKnownError
} from "./newznabProtocol.js";
import { usenetFilterQueryResults, usenetMatchesRelease } from "./usenetRelease.js";
import { RequestOutcome, UsenetSourceStats } from "./usenetSourceStats.js";

const STATE_KEY = "usenetIndexerState";
const MAX_XML_BYTES = 4 * 1024 * 1024;
const CAPS_TTL_MS = 7 * 24 * 3600 * 1000;
const THROTTLE_MS = 60_000;
const MAX_THROTTLE_MS = 15 * 60_000;
const SEASON_TTL_MS = 2 * 3600_000;

function activeProfileId() {
  return String(ProfileManager.getActiveProfileId() || "1");
}

function readStates() {
  const all = LocalStore.get(STATE_KEY, {});
  const profileId = activeProfileId();
  return all && typeof all === "object" && all[profileId] && typeof all[profileId] === "object"
    ? { ...all[profileId] }
    : {};
}

function writeStates(states) {
  const all = LocalStore.get(STATE_KEY, {});
  const next = all && typeof all === "object" ? { ...all } : {};
  next[activeProfileId()] = states;
  LocalStore.set(STATE_KEY, next);
}

function stateFor(indexer) {
  const key = `${indexer.id}|${indexer.apiUrl}|${indexer.apiKey}`;
  return readStates()[key] || null;
}

function updateState(indexer, updater) {
  const key = `${indexer.id}|${indexer.apiUrl}|${indexer.apiKey}`;
  const states = readStates();
  const current = states[key] || {};
  states[key] = { ...current, ...updater(current) };
  writeStates(states);
  return states[key];
}

function withTimeoutSignal(timeoutMs) {
  if (typeof AbortController !== "function") {
    return { signal: null, cancel() {} };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cancel() {
      clearTimeout(timer);
    }
  };
}

async function fetchIndexerXml(
  indexer,
  url,
  { ignoreCooldown = false, kind = null, stats = null } = {}
) {
  const sourceStats = stats || UsenetSourceStats;
  const now = Date.now();
  const blockedUntil = Number(stateFor(indexer)?.blockedUntil || 0);
  if (!ignoreCooldown && blockedUntil > now) {
    throw new IndexerCooldownException(blockedUntil);
  }
  const timeoutMs = Math.max(1, Number(indexer.timeoutSeconds || 25)) * 1000;
  const timeout = withTimeoutSignal(timeoutMs);
  const startedAt = Date.now();
  const count = (outcome, elapsedMs = 0) =>
    sourceStats?.indexerRequest?.(indexer.id, kind, outcome, elapsedMs);
  let response;
  try {
    response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        "User-Agent": usenetIndexerSearchAgent(indexer, usenetSearchAgent()),
        "Cache-Control": "no-store"
      },
      cache: "no-store",
      signal: timeout.signal
    });
  } catch (error) {
    count(RequestOutcome.FAILED);
    updateState(indexer, () => ({ problem: "UNREACHABLE" }));
    throw new Error("Could not reach indexer", { cause: error });
  } finally {
    timeout.cancel();
  }
  const text = await response.text().catch(() => "");
  if (text.length > MAX_XML_BYTES) {
    count(RequestOutcome.FAILED);
    throw new Error("Indexer response is too large");
  }
  if (response.status === 429) {
    count(RequestOutcome.LIMITED);
    const retryAfter = Number(response.headers.get("Retry-After"));
    const wait = Math.min(
      MAX_THROTTLE_MS,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : THROTTLE_MS
    );
    updateState(indexer, () => ({
      blockedUntil: Math.max(Number(stateFor(indexer)?.blockedUntil || 0), Date.now() + wait)
    }));
    throw new IndexerCooldownException(Date.now() + wait);
  }
  if (response.status < 200 || response.status >= 300) {
    try {
      usenetThrowIfKnownError(text);
      if (response.status === 401 || response.status === 403) throw new NewznabAuthException();
      throw new IndexerHttpException(response.status);
    } catch (error) {
      count(
        error instanceof NewznabQuotaException ? RequestOutcome.LIMITED : RequestOutcome.FAILED
      );
      throw error;
    }
  }
  count(RequestOutcome.ANSWERED, Date.now() - startedAt);
  return text;
}

const seasonCache = new Map();

export class NewznabClient {
  constructor({ stats = null } = {}) {
    this.stats = stats;
  }

  async capabilities(indexer, live = false) {
    const state = stateFor(indexer);
    const cached = state?.caps;
    if (!live && cached?.server && Date.now() - Number(state.capsFetchedAt || 0) < CAPS_TTL_MS) {
      return normalizeCapabilities(cached);
    }
    if (!live && cached) {
      // still try to refresh in background, but use cache on error
    }
    const capsUrl = (() => {
      const base = new URL(indexer.apiUrl || "https://invalid.local");
      const path = String(indexer.apiPath || "")
        .trim()
        .replace(/^\/+|\/+$/g, "");
      if (path) {
        const segments = path.split("/");
        const current = base.pathname.split("/").filter(Boolean);
        if (
          !segments.every(
            (part, index) => current[current.length - segments.length + index] === part
          )
        ) {
          base.pathname = `${base.pathname.replace(/\/+$/, "")}/${path}`;
        }
      }
      base.searchParams.set("apikey", indexer.apiKey);
      base.searchParams.set("t", "caps");
      base.searchParams.set("o", "xml");
      return base;
    })();
    try {
      const xml = await fetchIndexerXml(indexer, capsUrl, {
        ignoreCooldown: live,
        stats: this.stats
      });
      const caps = parseUsenetCapabilities(xml);
      // LocalStore JSON-serializes objects, so keep Set-backed params as arrays.
      const cachedCaps = {
        ...caps,
        movieParams: Array.from(caps.movieParams || []),
        tvParams: Array.from(caps.tvParams || [])
      };
      updateState(indexer, () => ({ caps: cachedCaps, capsFetchedAt: Date.now(), problem: null }));
      return caps;
    } catch (error) {
      if (!live && cached) return normalizeCapabilities(cached);
      throw error;
    }
  }

  async verify(indexer) {
    await this.capabilities(indexer, true);
    const url = usenetSearchUrlRequest(
      indexer,
      {
        series: false,
        title: "test",
        imdbId: "tt0111161",
        year: 1994
      },
      await this.capabilities(indexer),
      0,
      false
    );
    const searchUrl =
      url ||
      (() => {
        const fallback = new URL(indexer.apiUrl);
        fallback.searchParams.set("apikey", indexer.apiKey);
        fallback.searchParams.set("t", "search");
        fallback.searchParams.set("o", "xml");
        fallback.searchParams.set("limit", "1");
        return fallback;
      })();
    searchUrl.searchParams.set("limit", "1");
    const xml = await fetchIndexerXml(indexer, searchUrl, {
      ignoreCooldown: true,
      stats: this.stats
    });
    usenetRequireSearchAnswer(xml);
    return true;
  }

  async pages(indexer, url, request, caps, results, wholeSeason = false) {
    const kind = request?.series === false ? "movie" : "show";
    const limit = Math.max(1, Math.min(100, Number(caps.limit) || 100));
    const releases = [];
    const seenUrls = new Set();
    const seenPages = new Set();
    let offset = 0;
    while (results === 0 || offset < results) {
      const pageSize = results === 0 ? limit : Math.min(limit, results - offset);
      const nextUrl =
        offset === 0
          ? new URL(url.toString())
          : usenetSearchUrlRequest(indexer, request, caps, offset, wholeSeason);
      if (!nextUrl) break;
      nextUrl.searchParams.set("limit", String(pageSize));
      let xml;
      try {
        xml = await fetchIndexerXml(indexer, nextUrl, { kind, stats: this.stats });
      } catch (error) {
        if (offset === 0) throw error;
        break;
      }
      let page;
      try {
        page = parseUsenetReleases(xml, indexer, caps);
      } catch (error) {
        if (offset === 0) throw error;
        break;
      }
      const fingerprint = xml.slice(0, 256) + xml.length;
      if (!page.items || seenPages.has(fingerprint)) break;
      seenPages.add(fingerprint);
      const fresh = page.releases.filter((release) => {
        if (seenUrls.has(release.nzbUrl)) return false;
        seenUrls.add(release.nzbUrl);
        return true;
      });
      if (page.releases.length && !fresh.length) break;
      releases.push(...(results === 0 ? fresh : fresh.slice(0, pageSize)));
      offset += pageSize;
      if (page.total != null ? offset >= page.total : page.items < pageSize) break;
    }
    return releases;
  }

  async seasonReleases(indexer, request, caps, results) {
    const url = usenetSearchUrlRequest(indexer, request, caps, 0, true);
    if (!url) return null;
    const key = `${url.toString()}#${results}`;
    const cached = seasonCache.get(key);
    if (cached && Date.now() - cached.at < SEASON_TTL_MS) {
      return cached.releases.map((release) => ({
        ...release,
        indexerId: indexer.id,
        indexerName: indexer.name
      }));
    }
    let releases;
    try {
      releases = await this.pages(indexer, url, request, caps, results, true);
    } catch (error) {
      if (error instanceof IndexerCooldownException) throw error;
      if (isSearchRejection(error)) releases = [];
      else throw error;
    }
    seasonCache.set(key, { at: Date.now(), releases });
    return releases;
  }

  async search(indexer, request, caps, results = 200) {
    const seasonPromise = this.seasonReleases(indexer, request, caps, results)
      .then((list) =>
        (list || []).filter((release) => usenetMatchesRelease(release, request, true, true))
      )
      .catch(() => []);
    const url = usenetSearchUrlRequest(indexer, request, caps, 0, false);
    if (!url) return seasonPromise;
    const idSearch = usenetIsIdSearchUrl(url);
    let episode;
    try {
      const raw = await this.pages(indexer, url, request, caps, results, false);
      episode = raw.filter((release) => usenetMatchesRelease(release, request, idSearch));
    } catch (error) {
      if (
        error instanceof NewznabQuotaException ||
        error instanceof NewznabAuthException ||
        error instanceof IndexerCooldownException
      )
        throw error;
      if (
        error instanceof NewznabUnsupportedSearchException ||
        error instanceof IndexerHttpException
      ) {
        if (isSearchRejection(error)) {
          const season = await seasonPromise;
          if (season.length) return season;
        }
      }
      throw error;
    }
    const season = await seasonPromise;
    const seen = new Set();
    return [...episode, ...season].filter((release) => {
      if (seen.has(release.nzbUrl)) return false;
      seen.add(release.nzbUrl);
      return true;
    });
  }

  async searchByTitle(indexer, metadata, caps, limit) {
    const query = { ...metadata, imdbId: null, tmdbId: null, tvdbId: null };
    const url = usenetSearchUrlRequest(indexer, query, caps, 0, false);
    if (!url) return [];
    const found = await this.search(indexer, query, caps, limit);
    return usenetFilterQueryResults(
      metadata,
      found,
      indexer.rejectConflictingIds,
      indexer.strictTitleMatching
    );
  }

  async searchIndexer(
    indexer,
    request,
    caps,
    limit,
    metadataPromise,
    titleMetadataPromise,
    seriesCheck
  ) {
    const mode = indexer.searchMode || "AUTO";
    const supportsId = (candidate) => {
      const url = usenetSearchUrlRequest(indexer, candidate, caps, 0, false);
      return usenetIsIdSearchUrl(url);
    };
    const idRequest = mode === "FORCED_QUERY" ? null : supportsId(request) ? request : null;
    const resolvedIdRequest =
      idRequest ||
      (await (async () => {
        if (mode === "FORCED_QUERY") return null;
        const meta = await metadataPromise.catch(() => null);
        return meta && supportsId(meta) ? meta : null;
      })());
    const check = request.series ? seriesCheck : null;
    const retry = async () => {
      try {
        const metadata = await titleMetadataPromise;
        if (!metadata) return [];
        const byTitle = metadata;
        const attempts = [
          resolvedIdRequest ? byTitle : null,
          byTitle.originalTitle && /[A-Za-z\u00C0-\u024F]/.test(byTitle.originalTitle)
            ? { ...byTitle, title: byTitle.originalTitle, imdbId: null, tmdbId: null, tvdbId: null }
            : null
        ].filter(Boolean);
        for (const attempt of attempts) {
          let found = [];
          try {
            found = await this.searchByTitle(indexer, attempt, caps, limit);
            if (check) found = check(found);
          } catch (error) {
            if (error instanceof IndexerCooldownException) throw error;
            continue;
          }
          if (found.length) return found;
        }
      } catch (_) {}
      return [];
    };
    let found;
    try {
      let raw;
      if (resolvedIdRequest) {
        raw = await this.search(indexer, resolvedIdRequest, caps, limit);
        if (check) raw = check(raw);
      } else {
        const metadata = await titleMetadataPromise;
        if (!metadata) throw new Error("Metadata unavailable");
        raw = await this.searchByTitle(indexer, metadata, caps, limit);
      }
      found = raw;
    } catch (error) {
      if (error instanceof IndexerCooldownException || error instanceof NewznabAuthException)
        throw error;
      if (mode !== "BOTH" || !resolvedIdRequest) throw error;
      const retried = await retry();
      if (retried.length) return retried;
      throw error;
    }
    if (!found.length) {
      const retried = await retry();
      if (retried.length) return retried;
      return found;
    }
    if (mode !== "BOTH" || !resolvedIdRequest) return found;
    try {
      return [...found, ...(await retry())];
    } catch (error) {
      if (error instanceof IndexerCooldownException) throw error;
      return found;
    }
  }

  async requestSearch(indexer, request, caps, results) {
    // Wrapper preserving the old method name used by tests.
    return this.search(indexer, request, caps, results);
  }

  status(indexer) {
    const state = stateFor(indexer) || {};
    return {
      blockedUntil: Number(state.blockedUntil || 0),
      problem: state.problem || null
    };
  }

  clearStates() {
    const all = LocalStore.get(STATE_KEY, {});
    LocalStore.set(STATE_KEY, {
      ...(all && typeof all === "object" ? all : {}),
      [activeProfileId()]: {}
    });
  }
}

export function createNewznabClient(options = {}) {
  return new NewznabClient(options);
}

export const DEFAULT_NEWZNAB_CLIENT = new NewznabClient();

export { parseUsenetReleases, parseUsenetCapabilities };
