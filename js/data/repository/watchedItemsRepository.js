import { AddonEventDispatcher, AddonLibraryAction } from "./addonEventDispatcher.js";
import { notifyLibraryStatusInputsChanged } from "../../core/library/libraryStatusSignals.js";
import { TraktAuthStore } from "../local/traktAuthStore.js";
import { requestTraktRefreshAfterWatchAction } from "./traktActivityRefreshState.js";
import {
  beginManualWatched,
  applyManualServerWatched,
  manualWatchedCurrent,
  captureManualWatched,
  finishManualWatched
} from "../mediaserver/manualServerWatched.js";
import { WatchedItemsStore, limitWatchedItems } from "../local/watchedItemsStore.js";
import { ProfileManager } from "../../core/profile/profileManager.js";
import { TraktSettingsStore, WatchProgressSource } from "../local/traktSettingsStore.js";
import { SimklAuthStore } from "../local/simklAuthStore.js";
import { MdbListAccount } from "./mdbListAccount.js";
import { MdbListTracking, mdbMutationTarget } from "./mdbListTracking.js";
import { SimklSyncService } from "./simklSyncService.js";
import { TraktAuthService, requestJson as traktRequestJson } from "./traktAuthService.js";
import { TraktEpisodeMappingService } from "./traktEpisodeMappingService.js";
import { watchedItemIdentityValues, watchedItemsShareIdentity } from "./watchedIdentity.js";
import { getSyncBackoffRemainingMs } from "../../core/sync/syncBackoffPolicy.js";
import { registerSessionTeardownHandler } from "../../core/auth/sessionLifecycle.js";

function activeProfileId() {
  return String(ProfileManager.getActiveProfileId() || "1");
}

function shouldUseSimkl() {
  return (
    TraktSettingsStore.get().watchProgressSource === WatchProgressSource.SIMKL &&
    SimklAuthStore.isAuthenticated()
  );
}

function shouldUseTrakt() {
  return (
    TraktSettingsStore.get().watchProgressSource === WatchProgressSource.TRAKT &&
    TraktAuthService.isAuthenticated()
  );
}

function isSimklConnected() {
  return SimklAuthStore.isAuthenticated();
}

function isTraktConnected() {
  return TraktAuthService.isAuthenticated();
}

function traktIds(item = {}) {
  const rawId = String(item.contentId || item.itemId || item.id || "").trim();
  const prefixed = rawId.match(/^(imdb|tmdb|trakt):(.+)$/i);
  const ids = {
    imdb: item.imdbId || (prefixed?.[1]?.toLowerCase() === "imdb" ? prefixed[2] : null),
    tmdb: item.tmdbId ?? (prefixed?.[1]?.toLowerCase() === "tmdb" ? Number(prefixed[2]) : null),
    trakt: item.traktId ?? (prefixed?.[1]?.toLowerCase() === "trakt" ? Number(prefixed[2]) : null)
  };
  if (!ids.imdb && /^tt\d+$/i.test(rawId)) ids.imdb = rawId;
  return Object.fromEntries(
    Object.entries(ids).filter(([, value]) => value != null && value !== "")
  );
}

function traktHistoryBody(item = {}) {
  const ids = traktIds(item);
  if (!Object.keys(ids).length) {
    throw new Error("This item has no Trakt-compatible ID");
  }
  const media = {
    title: item.title || item.name || undefined,
    year: item.year == null ? undefined : Number(item.year),
    ids
  };
  const isEpisode = item.season != null && item.episode != null;
  if (isEpisode) {
    media.seasons = [{ number: Number(item.season), episodes: [{ number: Number(item.episode) }] }];
  }
  const type = String(item.contentType || item.itemType || item.type || "movie").toLowerCase();
  return ["series", "show", "tv", "anime"].includes(type)
    ? { shows: [media] }
    : { movies: [media] };
}

async function writeTraktHistory(item, remove = false) {
  return writeTraktHistoryBatch([item], remove);
}

function historyMediaKey(media = {}) {
  const ids = Object.entries(media.ids || {}).sort(([left], [right]) =>
    String(left).localeCompare(String(right))
  );
  return ids.length
    ? JSON.stringify(ids)
    : `${String(media.title || "").toLowerCase()}::${String(media.year || "")}`;
}

