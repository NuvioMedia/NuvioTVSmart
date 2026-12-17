import { LocalStore } from "../storage/localStore.js";
import { ProfileManager } from "../profile/profileManager.js";
import { metaRepository } from "../../data/repository/metaRepository.js";
import { TmdbService } from "../tmdb/tmdbService.js";
import {
  formatUsenetAddonName,
  usenetIndexerDownloadAgent,
  usenetIndexerResultsLimit,
  usenetProviderServerUrl,
  usenetServers,
  usenetSourceIsReady
} from "../../data/local/usenetSourcesStore.js";
import { usenetDownloadAgent } from "../../data/local/usenetSettingsStore.js";
import { DEFAULT_NEWZNAB_CLIENT } from "./newznabClient.js";
import { SearchOutcome, UsenetSourceStats } from "./usenetSourceStats.js";
import {
  IndexerCooldownException,
  usenetIsIdSearchUrl,
  usenetSearchUrlRequest
} from "./newznabProtocol.js";
import {
  GROUP_NAME,
  formatUsenetStream,
  releaseFacts,
  usenetArrange,
  usenetBingeGroup,
  usenetIdResultsOf,
  usenetOutcomeRank,
  usenetSeriesResultsOf,
  usenetWithApiKeys
} from "./usenetRelease.js";

export const BUILT_IN_USENET_TYPES = new Set(["movie", "series", "tv", "show"]);
const ID_CHECK_WAIT_MS = 3000;
const META_TIMEOUT_MS = 3500;
export const USENET_GROUP_NAME = GROUP_NAME;

export function builtInUsenetEpisodeNumbers(videoId = "") {
  const parts = String(videoId || "").split(":");
  const minimum = String(videoId).startsWith("tmdb:") ? 4 : 3;
  if (parts.length < minimum) return { season: null, episode: null };
  const season = Number(parts[parts.length - 2]);
  const episode = Number(parts[parts.length - 1]);
  return {
    season: Number.isInteger(season) && season >= 0 ? season : null,
    episode: Number.isInteger(episode) && episode >= 1 ? episode : null
  };
}

export function builtInUsenetCanSearch(type = "", videoId = "") {
  const kind = String(type || "").toLowerCase();
  if (!BUILT_IN_USENET_TYPES.has(kind)) return false;
  if (kind === "movie") return true;
  const { season, episode } = builtInUsenetEpisodeNumbers(videoId);
  return season != null && season >= 0 && episode != null && episode >= 1;
}

