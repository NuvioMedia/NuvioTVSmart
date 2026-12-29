import { hasVidaaRuntime, requestVidaaService } from "../../platform/vidaa/companion.js";
import { Platform } from "../../platform/index.js";
import { TizenEngineFsService } from "../../platform/tizen/tizenEngineFsService.js";
import {
  isWebOsCompanionServiceAvailable,
  requestWebOsCompanionService
} from "../../platform/webos/webosCompanionService.js";
import { requestVegaCompanionService } from "../../platform/vega/vegaCompanionService.js";
import { UsenetSettingsStore, usenetDownloadAgent } from "../../data/local/usenetSettingsStore.js";
import {
  UsenetSourcesStore,
  usenetProviderServerUrl,
  usenetServers
} from "../../data/local/usenetSourcesStore.js";
import { BuiltInUsenetService, UsenetOutcomeStore } from "./builtInUsenetService.js";
import { usenetWithApiKeys } from "./usenetRelease.js";
import { UsenetSourceStats } from "./usenetSourceStats.js";
import { UsenetStartupDiagnostics } from "./usenetStartupDiagnostics.js";

const CREATE_TIMEOUT_MS = 120_000;
// Same targets as Android TV, whose Usenet engine Vega shares.
const VEGA_ENGINE_MEMORY_MIB = { "low-memory": 96, balanced: 144, throughput: 224 };
let vegaEngineProfile = null;
let activePlayback = { baseUrl: "", kind: "movie" };

function classifyUsenetFailure(text) {
  const lower = String(text || "").toLowerCase();
  if (lower.includes("missing") || lower.includes("failed checks") || lower.includes("damaged"))
    return "missing-article";
  return null;
}