function mergeTraktShow(target, source) {
  const merged = { ...target, ...source };
  const seasons = new Map(
    (target.seasons || []).map((season) => [
      Number(season.number),
      { ...season, episodes: [...(season.episodes || [])] }
    ])
  );
  (source.seasons || []).forEach((season) => {
    const seasonNumber = Number(season.number);
    const current = seasons.get(seasonNumber) || { number: seasonNumber, episodes: [] };
    const episodeNumbers = new Set(
      (current.episodes || []).map((episode) => Number(episode.number))
    );
    current.episodes = [
      ...(current.episodes || []),
      ...(season.episodes || []).filter((episode) => {
        const episodeNumber = Number(episode.number);
        if (episodeNumbers.has(episodeNumber)) {
          return false;
        }
        episodeNumbers.add(episodeNumber);
        return true;
      })
    ];
    seasons.set(seasonNumber, current);
  });
  if (seasons.size) {
    merged.seasons = Array.from(seasons.values()).sort((left, right) => left.number - right.number);
  }
  return merged;
}

function mergeTraktHistoryBodies(bodies = []) {
  const movies = new Map();
  const shows = new Map();
  bodies.forEach((body) => {
    (body?.movies || []).forEach((movie) => {
      movies.set(historyMediaKey(movie), movie);
    });
    (body?.shows || []).forEach((show) => {
      const key = historyMediaKey(show);
      shows.set(key, shows.has(key) ? mergeTraktShow(shows.get(key), show) : show);
    });
  });
  return {
    movies: Array.from(movies.values()),
    shows: Array.from(shows.values())
  };
}

/**
 * Android TraktHistoryService.withoutWatchedEpisodes: Trakt adds a play for every episode it gets,
 * so several marks at once send only the ones it does not have. A paused episode is still sent.
 * `items` are in Trakt's numbering.
 */
async function withoutWatchedTraktEpisodes(items) {
  let shows, playback;
  try {
    [shows, playback] = await Promise.all([
      TraktAuthService.fetchWatchedShows(),
      TraktAuthService.fetchPlaybackState({ limit: 250 })
    ]);
  } catch (error) {
    console.warn("Trakt watched lookup before a batch mark failed", error);
    return items;
  }
  const byContentId = new Map();
  const stateOf = (item) => {
    if (!byContentId.has(item.contentId)) {
      const matches = shows.filter((show) => watchedItemsShareIdentity(show, item));
      const paused = playback.filter(
        (row) => row.type === "episode" && watchedItemsShareIdentity(row, item)
      );
      const watched =
        matches.length === 1 ? [...matches[0].seasons, ...(matches[0].specials || [])] : [];
      byContentId.set(item.contentId, {
        watched: new Set(
          watched.flatMap((season) =>
            season.episodes.map((episode) => `${season.number}:${episode.number}`)
          )
        ),
        paused: new Set(paused.map((row) => `${row.seasonNumber}:${row.episodeNumber}`))
      });
    }
    return byContentId.get(item.contentId);
  };
  return items.filter((item) => {
    if (item.season == null || item.episode == null) return true;
    const key = `${Number(item.season)}:${Number(item.episode)}`;
    const state = stateOf(item);
    return state.paused.has(key) || !state.watched.has(key);
  });
}

async function writeTraktHistoryBatch(items = [], remove = false) {
  const profileId = activeProfileId();
  const bodies = [];
  // Episode marks are stored in the add-on's numbering; Trakt expects its own.
  let mappedItems = await TraktEpisodeMappingService.remapItemsToTrakt(items).catch(() => []);
  if (!remove && items.length > 1 && mappedItems.length) {
    mappedItems = await withoutWatchedTraktEpisodes(mappedItems);
    if (activeProfileId() !== profileId) return;
  }
  (Array.isArray(mappedItems) ? mappedItems : []).forEach((item) => {
    try {
      bodies.push(traktHistoryBody(item));
    } catch (error) {
      console.warn("Trakt watched history write failed", error);
    }
  });
  const body = mergeTraktHistoryBodies(bodies);
  if (!body.movies.length && !body.shows.length) {
    return;
  }
  const token = await TraktAuthService.getValidAccessToken();
  if (!token) throw new Error("Trakt is not connected");
  const { response, payload } = await traktRequestJson(
    remove ? "/sync/history/remove" : "/sync/history",
    {
      method: "POST",
      body,
      authorization: `Bearer ${token}`
    }
  );
  if (!response.ok) {
    throw new Error(
      payload?.message || `Could not update Trakt watched history (${response.status})`
    );
  }
}