function withTimeout(promise, timeoutMs, fallback = null) {
  let timer = 0;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function activeProfileId() {
  return String(ProfileManager.getActiveProfileId() || "1");
}

function readOutcomeStore() {
  const all = LocalStore.get("usenetOutcomes", {});
  const bucket = all && typeof all === "object" ? all[activeProfileId()] : null;
  return bucket && typeof bucket === "object" ? bucket : {};
}

function writeOutcomeStore(store) {
  const all = LocalStore.get("usenetOutcomes", {});
  const next = all && typeof all === "object" ? { ...all } : {};
  next[activeProfileId()] = store;
  LocalStore.set("usenetOutcomes", next);
}

export const UsenetOutcomeStore = {
  all() {
    return readOutcomeStore();
  },
  outcome(nzbUrl = "") {
    const entry = readOutcomeStore()[String(nzbUrl || "")];
    return entry || { failed: false, played: false };
  },
  recordFailed(nzbUrl = "") {
    const store = readOutcomeStore();
    const key = String(nzbUrl || "");
    if (!key) return;
    store[key] = { ...(store[key] || {}), failed: true, played: false, at: Date.now() };
    writeOutcomeStore(store);
  },
  recordPlayed(nzbUrl = "") {
    const store = readOutcomeStore();
    const key = String(nzbUrl || "");
    if (!key) return;
    store[key] = { ...(store[key] || {}), failed: false, played: true, at: Date.now() };
    writeOutcomeStore(store);
  },
  clear() {
    const all = LocalStore.get("usenetOutcomes", {});
    const next = all && typeof all === "object" ? { ...all } : {};
    delete next[activeProfileId()];
    LocalStore.set("usenetOutcomes", next);
  }
};

function baseRequestFromIds(videoId = "", type = "movie", season = null, episode = null) {
  const rawVideoId = String(videoId || "").trim();
  const series = String(type || "").toLowerCase() !== "movie";
  const { season: idSeason, episode: idEpisode } = builtInUsenetEpisodeNumbers(rawVideoId);
  const baseImdb = /^tt\d+$/i.test(rawVideoId.split(":")[0]) ? rawVideoId.split(":")[0] : null;
  const tmdbPart = rawVideoId.replace(/^tmdb:/i, "").split(":")[0];
  const baseTmdb = /^\d+$/.test(tmdbPart) ? tmdbPart : null;
  const resolvedSeason = season != null ? Number(season) : idSeason;
  const resolvedEpisode = episode != null ? Number(episode) : idEpisode;
  return {
    series,
    imdbId: baseImdb,
    tmdbId: baseTmdb,
    tvdbId: null,
    title: null,
    originalTitle: null,
    otherTitles: null,
    year: null,
    seasonYear: null,
    lastYear: null,
    countries: [],
    namesakes: null,
    votes: null,
    episodeFacts: null,
    season: resolvedSeason,
    episode: resolvedEpisode,
    originalLanguage: null
  };
}

function yearOf(date) {
  const year = Number(String(date || "").slice(0, 4));
  return Number.isInteger(year) && year > 0 ? year : null;
}

async function metadataForRequest(
  request,
  videoId,
  type,
  contentId,
  season,
  episode,
  { signal = null } = {}
) {
  let meta = null;
  const lookupIds = [
    contentId,
    videoId,
    request.imdbId,
    request.tmdbId ? `tmdb:${request.tmdbId}` : null
  ].filter(Boolean);
  for (const id of lookupIds) {
    try {
      const result = await withTimeout(
        metaRepository.getMetaFromAllAddons(type, id, null, { signal }),
        META_TIMEOUT_MS,
        null
      );
      if (result?.status === "success" && result.data) {
        meta = result.data;
        break;
      }
    } catch (_) {}
  }
  const id =
    request.tmdbId ||
    (await TmdbService.ensureTmdbId(videoId, type, { requireEnabled: false, signal }).catch(
      () => null
    ));
  let imdb = request.imdbId;
  if (!imdb && id) {
    imdb = await TmdbService.tmdbToImdb(id, type).catch(() => null);
  }
  const title = meta?.name || meta?.title || null;
  const releaseInfo = String(meta?.releaseInfo || meta?.released || "");
  const originalTitle = meta?.originalTitle || meta?.original_title || meta?.originalName || null;
  return {
    ...request,
    imdbId: request.imdbId || imdb || null,
    tmdbId: request.tmdbId || id || null,
    tvdbId: request.tvdbId || meta?.tvdbId || null,
    title: title || request.title,
    originalTitle: originalTitle && originalTitle !== title ? originalTitle : null,
    originalLanguage:
      meta?.originalLanguage || meta?.original_language || request.originalLanguage || null,
    otherTitles: Array.isArray(meta?.alternativeTitles)
      ? meta.alternativeTitles
      : request.otherTitles,
    year: yearOf(releaseInfo) || request.year,
    seasonYear: request.seasonYear,
    lastYear: request.lastYear,
    countries: Array.isArray(meta?.originCountry) ? meta.originCountry : request.countries || [],
    namesakes: request.namesakes || null,
    votes: request.votes || null,
    episodeFacts: request.episodeFacts || null
  };
}

function lookupRuntime(type, contentId, videoId, season, episode) {
  // Best effort: cached metadata is optional and never blocks the search.
  const id = contentId || videoId;
  if (!id) return null;
  try {
    const result = metaRepository.getCachedMeta?.(type, id);
    if (!result) return null;
    const video =
      (result.videos || []).find((entry) => entry.id === String(videoId).trim()) ||
      (result.videos || []).find((entry) => entry.season === season && entry.episode === episode);
    const runtime = Number(video?.runtime || result.runtime);
    if (Number.isFinite(runtime) && runtime > 0) return runtime;
    const text = String(result.runtime || "");
    const match = text.match(/(\d+)\s*h/i);
    if (match) return Number(match[1]) * 60;
    const minutes = text.match(/(\d+)\s*min/i);
    return minutes ? Number(minutes[1]) : null;
  } catch (_) {
    return null;
  }
}

function supportsIdSearch(indexer, request, caps) {
  const url = usenetSearchUrlRequest(indexer, request, caps, 0, false);
  return usenetIsIdSearchUrl(url);
}

async function searchOneIndexer(
  client,
  indexer,
  request,
  caps,
  limit,
  metadataPromise,
  titleMetadataPromise
) {
  const mode = indexer.searchMode || "AUTO";
  const idCandidate = mode === "FORCED_QUERY" ? null : request;
  let idRequest = idCandidate && supportsIdSearch(indexer, idCandidate, caps) ? idCandidate : null;
  if (!idRequest && mode !== "FORCED_QUERY") {
    const meta = await withTimeout(metadataPromise, ID_CHECK_WAIT_MS, null);
    if (meta && supportsIdSearch(indexer, meta, caps)) idRequest = meta;
  }
  const check = request.series
    ? (releases) => usenetSeriesResultsOf(metadataPromiseValue || request, releases)
    : null;
  let metadataPromiseValue = request;
  metadataPromise
    .then((value) => {
      if (value) metadataPromiseValue = value;
    })
    .catch(() => {});

  const retryTitle = async () => {
    const metadata = (await withTimeout(titleMetadataPromise, 10_000, request)) || request;
    if (!metadata?.title) return [];
    const attempts = [
      idRequest ? metadata : null,
      metadata.originalTitle && /[A-Za-z\u00C0-\u024F]/.test(metadata.originalTitle)
        ? { ...metadata, title: metadata.originalTitle, imdbId: null, tmdbId: null, tvdbId: null }
        : null
    ].filter(Boolean);
    for (const attempt of attempts) {
      try {
        let found = await client.searchByTitle(indexer, attempt, caps, limit);
        if (request.series) found = usenetSeriesResultsOf(metadataPromiseValue, found);
        if (found.length) return found;
      } catch (error) {
        if (error instanceof IndexerCooldownException) throw error;
      }
    }
    return [];
  };
  let found;
  try {
    let raw;
    if (idRequest) {
      raw = await client.search(indexer, idRequest, caps, limit);
      if (request.series) raw = check(raw);
      else {
        const meta = await withTimeout(metadataPromise, ID_CHECK_WAIT_MS, null);
        raw = meta ? usenetIdResultsOf(meta, raw) : raw;
      }
    } else {
      const metadata = await withTimeout(titleMetadataPromise, 10_000, request);
      if (!metadata?.title) throw new Error("Metadata unavailable");
      raw = await client.searchByTitle(indexer, metadata, caps, limit);
      if (request.series) raw = usenetSeriesResultsOf(metadata, raw);
    }
    found = raw;
  } catch (error) {
    if (error instanceof IndexerCooldownException) throw error;
    if (mode !== "BOTH" || !idRequest) throw error;
    const retried = await retryTitle();
    if (retried.length) return retried;
    throw error;
  }
  if (!found.length) {
    const retried = await retryTitle();
    if (retried.length) return retried;
    return found;
  }
  if (mode !== "BOTH" || !idRequest) return found;
  try {
    return [...found, ...(await retryTitle())];
  } catch (error) {
    if (error instanceof IndexerCooldownException) throw error;
    return found;
  }
}

function seasonCountsFromMeta(meta) {
  const map = {};
  const videos = Array.isArray(meta?.videos) ? meta.videos : [];
  const counts = new Map();
  videos.forEach((video) => {
    const season = Number(video?.season);
    const episode = Number(video?.episode);
    if (season > 0 && episode > 0) {
      counts.set(season, Math.max(counts.get(season) || 0, episode));
    }
  });
  counts.forEach((count, season) => {
    map[season] = count;
  });
  return Object.keys(map).length ? map : null;
}

export const BuiltInUsenetService = {
  async search(config = {}, type = "movie", videoId = "", options = {}) {
    const {
      season = null,
      episode = null,
      contentId = null,
      signal = null,
      onGroups = null,
      onFailure = null,
      client = DEFAULT_NEWZNAB_CLIENT
    } = options;
    if (!usenetSourceIsReady(config) || !builtInUsenetCanSearch(type, videoId)) {
      return { groups: [], failures: [] };
    }
    const series = String(type || "").toLowerCase() !== "movie";
    const kind = series ? "show" : "movie";
    UsenetSourceStats.knowProviders(config.providers || [], usenetProviderServerUrl);
    const baseRequest = baseRequestFromIds(videoId, type, season, episode);
    if (
      series &&
      (baseRequest.season == null ||
        baseRequest.season < 0 ||
        baseRequest.episode == null ||
        baseRequest.episode < 1)
    ) {
      return { groups: [], failures: [] };
    }
    const metadataPromise = metadataForRequest(
      baseRequest,
      videoId,
      type,
      contentId,
      baseRequest.season,
      baseRequest.episode,
      { signal }
    ).catch(() => baseRequest);
    const titleMetadataPromise = metadataPromise
      .then((meta) => (meta?.title ? meta : baseRequest))
      .catch(() => baseRequest);
    const servers = usenetServers(config);
    const enabled = (config.indexers || []).filter((indexer) => indexer.enabled);
    const tiers = config.indexerFallback
      ? Array.from(
          enabled
            .reduce((map, indexer) => {
              const priority = Number(indexer.priority) || 1;
              if (!map.has(priority)) map.set(priority, []);
              map.get(priority).push(indexer);
              return map;
            }, new Map())
            .entries()
        )
          .sort(([left], [right]) => left - right)
          .map(([, list]) => list)
      : [enabled];
    const failures = [];
    const releases = [];
    let metadataResolved = null;
    metadataPromise
      .then((value) => {
        metadataResolved = value || baseRequest;
      })
      .catch(() => {
        metadataResolved = baseRequest;
      });
    let snapshotShown = false;
    let groups = [];
    const outcomes = UsenetOutcomeStore.all();
    const runtime = lookupRuntime(
      type,
      contentId,
      videoId,
      baseRequest.season,
      baseRequest.episode
    );
    const sizeBadge = false;
    const buildGroups = () => {
      if (!releases.length) return [];
      const seasonEpisodes = seasonCountsFromMeta(metadataResolved);
      const rankFor = (release) => {
        const outcome = outcomes[release.nzbUrl] || {};
        return usenetOutcomeRank(
          Boolean(outcome.failed),
          Boolean(outcome.played),
          config.availableFirst
        );
      };
      const arranged = usenetArrange(releases, config, {
        seasonEpisodes,
        rank: rankFor,
        series: Boolean(series)
      }).map((release, rank) => {
        const facts = releaseFacts(release);
        const outcome = outcomes[release.nzbUrl] || {};
        return formatUsenetStream(release, config, {
          series,
          failed: Boolean(outcome.failed),
          played: Boolean(outcome.played),
          pack: facts.packSeasons.length > 0 && Boolean(series),
          seasonEpisodes,
          searched:
            metadataResolved?.season != null && metadataResolved?.episode != null
              ? {
                  season: Number(metadataResolved.season),
                  episode: Number(metadataResolved.episode)
                }
              : null,
          runtimeMinutes: runtime,
          sizeBadge,
          rank,
          servers
        });
      });
      const byGroup = new Map();
      arranged.forEach((stream) => {
        const groupName = stream.addonGroupNameOverride || stream.addonName || GROUP_NAME;
        if (!byGroup.has(groupName)) byGroup.set(groupName, []);
        byGroup.get(groupName).push({ ...stream, addonName: stream.addonName || groupName });
      });
      return Array.from(byGroup.entries()).map(([addonName, streams]) => ({
        addonName,
        addonLogo: null,
        isBuiltInUsenet: true,
        streamOrigin: { kind: "usenet", addonName },
        streams: streams.map((stream) => ({
          ...stream,
          addonName,
          streamOrigin: { kind: "usenet", addonName }
        }))
      }));
    };
    const emitSnapshot = () => {
      groups = buildGroups();
      if (groups.length) {
        snapshotShown = true;
        try {
          onGroups?.(groups);
        } catch (_) {}
      }
    };
    for (const tier of tiers) {
      const results = await Promise.all(
        tier.map(async (indexer) => {
          try {
            const caps = await client.capabilities(indexer);
            const limit = usenetIndexerResultsLimit(config, indexer);
            const found = await withTimeout(
              searchOneIndexer(
                client,
                indexer,
                baseRequest,
                caps,
                limit,
                metadataPromise,
                titleMetadataPromise
              ),
              120_000,
              []
            );
            const meta = metadataResolved || (await withTimeout(metadataPromise, 1000, null));
            const withOriginal = meta?.originalLanguage
              ? found.map((release) => ({ ...release, originalLanguage: meta.originalLanguage }))
              : found;
            return { indexer, ok: true, releases: withOriginal };
          } catch (error) {
            if (error instanceof IndexerCooldownException) {
              return { indexer, ok: false, cooldown: true, until: error.until };
            }
            return { indexer, ok: false, error };
          }
        })
      );
      results.forEach((result) => {
        if (!result.ok) {
          UsenetSourceStats.indexerSearch(
            result.indexer.id,
            kind,
            result.cooldown ? SearchOutcome.PAUSED : SearchOutcome.FAILED
          );
          const message = result.cooldown
            ? `${result.indexer.name}: indexer limit reached, paused until ${new Date(result.until || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`
            : `${result.indexer.name}: indexer search failed. Check the API URL, key and limits.`;
          failures.push({ indexerId: result.indexer.id, message });
          try {
            onFailure?.(message);
          } catch (_) {}
          return;
        }
        UsenetSourceStats.indexerSearch(
          result.indexer.id,
          kind,
          SearchOutcome.ANSWERED,
          result.releases.length
        );
        UsenetSourceStats.remember(
          result.releases.map((release) => release.nzbUrl),
          result.indexer.id,
          kind
        );
        releases.push(
          ...result.releases.map((release) => ({
            ...release,
            indexerId: result.indexer.id,
            indexerName: result.indexer.name
          }))
        );
      });
      if (releases.length && (config.progressiveResults || !config.indexerFallback)) {
        emitSnapshot();
      }
      if (tier === tiers[tiers.length - 1]) break;
      // Fallback tiers only run when the higher priority listed nothing.
      const arrangedNow = usenetArrange(releases, config, {
        rank: () => 0,
        series: Boolean(series)
      });
      if (arrangedNow.length) break;
    }
    // Rebuild final groups after any series metadata facts/outcomes settled.
    if (!snapshotShown || groups.length === 0) emitSnapshot();
    else {
      const finalGroups = buildGroups();
      if (JSON.stringify(finalGroups) !== JSON.stringify(groups)) {
        groups = finalGroups;
        try {
          onGroups?.(groups);
        } catch (_) {}
      }
    }
    return { groups, failures };
  },

  arrangeOutcomes(groups = []) {
    const outcomes = UsenetOutcomeStore.all();
    let changed = false;
    const result = groups.map((group) => {
      const streams = (group.streams || []).map((stream) => {
        if (stream.builtInUsenetRank == null || !stream.nzbUrl) return stream;
        const outcome = outcomes[stream.nzbUrl] || {};
        const failed = Boolean(outcome.failed);
        const good = !failed && Boolean(outcome.played);
        const badges = (stream.badges || []).filter(
          (badge) => !["UNAVAILABLE", "AVAILABLE"].includes(String(badge?.name || ""))
        );
        if (failed)
          badges.unshift({
            name: "UNAVAILABLE",
            tagColor: "#6C757D",
            textColor: "#FFFFFF",
            tagStyle: "LABEL"
          });
        else if (good)
          badges.unshift({
            name: "AVAILABLE",
            tagColor: "#198754",
            textColor: "#FFFFFF",
            tagStyle: "LABEL"
          });
        const updated = { ...stream, badges };
        if (updated.badges.length !== (stream.badges || []).length) changed = true;
        return updated;
      });
      return streams.some((stream, index) => stream !== group.streams[index])
        ? { ...group, streams }
        : group;
    });
    return changed ? result : groups;
  },

  restoredStream(nzbUrl, name, title, size, publishedAt, config = {}, series = true) {
    const servers = usenetServers(config);
    if (!servers.length) return null;
    const download = usenetWithApiKeys(nzbUrl, config);
    if (!download) return null;
    const keptIndexer = usenetKeptLinkIndexerForRestore(nzbUrl, config);
    const indexerName = keptIndexer?.name || GROUP_NAME;
    const headersAgent = keptIndexer
      ? usenetIndexerDownloadAgent(keptIndexer, usenetDownloadAgent())
      : null;
    const behaviorHints = {};
    const binge = usenetBingeGroup(title, series);
    if (binge) behaviorHints.bingeGroup = binge;
    if (size != null) behaviorHints.videoSize = size;
    if (headersAgent && headersAgent !== usenetDownloadAgent()) {
      behaviorHints.proxyHeaders = { request: { "User-Agent": headersAgent } };
    }
    return {
      id: `usenet-restored:${nzbUrl}`,
      name,
      title: title || null,
      description: null,
      url: null,
      externalUrl: null,
      nzbUrl: download,
      servers,
      publishedAt: publishedAt || undefined,
      behaviorHints: Object.keys(behaviorHints).length ? behaviorHints : null,
      addonName: formatUsenetAddonName(
        config.addonNameFormat,
        indexerName,
        keptIndexer?.indexerMetadata || {}
      ),
      addonGroupNameOverride: String(config.customAddonName || "").trim() || null,
      builtInUsenetRank: 0,
      builtInUsenet: true,
      streamOrigin: { kind: "usenet" }
    };
  }
};

function usenetKeptLinkIndexerForRestore(stored, config) {
  const match = String(stored || "").match(/\{indexer-key:([^}]+)\}/);
  return match ? (config.indexers || []).find((indexer) => indexer.id === match[1]) || null : null;
}

export default BuiltInUsenetService;