async function drainProviderStats(baseUrl, kind, { refused = false, failure = null } = {}) {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) return;
  try {
    const response = await fetch(`${base}/nzb/provider-stats`, { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json().catch(() => null);
    const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
    sessions.forEach((session) => {
      if (!session?.server) return;
      UsenetSourceStats.providerSession(
        [String(session.server)],
        kind === "show" ? "show" : "movie",
        JSON.stringify({
          providers: [
            {
              server: 0,
              articles: session.articles || 0,
              bytes: session.bytes || 0,
              missing: session.missing || 0,
              errors: session.errors || 0,
              ttfbMs: session.ttfbMs || 0
            }
          ]
        }),
        { refused, failure }
      );
    });
  } catch (_) {
    // Provider statistics are best effort and must never block playback.
  }
}

function normalizeBaseUrl(value = "") {
  const text = String(value || "")
    .trim()
    .replace(/\/+$/, "");
  return /^https?:\/\//i.test(text) ? text : "";
}

function getNzbUrl(stream = {}) {
  return String(stream.nzbUrl || stream.raw?.nzbUrl || stream.release?.nzbUrl || "").trim();
}

function getUsenetConfig() {
  try {
    return UsenetSourcesStore.get();
  } catch (_) {
    return null;
  }
}

function getServers(stream = {}, config = getUsenetConfig()) {
  const explicit = stream.servers || stream.raw?.servers;
  if (Array.isArray(explicit) && explicit.length) {
    return explicit.map(String).filter(Boolean);
  }
  if (config?.enabled) return usenetServers(config);
  return [];
}

async function withTimeout(promise, timeoutMs, message) {
  let timer = 0;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function resolveSelectionNumber(...values) {
  for (const value of values) {
    if (value == null || value === "") continue;
    const number = Number(value);
    if (Number.isFinite(number)) return Math.trunc(number);
  }
  return null;
}

function resolveSelection(stream = {}, context = {}) {
  const season = resolveSelectionNumber(
    context?.season,
    stream.usenetSeason,
    stream.raw?.usenetSeason
  );
  const episode = resolveSelectionNumber(
    context?.episode,
    stream.usenetEpisode,
    stream.raw?.usenetEpisode
  );
  const fileIdx = resolveSelectionNumber(stream.fileIdx, stream.raw?.fileIdx);
  const fileMustInclude = String(
    stream.fileMustInclude || stream.raw?.fileMustInclude || ""
  ).trim();
  return { season, episode, fileIdx, fileMustInclude };
}

// The performance settings and NZB headers, which only that engine understands.
function vegaEngineOptions(stream) {
  const hints = stream.behaviorHints || stream.raw?.behaviorHints;
  const headers = { ...hints?.proxyHeaders?.request };
  if (!Object.keys(headers).some((name) => name.toLowerCase() === "user-agent")) {
    headers["User-Agent"] = usenetDownloadAgent();
  }
  const settings = UsenetSettingsStore.get();
  const config = {};
  for (const name of [
    "profile",
    "readAhead",
    "maxConnections",
    "fastMkvStartup",
    "fastNzbFetch",
    "cacheNzb",
    "allowPrivateNetwork",
    "holeFilling",
    "maxMissingArticles",
    "maxConsecutiveMissing"
  ]) {
    config[name] = settings[name];
  }
  return { headers, config };
}

export async function localRuntimeBaseUrl() {
  if (Platform.isTizen()) {
    const result = await TizenEngineFsService.ensureStarted({ purpose: "playback-proxy" });
    if (result?.status !== "success") {
      throw new Error(result?.detail || "Tizen local media runtime unavailable");
    }
    const base = normalizeBaseUrl(result.baseUrl || "http://127.0.0.1:2710");
    if (!base) throw new Error("Tizen local media runtime URL unavailable");
    return base;
  }
  if (Platform.isWebOS()) {
    if (!isWebOsCompanionServiceAvailable()) {
      throw new Error("webOS companion service unavailable");
    }
    const result = await requestWebOsCompanionService({
      method: "status",
      parameters: {},
      timeoutMs: 30000,
      retryOnFailure: false
    });
    const payload = result?.payload || {};
    const url = normalizeBaseUrl(payload.url || payload.localUrl || "http://127.0.0.1:2710");
    if (!url) throw new Error("webOS local media runtime URL unavailable");
    return url;
  }
  if (hasVidaaRuntime()) {
    const { payload } = await requestVidaaService({ method: "mediaService" });
    return payload.url;
  }
  if (Platform.getName() === "vega") {
    const { profile } = UsenetSettingsStore.get();
    const { payload } = await requestVegaCompanionService({
      method: "mediaService",
      parameters: { memoryMiB: VEGA_ENGINE_MEMORY_MIB[profile] },
      timeoutMs: 15000
    }).catch((error) => {
      throw new Error(error.errorText || "Usenet engine unavailable");
    });
    vegaEngineProfile = profile;
    return payload.url;
  }
  // Browser/development runtime: try the standard local port when reachable.
  const fallback = "http://127.0.0.1:2710";
  try {
    const response = await fetch(`${fallback}/settings`, { cache: "no-store" });
    if (response) return fallback;
  } catch (_) {}
  throw new Error("Built-in Usenet playback requires the local TV media service");
}

export const UsenetResolver = {
  canResolveStream(stream = {}) {
    return Boolean(getNzbUrl(stream) && getServers(stream).length);
  },

  isUsenetStream(stream = {}) {
    return Boolean(
      stream?.builtInUsenet ||
      stream?.raw?.builtInUsenet ||
      stream?.nzbUrl ||
      stream?.raw?.nzbUrl ||
      String(stream?.streamOrigin?.kind || "") === "usenet"
    );
  },

  async resolve(stream = {}, context = {}) {
    const storedNzbUrl = getNzbUrl(stream);
    if (!storedNzbUrl) return { status: "unsupported", detail: "Missing NZB URL" };
    const config = getUsenetConfig();
    const nzbUrl = usenetWithApiKeys(storedNzbUrl, config || {});
    if (!nzbUrl) {
      return { status: "unavailable", detail: "The indexer API key for this release is missing" };
    }
    const servers = getServers(stream, config);
    if (!servers.length) return { status: "unavailable", detail: "No Usenet provider is enabled" };
    const selection = resolveSelection(stream, context);
    const kind = selection.episode != null ? "show" : "movie";
    UsenetSourceStats.knowProviders(config?.providers || [], usenetProviderServerUrl);
    const trace = UsenetStartupDiagnostics.begin();
    UsenetStartupDiagnostics.mark(trace, "resolve_lock_acquired");
    const requestBody = { servers, nzbUrl };
    if (selection.season != null && selection.season >= 0) requestBody.season = selection.season;
    if (selection.episode != null && selection.episode >= 1)
      requestBody.episode = selection.episode;
    if (selection.fileIdx != null && selection.fileIdx >= 0)
      requestBody.fileIdx = selection.fileIdx;
    if (selection.fileMustInclude) requestBody.fileMustInclude = selection.fileMustInclude;
    if (Platform.getName() === "vega") Object.assign(requestBody, vegaEngineOptions(stream));
    try {
      const baseUrl = await localRuntimeBaseUrl();
      UsenetStartupDiagnostics.mark(trace, "engine_ready");
      activePlayback = { baseUrl, kind };
      UsenetStartupDiagnostics.mark(trace, "session_request");
      const response = await withTimeout(
        fetch(`${baseUrl}/nzb/create`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(requestBody),
          cache: "no-store"
        }),
        CREATE_TIMEOUT_MS,
        "Usenet stream preparation timed out"
      );
      const text = await response.text().catch(() => "");
      UsenetStartupDiagnostics.mark(trace, "session_response");
      if (!response.ok) {
        const detail = String(text || `HTTP ${response.status}`).slice(0, 240);
        // Only missing or damaged articles repeat; a timeout or a busy engine does not.
        const failure = classifyUsenetFailure(text);
        if (failure) {
          UsenetOutcomeStore.recordFailed(storedNzbUrl);
          UsenetSourceStats.unavailable(storedNzbUrl);
        }
        await drainProviderStats(baseUrl, kind, { refused: Boolean(failure), failure });
        return { status: "failed", detail, error: detail, unavailable: Boolean(failure) };
      }
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch (_) {
        json = null;
      }
      const key = String(json?.key || "").trim();
      if (!key) {
        await drainProviderStats(baseUrl, kind, { refused: true, failure: "missing-article" });
        return { status: "failed", detail: "Usenet runtime did not return a stream key" };
      }
      const playbackUrl = `${baseUrl}/nzb/stream?key=${encodeURIComponent(key)}`;
      UsenetSourceStats.grabbed(storedNzbUrl);
      UsenetStartupDiagnostics.mark(trace, "resolved");
      UsenetStartupDiagnostics.bind(playbackUrl, trace);
      await drainProviderStats(baseUrl, kind);
      UsenetStartupDiagnostics.mark(trace, "prepare");
      return {
        status: "success",
        stream: {
          ...stream,
          url: playbackUrl,
          externalUrl: null,
          infoHash: null,
          fileIdx: null,
          nzbStreamKey: key,
          nzbPlaybackBaseUrl: baseUrl,
          nzbUrl: storedNzbUrl,
          servers,
          usenetResolved: true,
          mimeType: stream.mimeType || stream.sourceType || null,
          raw: {
            ...(stream.raw || {}),
            ...stream,
            nzbUrl: storedNzbUrl,
            servers,
            usenetResolved: true
          }
        }
      };
    } catch (error) {
      const detail = String(error?.message || error || "Usenet playback failed");
      return { status: "failed", detail, error: detail };
    }
  },

  /** The player showed the first frame of this resolved stream. */
  recordPlaybackStarted(url, nzbUrl) {
    const key = String(url || "");
    if (nzbUrl) {
      UsenetOutcomeStore.recordPlayed(nzbUrl);
      UsenetSourceStats.played(String(nzbUrl));
    }
    if (key) {
      UsenetStartupDiagnostics.markUrl(key, "first_frame");
      UsenetStartupDiagnostics.complete(key);
    }
    void drainProviderStats(activePlayback.baseUrl, activePlayback.kind);
  },

  /** Playback stopped or failed: collect what the engine did with the providers. */
  recordPlaybackStopped() {
    void drainProviderStats(activePlayback.baseUrl, activePlayback.kind);
  },

  /**
   * Running provider totals of the current Usenet session for the player's stats HUD (Android
   * UsenetSidecar.liveStats), or null when the stream is not served by the local Usenet runtime.
   */
  async liveStats(url) {
    const base = normalizeBaseUrl(activePlayback.baseUrl);
    if (!base || !String(url || "").startsWith(`${base}/nzb/stream`)) return null;
    try {
      const response = await fetch(`${base}/nzb/provider-live`, { cache: "no-store" });
      if (!response.ok) return null;
      const data = await response.json().catch(() => null);
      return {
        providers: (Array.isArray(data?.providers) ? data.providers : []).map((provider) => ({
          server: String(provider?.server || ""),
          articles: Number(provider?.articles) || 0,
          bytes: Number(provider?.bytes) || 0,
          missing: Number(provider?.missing) || 0,
          errors: Number(provider?.errors) || 0,
          ttfbMs: Number(provider?.ttfbMs) || 0
        })),
        rssBytes: Number(data?.rssBytes) || 0,
        // Only the Vega engine works towards a memory target, as on Android TV.
        memoryTarget: vegaEngineProfile && {
          mib: VEGA_ENGINE_MEMORY_MIB[vegaEngineProfile],
          profile: vegaEngineProfile
        }
      };
    } catch (_) {
      return null;
    }
  },

  /** Reads the provider statistics the local runtime collected so far. */
  flushProviderStats() {
    return drainProviderStats(activePlayback.baseUrl, activePlayback.kind);
  }
};

export { BuiltInUsenetService };