function watchedIdentityKeys(item = {}) {
  const season = item.season == null ? "" : String(Number(item.season));
  const episode = item.episode == null ? "" : String(Number(item.episode));
  return Array.from(watchedItemIdentityValues(item)).map(
    (identity) => `${identity.toLowerCase()}::${season}::${episode}`
  );
}

const TRAKT_WATCHED_MOVIES_CACHE_TTL_MS = 30_000;
let traktWatchedMoviesCache = null;
let traktWatchedMoviesInFlight = null;
let traktWatchedShowsCache = null;
let traktWatchedShowsGeneration = 0;
let traktWatchedShowsInFlight = null;

export function invalidateTraktWatchedMoviesCache() {
  traktWatchedMoviesCache = null;
}

export function invalidateTraktWatchedShowsCache({ keepInFlight = false } = {}) {
  // A cold-start progress read has no snapshot to compare against, so it can
  // share the watched-shows request Home already started. Once a snapshot
  // exists, a stale list must still discard an in-flight read.
  if (!keepInFlight) {
    traktWatchedShowsGeneration++;
  }
  traktWatchedShowsCache = null;
}

function invalidateTraktWatchedCaches() {
  invalidateTraktWatchedMoviesCache();
  invalidateTraktWatchedShowsCache();
}

function isSeriesWatchedItem(item = {}) {
  const type = String(item?.contentType || "").toLowerCase();
  return (
    type === "series" ||
    type === "tv" ||
    type === "show" ||
    item?.season != null ||
    item?.episode != null
  );
}

// Android refreshNow() after a watch action: refetch only the watched list the
// action touched and force the next Continue Watching reconciliation.
function invalidateTraktWatchedForItems(items = []) {
  const list = Array.isArray(items) ? items : [];
  const shows = list.some(isSeriesWatchedItem);
  const movies = list.some((item) => !isSeriesWatchedItem(item));
  if (movies) invalidateTraktWatchedMoviesCache();
  if (shows) invalidateTraktWatchedShowsCache();
  requestTraktRefreshAfterWatchAction({ movies, shows });
}

function watchedAccountKey(profileId) {
  const auth = TraktAuthStore.get(profileId);
  return JSON.stringify([
    auth.userSlug || auth.username || "",
    auth.userSlug || auth.username ? "" : auth.refreshToken
  ]);
}

async function getTraktWatchedMovies() {
  if (!shouldUseTrakt()) {
    return [];
  }

  const profileId = activeProfileId();
  const revision = ProfileManager.getActiveProfileRevision?.();
  const accountKey = watchedAccountKey(profileId);
  const current = () =>
    revision === ProfileManager.getActiveProfileRevision?.() &&
    activeProfileId() === profileId &&
    shouldUseTrakt() &&
    watchedAccountKey(profileId) === accountKey;
  const now = Date.now();
  if (
    traktWatchedMoviesCache?.profileId === profileId &&
    traktWatchedMoviesCache.accountKey === accountKey &&
    now - Number(traktWatchedMoviesCache.fetchedAt || 0) < TRAKT_WATCHED_MOVIES_CACHE_TTL_MS
  ) {
    return traktWatchedMoviesCache.items;
  }
  if (
    traktWatchedMoviesInFlight?.profileId === profileId &&
    traktWatchedMoviesInFlight.revision === revision &&
    traktWatchedMoviesInFlight.accountKey === accountKey
  ) {
    return traktWatchedMoviesInFlight.promise;
  }

  const promise = TraktAuthService.fetchWatchedMovies()
    .then((items) => {
      if (!current() || traktWatchedMoviesInFlight?.promise !== promise) return [];
      const normalizedItems = Array.isArray(items) ? items : [];
      traktWatchedMoviesCache = {
        accountKey,
        profileId,
        fetchedAt: Date.now(),
        items: normalizedItems
      };
      return normalizedItems;
    })
    .catch((error) => {
      console.warn("Trakt watched movies lookup failed", error);
      return current() &&
        traktWatchedMoviesCache?.profileId === profileId &&
        traktWatchedMoviesCache.accountKey === accountKey &&
        Array.isArray(traktWatchedMoviesCache.items)
        ? traktWatchedMoviesCache.items
        : [];
    })
    .finally(() => {
      if (traktWatchedMoviesInFlight?.promise === promise) {
        traktWatchedMoviesInFlight = null;
      }
    });
  traktWatchedMoviesInFlight = { profileId, accountKey, revision, promise };
  return promise;
}

async function getTraktWatchedShows({ strict = false } = {}) {
  if (!shouldUseTrakt()) {
    return [];
  }

  const profileId = activeProfileId();
  const generation = traktWatchedShowsGeneration;
  const revision = ProfileManager.getActiveProfileRevision?.();
  const accountKey = watchedAccountKey(profileId);
  const fallback = (error) => {
    if (strict) throw error;
    console.warn("Trakt watched shows lookup failed", error);
    return traktWatchedShowsCache?.profileId === profileId &&
      traktWatchedShowsCache.accountKey === accountKey
      ? traktWatchedShowsCache.items
      : [];
  };
  const now = Date.now();
  if (
    traktWatchedShowsCache?.profileId === profileId &&
    traktWatchedShowsCache.accountKey === accountKey &&
    now - Number(traktWatchedShowsCache.fetchedAt || 0) < TRAKT_WATCHED_MOVIES_CACHE_TTL_MS
  ) {
    return traktWatchedShowsCache.items;
  }
  if (
    traktWatchedShowsInFlight?.profileId === profileId &&
    traktWatchedShowsInFlight.accountKey === accountKey &&
    traktWatchedShowsInFlight.revision === revision &&
    traktWatchedShowsInFlight.generation === generation
  ) {
    return traktWatchedShowsInFlight.promise.catch(fallback);
  }

  const promise = TraktAuthService.fetchWatchedShows()
    .then((items) => {
      const currentAccountKey = watchedAccountKey(profileId);
      if (
        revision !== ProfileManager.getActiveProfileRevision?.() ||
        generation !== traktWatchedShowsGeneration ||
        profileId !== activeProfileId() ||
        currentAccountKey !== accountKey ||
        !shouldUseTrakt()
      ) {
        throw new Error("Obsolete Trakt watched shows request");
      }
      if (!Array.isArray(items)) throw new Error("Invalid Trakt watched shows response");
      const normalizedItems = items;
      traktWatchedShowsCache = {
        profileId,
        accountKey,
        fetchedAt: Date.now(),
        items: normalizedItems
      };
      return normalizedItems;
    })
    .finally(() => {
      if (traktWatchedShowsInFlight?.promise === promise) {
        traktWatchedShowsInFlight = null;
      }
    });
  traktWatchedShowsInFlight = { profileId, accountKey, generation, revision, promise };
  return promise.catch(fallback);
}

function toTraktWatchedShowEpisodeItems(show = {}) {
  if (!show?.contentId || !Array.isArray(show.seasons)) {
    return [];
  }
  const fallbackWatchedAt = show.lastWatchedAt
    ? new Date(show.lastWatchedAt).getTime()
    : Date.now();
  const watchedAt = Number.isFinite(fallbackWatchedAt) ? fallbackWatchedAt : Date.now();
  const items = [];
  show.seasons.forEach((season) => {
    const seasonNumber = Number(season?.number || 0);
    if (seasonNumber <= 0) {
      return;
    }
    (season?.episodes || []).forEach((episode) => {
      const episodeNumber = Number(episode?.number || 0);
      if (episodeNumber <= 0 || Number(episode?.plays || 0) <= 0) {
        return;
      }
      const episodeWatchedAt = episode?.lastWatchedAt
        ? new Date(episode.lastWatchedAt).getTime()
        : watchedAt;
      items.push({
        type: "series",
        contentType: "series",
        contentId: show.contentId,
        title: show.title,
        year: show.year,
        imdbId: show.imdbId,
        tmdbId: show.tmdbId,
        traktId: show.traktId,
        slug: show.slug || null,
        season: seasonNumber,
        episode: episodeNumber,
        watchedAt: Number.isFinite(episodeWatchedAt) ? episodeWatchedAt : watchedAt,
        source: "trakt_show_progress"
      });
    });
  });
  return items;
}

const watchedItemsSyncTimers = new Map();
const watchedItemsSyncInFlightByProfile = new Map();
let watchedItemsSyncGeneration = 0;

function queueWatchedItemsCloudSync(profileId = activeProfileId(), delayMs = 250) {
  const profileKey = String(profileId || "1");
  const generation = watchedItemsSyncGeneration;
  const existingTimer = watchedItemsSyncTimers.get(profileKey);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }
  const timerId = setTimeout(() => {
    if (generation !== watchedItemsSyncGeneration) {
      return;
    }
    watchedItemsSyncTimers.delete(profileKey);
    const runPush = async () => {
      if (generation !== watchedItemsSyncGeneration) {
        return;
      }
      const inFlight = watchedItemsSyncInFlightByProfile.get(profileKey);
      if (inFlight) {
        await inFlight.catch(() => false);
      }
      if (generation !== watchedItemsSyncGeneration) {
        return;
      }
      const pushPromise = import("../../core/profile/watchedItemsSyncService.js")
        .then(({ WatchedItemsSyncService }) => WatchedItemsSyncService.push(profileId))
        .catch((error) => {
          console.warn("Watched items cloud sync enqueue failed", error);
          return false;
        })
        .finally(() => {
          if (watchedItemsSyncInFlightByProfile.get(profileKey) === pushPromise) {
            watchedItemsSyncInFlightByProfile.delete(profileKey);
          }
        });
      watchedItemsSyncInFlightByProfile.set(profileKey, pushPromise);
      const didPush = await pushPromise;
      if (generation !== watchedItemsSyncGeneration) {
        return;
      }
      if (!didPush) {
        const retryDelayMs = getSyncBackoffRemainingMs();
        if (retryDelayMs > 0) {
          queueWatchedItemsCloudSync(profileId, Math.max(5000, retryDelayMs));
        }
      }
    };
    void runPush();
  }, delayMs);
  watchedItemsSyncTimers.set(profileKey, timerId);
}

function stopWatchedItemsCloudSync({ waitForInFlight = true } = {}) {
  const pending = waitForInFlight ? [...watchedItemsSyncInFlightByProfile.values()] : [];
  watchedItemsSyncGeneration += 1;
  watchedItemsSyncTimers.forEach((timerId) => clearTimeout(timerId));
  watchedItemsSyncTimers.clear();
  watchedItemsSyncInFlightByProfile.clear();
  if (!waitForInFlight || pending.length === 0) {
    return Promise.resolve(true);
  }
  return Promise.allSettled(pending).then(() => true);
}

registerSessionTeardownHandler?.(({ waitForInFlight = true } = {}) =>
  stopWatchedItemsCloudSync({ waitForInFlight })
);

function matchesWatchedTarget(item = {}, contentId, options = null) {
  const targetContentId = String(contentId || "").trim();
  if (
    !targetContentId ||
    !watchedItemsShareIdentity(item, { ...options, contentId: targetContentId })
  ) {
    return false;
  }
  const targetSeason =
    options?.season == null || options?.season === "" ? null : Number(options.season);
  const targetEpisode =
    options?.episode == null || options?.episode === "" ? null : Number(options.episode);
  if (options?.rootOnly === true) {
    return item.season == null && item.episode == null;
  }
  const hasScopedEpisode = targetSeason != null || targetEpisode != null;
  if (!hasScopedEpisode) {
    return true;
  }
  return item.season === targetSeason && item.episode === targetEpisode;
}

async function deleteWatchedItemsFromCloud(items = [], profileId = activeProfileId()) {
  if (!items.length) {
    return false;
  }
  try {
    const { WatchedItemsSyncService } =
      await import("../../core/profile/watchedItemsSyncService.js");
    return WatchedItemsSyncService.deleteItems(items, profileId);
  } catch (error) {
    console.warn("Watched items cloud delete failed", error);
    return false;
  }
}

async function writeWatchedItemsToProviders(items = [], mdbScope = null) {
  let succeeded = true;
  const profileId = activeProfileId();
  const validItems = (Array.isArray(items) ? items : []).filter((item) => item?.contentId);
  if (!validItems.length) {
    return;
  }
  const writes = [];
  if (isSimklConnected()) {
    writes.push(
      SimklSyncService.markWatchedBatch(validItems).catch((error) => {
        console.warn("Simkl watched history write failed", error);
      })
    );
  }
  const mdbListIsAuthoritative =
    TraktSettingsStore.get().watchProgressSource === WatchProgressSource.MDBLIST;
  if (mdbScope) {
    writes.push(
      MdbListTracking.writeHistory(validItems, false, mdbScope).catch((error) => {
        if (mdbListIsAuthoritative) {
          succeeded = false;
        }
        console.warn("MDBList watched history write failed", error.code || error.message);
      })
    );
  }
  if (isTraktConnected()) {
    writes.push(
      writeTraktHistoryBatch(validItems, false).catch((error) => {
        console.warn("Trakt watched history write failed", error);
      })
    );
  }
  await Promise.all(writes);
  if (activeProfileId() !== profileId) return;
  return succeeded;
}

/** Android addonEpisodeVideoId: the episode's own video id, else contentId:season:episode. */
function addonEpisodeVideoId(item = {}) {
  const videoId = String(item.videoId || "").trim();
  return videoId && videoId !== item.contentId
    ? videoId
    : `${item.contentId}:${item.season ?? 0}:${item.episode ?? 0}`;
}

/** Android emitAddonWatchedEvents: one event per title, its episodes in chunks of 100. */
function emitAddonWatchedEvents(items = [], action) {
  const groups = new Map();
  items.forEach((item) => {
    if (!item?.contentId) return;
    const type = String(
      item.contentType || item.type || (item.season != null ? "series" : "movie")
    );
    const key = `${type}\u0000${item.contentId}`;
    if (!groups.has(key)) groups.set(key, { type, contentId: item.contentId, items: [] });
    groups.get(key).items.push(item);
  });
  groups.forEach(({ type, contentId, items: groupItems }) => {
    const episodes = groupItems.filter((item) => item.season != null || item.episode != null);
    if (episodes.length < groupItems.length) {
      AddonEventDispatcher.library(type, contentId, action);
    } else {
      AddonEventDispatcher.libraryVideos(
        type,
        contentId,
        action,
        episodes.map(addonEpisodeVideoId)
      );
    }
  });
}

// Android TraktSnapshotProjection.showIdSiblings: when one alias belongs to
// two watched shows it is ambiguous and must not collapse separate seasons.
export function buildTraktShowIdSiblings(shows = []) {
  const siblings = new Map();
  (Array.isArray(shows) ? shows : []).forEach((show) => {
    const keys = Array.from(watchedItemIdentityValues({ ...show, type: "series" })).filter(Boolean);
    if (keys.length <= 1) return;
    keys.forEach((key) => {
      if (siblings.has(key)) {
        const existing = siblings.get(key);
        existing.clear();
        existing.add("__ambiguous__");
        return;
      }
      siblings.set(key, new Set(keys.filter((value) => value !== key)));
    });
  });
  const result = {};
  siblings.forEach((group, alias) => {
    if (group.size) result[alias] = Array.from(group);
  });
  return result;
}

class WatchedItemsRepository {
  async getAll(limit = 2000, profileId = activeProfileId(), { localOnly = false } = {}) {
    const local = WatchedItemsStore.listForProfile(profileId);
    if (localOnly || String(profileId) !== activeProfileId())
      return limitWatchedItems(local, limit);
    const revision = ProfileManager.getActiveProfileRevision?.();
    const current = () =>
      revision === ProfileManager.getActiveProfileRevision?.() &&
      activeProfileId() === String(profileId);
    if (
      TraktSettingsStore.get().watchProgressSource === WatchProgressSource.MDBLIST &&
      MdbListAccount.connected()
    ) {
      const remote = await MdbListTracking.getWatchedItems();
      if (!current()) return [];
      return limitWatchedItems(
        [...remote, ...local.filter((item) => !mdbMutationTarget(item))],
        limit
      );
    }
    if (shouldUseTrakt()) {
      const [remoteMovies, remoteShows] = await Promise.all([
        getTraktWatchedMovies(),
        getTraktWatchedShows()
      ]);
      if (!current() || !shouldUseTrakt()) return [];
      const remote = [
        ...remoteMovies,
        ...remoteShows.flatMap((show) => toTraktWatchedShowEpisodeItems(show))
      ];
      const remoteKeys = new Set(remote.flatMap(watchedIdentityKeys));
      return limitWatchedItems(
        [
          ...remote,
          ...local.filter((item) => !watchedIdentityKeys(item).some((key) => remoteKeys.has(key)))
        ],
        limit
      );
    }
    // Android reads the whole Nuvio history: a cut one shows watched episodes as unwatched.
    if (!shouldUseSimkl()) return local;
    const remote = await SimklSyncService.getWatchedItems().catch(() => []);
    if (!current() || !shouldUseSimkl()) return [];
    const remoteKeys = new Set(remote.flatMap(watchedIdentityKeys));
    return limitWatchedItems(
      [
        ...remote,
        ...local.filter((item) => !watchedIdentityKeys(item).some((key) => remoteKeys.has(key)))
      ],
      limit
    );
  }

  async isWatched(contentId, options = {}) {
    const allowEpisodeEntries = Boolean(options?.allowEpisodeEntries);
    const all = await this.getAll(
      TraktSettingsStore.get().watchProgressSource === WatchProgressSource.MDBLIST &&
        MdbListAccount.connected()
        ? Infinity
        : 2000
    );
    return all.some((item) => {
      if (!watchedItemsShareIdentity(item, { ...options, contentId })) {
        return false;
      }
      if (options.season != null && options.episode != null)
        return (
          Number(item.season) === Number(options.season) &&
          Number(item.episode) === Number(options.episode)
        );
      return allowEpisodeEntries || (item.season == null && item.episode == null);
    });
  }

  async mark(item, options = {}) {
    if (!item?.contentId) return false;
    const result = await this.markBatch([item], options);
    return result.succeeded.length === 1;
  }

  async markBatch(items = [], options = {}) {
    const validItems = (Array.isArray(items) ? items : []).filter((item) => item?.contentId);
    const profileId = activeProfileId();
    const mdbScope = MdbListAccount.connected() ? MdbListAccount.scope() : null;
    const normalizedItems = validItems.map((item) => ({
      ...item,
      season: item.season == null || item.season === "" ? null : Number(item.season),
      episode: item.episode == null || item.episode === "" ? null : Number(item.episode),
      watchedAt: item.watchedAt || Date.now()
    }));
    const previous = WatchedItemsStore.listForProfile(profileId).filter((entry) =>
      normalizedItems.some(
        (item) =>
          entry.contentId === item.contentId &&
          entry.season === (item.season ?? null) &&
          entry.episode === (item.episode ?? null)
      )
    );
    const operation = beginManualWatched(normalizedItems, previous, profileId);
    WatchedItemsStore.upsertMany(normalizedItems, profileId);
    notifyLibraryStatusInputsChanged(profileId);
    if (options.skipTrackingWrite !== true) {
      // Android: a manual mark tells the Stremio add-ons that declare "library",
      // only for what was not watched before.
      emitAddonWatchedEvents(
        normalizedItems.filter(
          (item) =>
            !previous.some(
              (entry) =>
                entry.contentId === item.contentId &&
                entry.season === (item.season ?? null) &&
                entry.episode === (item.episode ?? null)
            )
        ),
        AddonLibraryAction.WATCHED
      );
    }
    captureManualWatched(operation);
    invalidateTraktWatchedForItems(normalizedItems);
    const succeeded =
      options.skipTrackingWrite === true || options.skipServerWrite === true
        ? normalizedItems
        : await applyManualServerWatched(normalizedItems, true, operation);
    if (options.skipTrackingWrite === true || options.skipServerWrite === true)
      finishManualWatched(operation, normalizedItems, normalizedItems, true);
    let providerSucceeded = true;
    if (options.skipTrackingWrite !== true && activeProfileId() === profileId) {
      providerSucceeded = await writeWatchedItemsToProviders(
        succeeded.filter((item) => manualWatchedCurrent(operation, item)),
        mdbScope
      );
    }
    invalidateTraktWatchedForItems(normalizedItems);
    queueWatchedItemsCloudSync(profileId);
    const current = succeeded.filter((item) => manualWatchedCurrent(operation, item));
    return {
      ok: providerSucceeded && current.length === normalizedItems.length,
      succeeded: providerSucceeded ? current : []
    };
  }

  async unmark(contentId, options = null) {
    const pid = activeProfileId();
    const mdbScope = MdbListAccount.connected() ? MdbListAccount.scope() : null;
    const removedItems = WatchedItemsStore.listForProfile(pid).filter((item) =>
      matchesWatchedTarget(item, contentId, options)
    );
    const targets = removedItems.length
      ? removedItems.map((item) => ({
          ...options,
          ...item,
          videoId: item.videoId || options?.videoId || null
        }))
      : [
          {
            ...options,
            contentId,
            contentType: options?.contentType || "movie",
            season: options?.season ?? null,
            episode: options?.episode ?? null
          }
        ];
    const operation = beginManualWatched(targets, removedItems, pid);
    if (options?.skipTrackingWrite !== true && removedItems.length) {
      // Android: unmarking a whole title sends one event for it, an episode its video id.
      const wholeTitle = options?.season == null && options?.episode == null;
      emitAddonWatchedEvents(
        wholeTitle
          ? [
              {
                contentId,
                contentType: options?.contentType || removedItems[0]?.contentType || "movie"
              }
            ]
          : removedItems,
        AddonLibraryAction.UNWATCHED
      );
    }
    // Remove the local state first, matching Android's optimistic removal path.
    if (removedItems.length) {
      const remaining = WatchedItemsStore.listForProfile(pid).filter(
        (item) => !matchesWatchedTarget(item, contentId, options)
      );
      WatchedItemsStore.replaceForProfile(pid, remaining);
      notifyLibraryStatusInputsChanged(pid);
    } else {
      WatchedItemsStore.remove(contentId, pid, options);
    }
    invalidateTraktWatchedForItems(targets);

    captureManualWatched(operation);
    if (options?.skipTrackingWrite !== true && options?.skipServerWrite !== true) {
      const succeeded = await applyManualServerWatched(targets, false, operation);
      if (succeeded.length !== targets.length) {
        invalidateTraktWatchedForItems(targets);
        queueWatchedItemsCloudSync(pid);
        return false;
      }
    }
    if (options?.skipTrackingWrite === true || options?.skipServerWrite === true)
      finishManualWatched(operation, targets, targets, false);
    const isCurrent = () =>
      activeProfileId() === pid && targets.every((item) => manualWatchedCurrent(operation, item));
    if (!isCurrent()) return false;

    if (mdbScope && options?.skipTrackingWrite !== true) {
      try {
        await MdbListTracking.writeHistory(
          options?.season == null &&
            options?.episode == null &&
            ["series", "show", "tv", "anime"].includes(options?.contentType)
            ? [{ ...options, contentId, season: null, episode: null }]
            : targets,
          true,
          mdbScope
        );
      } catch (error) {
        console.warn("MDBList watched history removal failed", error.code || error.message);
        return false;
      }
    }
    if (!isCurrent()) return false;
    if (isSimklConnected() && options?.skipTrackingWrite !== true) {
      const remoteMatches = removedItems.length
        ? []
        : (await SimklSyncService.getWatchedItems().catch(() => [])).filter((item) =>
            matchesWatchedTarget(item, contentId, options)
          );
      const targets = removedItems.length
        ? removedItems
        : remoteMatches.length
          ? remoteMatches
          : [
              {
                contentId,
                contentType: options?.contentType || "movie",
                season: options?.season ?? null,
                episode: options?.episode ?? null,
                videoId: options?.videoId || null
              }
            ];
      for (const item of targets) {
        if (!isCurrent()) return false;
        try {
          await SimklSyncService.unmarkWatched(item);
        } catch (error) {
          console.warn("Simkl watched history removal failed", error);
        }
      }
    }
    if (!isCurrent()) return false;
    if (isTraktConnected() && options?.skipTrackingWrite !== true) {
      const targets = removedItems.length
        ? removedItems
        : [
            {
              contentId,
              contentType: options?.contentType || "movie",
              title: options?.title,
              year: options?.year,
              season: options?.season ?? null,
              episode: options?.episode ?? null,
              videoId: options?.videoId || null,
              imdbId: options?.imdbId,
              tmdbId: options?.tmdbId,
              traktId: options?.traktId
            }
          ];
      for (const item of targets) {
        if (!isCurrent()) return false;
        try {
          await writeTraktHistory(item, true);
        } catch (error) {
          console.warn("Trakt watched history removal failed", error);
        }
      }
    }
    if (!isCurrent()) return false;
    await deleteWatchedItemsFromCloud(removedItems, pid);
    queueWatchedItemsCloudSync(pid);
    return targets.every((item) => manualWatchedCurrent(operation, item));
  }

  async replaceAll(items, profileId = activeProfileId()) {
    WatchedItemsStore.replaceForProfile(profileId, items || []);
    notifyLibraryStatusInputsChanged(profileId);
    invalidateTraktWatchedCaches();
  }

  async getRemoteTraktWatchedShows(options = {}) {
    return getTraktWatchedShows(options);
  }

  async getTraktShowIdSiblings() {
    if (!shouldUseTrakt()) return {};
    const shows = await getTraktWatchedShows().catch(() => []);
    return buildTraktShowIdSiblings(shows);
  }
}

export const watchedItemsRepository = new WatchedItemsRepository();
