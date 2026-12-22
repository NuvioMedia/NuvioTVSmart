import { LocalStore } from "../../core/storage/localStore.js";
import { ProfileManager } from "../../core/profile/profileManager.js";
import {
  SimklAnimeIdPreference,
  SimklRewatchMode,
  TraktSettingsStore
} from "../local/traktSettingsStore.js";
import { SimklAuthService } from "./simklAuthService.js";
import { simklRequest } from "./simklAuthService.js";
import { shouldMarkCompletedSeriesWatched } from "./simklCompletedSeries.js";
import {
  accountCaughtUpWithOptimisticRun,
  activeRewatchSessionId,
  activeRewatchSessionIdForEpisode,
  deriveSimklRewatchRuns,
  isRewatchRunCardItem,
  isRunningRewatchSession,
  isSimklRewatchPlanEligible,
  simklRewatchOutcome,
  markContinuesRunningRewatch,
  mergeOptimisticRewatchRuns,
  mergeRewatchSessions,
  rewatchedCatalogueEpisodesOf,
  rewatchRunMatches,
  rewatchSessionHolds,
  runningRewatchSessionsOf,
  shouldLoadSimklPlanForRewatches,
  shouldRecordSimklRewatchOnMark,
  simklHistoryWrites,
  SIMKL_REWATCH_SESSION_READ_DELAYS_MS
} from "./simklRewatchMode.js";
import { invalidateLibraryBadgeIndex } from "../../core/tracking/libraryBadgeIndex.js";

const STORE_KEY = "simklSyncState";
const SNAPSHOT_SCHEMA_VERSION = 4;
const AUTOMATIC_REFRESH_INTERVAL_MS = 15 * 60 * 1000;
// Keep the initial import identical to Android's current sync contract. The
// schema bump forces existing Smart TV snapshots to fetch the richer episode
// mapping once instead of continuing with the older bootstrap shape.
const BOOTSTRAP_QUERY =
  "extended=full_anime_seasons&episode_watched_at=yes&episode_tvdb_id=yes&include_all_episodes=yes&language=en";
const EXTENDED_QUERY =
  "extended=full_anime_seasons&episode_watched_at=yes&episode_tvdb_id=yes&include_all_episodes=yes&language=en";
const STATUS_DEFINITIONS = [
  {
    status: "watching",
    key: "simkl:status:watching",
    title: "Watching",
    titleKey: "library_status_watching",
    types: ["series"]
  },
  {
    status: "plantowatch",
    key: "simkl:status:plantowatch",
    title: "Plan to Watch",
    titleKey: "library_status_plan_to_watch",
    types: ["movie", "series"]
  },
  {
    status: "hold",
    key: "simkl:status:hold",
    title: "On Hold",
    titleKey: "library_status_on_hold",
    types: ["series"]
  },
  {
    status: "completed",
    key: "simkl:status:completed",
    title: "Completed",
    titleKey: "library_status_completed",
    types: ["movie", "series"],
    membershipDestination: false
  },
  {
    status: "dropped",
    key: "simkl:status:dropped",
    title: "Dropped",
    titleKey: "library_status_dropped",
    types: ["movie", "series"]
  }
];

let refreshInFlight = null;
const refreshStatusByProfile = new Map();
const refreshFailedByProfile = new Map();
const optimisticRewatchRunsByProfile = new Map();
const optimisticRewatchTimersByProfile = new Map();
const rewatchChangeListeners = new Set();
const OPTIMISTIC_REWATCH_TTL_MS = 30_000;
const REWATCH_ADOPTION_DELAYS = SIMKL_REWATCH_SESSION_READ_DELAYS_MS;

function optimisticRewatchMap(profileId = activeProfileId()) {
  const key = String(profileId || "1");
  let map = optimisticRewatchRunsByProfile.get(key);
  if (!map) {
    map = new Map();
    optimisticRewatchRunsByProfile.set(key, map);
  }
  return map;
}

function optimisticRewatchList(profileId = activeProfileId()) {
  return Array.from(optimisticRewatchMap(profileId).values());
}

function notifyRewatchChange(profileId, detail = {}) {
  const pid = String(profileId || "1");
  rewatchChangeListeners.forEach((listener) => {
    try {
      listener({ profileId: pid, ...detail });
    } catch (_) {}
  });
}

function clearOptimisticRewatchTimer(profileId, contentId = null) {
  const key = String(profileId || "1");
  const timers = optimisticRewatchTimersByProfile.get(key);
  if (!timers) return;
  if (contentId == null) {
    timers.forEach((timer) => clearTimeout(timer));
    optimisticRewatchTimersByProfile.delete(key);
    return;
  }
  const runKey = String(contentId || "").toLowerCase();
  const timer = timers.get(runKey);
  if (timer) clearTimeout(timer);
  timers.delete(runKey);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function rewatchCloseIds(media = {}, run = {}) {
  const source = media?.ids && typeof media.ids === "object" ? media.ids : {};
  const ids = {};
  Object.entries(source).forEach(([key, value]) => {
    if (value == null || value === "") return;
    const cleanKey = key === "simkl_id" ? "simkl" : key === "tmdb_id" ? "tmdb" : key;
    ids[cleanKey] = /^\d+$/.test(String(value)) && cleanKey !== "imdb" ? Number(value) : value;
  });
  if (!Object.keys(ids).length) {
    const id = String(run?.contentId || "");
    const match = id.match(/^(simkl|tmdb|tvdb|mal|kitsu|anidb|anilist):(\d+)$/i);
    if (match) {
      const key = match[1].toLowerCase();
      ids[key] = key === "imdb" ? match[2] : Number(match[2]);
    } else if (/^tt\d+$/i.test(id)) {
      ids.imdb = id;
    }
  }
  return ids;
}

function activeProfileId() {
  return String(ProfileManager.getActiveProfileId() || "1");
}

function setRefreshStatus(profileId, status) {
  refreshStatusByProfile.set(String(profileId || "1"), status);
}

function setRefreshFailed(profileId, failed) {
  refreshFailedByProfile.set(String(profileId || "1"), Boolean(failed));
}

function snapshotHasLoadedProgress(snapshot) {
  return Boolean(snapshot?.initialized && Number(snapshot?.lastSyncedAt || 0) > 0);
}

function emptySnapshot() {
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    initialized: false,
    watermark: null,
    activities: null,
    entries: [],
    playback: [],
    rewatchRuns: [],
    rewatchSessions: [],
    rewatchSessionsComplete: false,
    lastSyncedAt: 0,
    lastCheckedAt: 0
  };
}

// Snapshot reads happen on every scrobble and library render. Memoize the
// parsed envelope on the exact stored string so unchanged reads skip the parse;
// any write changes the string and invalidates it.
let envelopeCacheRaw = null;
let envelopeCacheValue = null;
// Projecting the full Simkl snapshot walks every watched episode and every
// playback session. Resume lookups call this on every detail open, so reuse
// the projection while the stored envelope is unchanged and rebuild it as soon
// as the snapshot raw string changes. Entries are keyed by profile id.
const progressProjectionCache = new Map();

function readEnvelopeRaw() {
  try {
    return localStorage.getItem(STORE_KEY);
  } catch (_) {
    return undefined;
  }
}

function readEnvelope() {
  const raw = readEnvelopeRaw();
  if (raw !== undefined && raw === envelopeCacheRaw && envelopeCacheValue) {
    return envelopeCacheValue;
  }

  let stored = null;
  if (raw === undefined) {
    stored = LocalStore.get(STORE_KEY, null);
  } else if (raw !== null) {
    try {
      stored = JSON.parse(raw);
    } catch (_) {
      stored = null;
    }
  }

  const envelope =
    stored && typeof stored === "object" && stored.profiles ? stored : { version: 1, profiles: {} };
  if (raw !== undefined) {
    envelopeCacheRaw = raw;
    envelopeCacheValue = envelope;
  }
  return envelope;
}

function writeEnvelope(envelope) {
  LocalStore.set(STORE_KEY, envelope);
  envelopeCacheRaw = null;
  envelopeCacheValue = null;
  progressProjectionCache.clear();
}

function getSnapshot(profileId = activeProfileId()) {
  const stored = readEnvelope().profiles[String(profileId)];
  return stored && typeof stored === "object"
    ? {
        ...emptySnapshot(),
        ...stored,
        entries: stored.entries || [],
        playback: stored.playback || []
      }
    : emptySnapshot();
}

function saveSnapshot(snapshot, profileId = activeProfileId()) {
  const envelope = readEnvelope();
  envelope.profiles[String(profileId)] = snapshot;
  writeEnvelope(envelope);
  invalidateLibraryBadgeIndex(profileId);
  return snapshot;
}

function clearSnapshot(profileId = activeProfileId()) {
  const envelope = readEnvelope();
  delete envelope.profiles[String(profileId)];
  writeEnvelope(envelope);
  invalidateLibraryBadgeIndex(profileId);
}

function mediaForEntry(entry = {}) {
  return entry.movie || entry.show || null;
}

function idValue(ids = {}, key) {
  const value = ids?.[key];
  if (value == null || value === "") return null;
  return String(value);
}

function simklId(ids = {}) {
  return idValue(ids, "simkl") || idValue(ids, "simkl_id");
}

export function canonicalContentId(media = {}, mediaType = "shows") {
  const ids = media.ids || {};
  const preference = TraktSettingsStore.get().simklAnimeIdPreference;
  const hasAnimeIds = ["mal", "kitsu", "anidb"].some((key) => Boolean(idValue(ids, key)));
  if (hasAnimeIds) {
    if (preference === SimklAnimeIdPreference.MAL) {
      if (idValue(ids, "mal")) return `mal:${idValue(ids, "mal")}`;
      if (idValue(ids, "kitsu")) return `kitsu:${idValue(ids, "kitsu")}`;
      if (idValue(ids, "anidb")) return `anidb:${idValue(ids, "anidb")}`;
    }
    if (preference === SimklAnimeIdPreference.KITSU) {
      if (idValue(ids, "kitsu")) return `kitsu:${idValue(ids, "kitsu")}`;
      if (idValue(ids, "mal")) return `mal:${idValue(ids, "mal")}`;
      if (idValue(ids, "anidb")) return `anidb:${idValue(ids, "anidb")}`;
    }
    if (preference === SimklAnimeIdPreference.TVDB && idValue(ids, "tvdb")) {
      return `tvdb:${idValue(ids, "tvdb")}`;
    }
  }
  if (idValue(ids, "imdb")) return idValue(ids, "imdb");
  for (const key of ["tmdb", "tvdb", "mal", "anidb", "anilist", "kitsu", "simkl"]) {
    const value = key === "simkl" ? simklId(ids) : idValue(ids, key);
    if (value) return `${key}:${value}`;
  }
  return null;
}

function entryMediaType(entry = {}) {
  if (entry.mediaType === "movies") return "movie";
  if (
    entry.mediaType === "anime" &&
    String(entry.anime_type || entry.animeType || "") === "movie"
  ) {
    return "movie";
  }
  return "series";
}

function entryStableKey(entry = {}) {
  const media = mediaForEntry(entry);
  if (!media) return null;
  const stableId = simklId(media.ids) || canonicalContentId(media, entry.mediaType);
  return stableId ? `${entry.mediaType || "shows"}:${stableId}` : null;
}

function flattenAllItems(payload = {}) {
  const entries = [];
  for (const type of ["shows", "movies", "anime"]) {
    const values = Array.isArray(payload?.[type]) ? payload[type] : [];
    values.forEach((entry) => entries.push({ ...entry, mediaType: type }));
  }
  return entries;
}

function mergeDelta(current = [], payload = {}) {
  const byKey = new Map();
  current.forEach((entry) => {
    const key = entryStableKey(entry);
    if (key) byKey.set(key, entry);
  });
  flattenAllItems(payload).forEach((entry) => {
    const key = entryStableKey(entry);
    if (key) byKey.set(key, entry);
  });
  return Array.from(byKey.values());
}

function reconcileCurrentIds(current = [], payload = {}) {
  const allowed = new Set(flattenAllItems(payload).map(entryStableKey).filter(Boolean));
  return current.filter((entry) => allowed.has(entryStableKey(entry)));
}

function domain(activities = {}, type) {
  return type === "shows" ? activities?.tv_shows || {} : activities?.[type] || {};
}

function anyDomainChanged(before, after, fields) {
  return ["shows", "movies", "anime"].some((type) =>
    fields.some((field) => domain(before, type)?.[field] !== domain(after, type)?.[field])
  );
}

async function fetchAllItems(path, profileId) {
  const { payload } = await simklRequest(path, { profileId });
  return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
}

const REWATCH_QUERY =
  "extended=full_anime_seasons&episode_tvdb_id=yes&allow_rewatch=yes&episode_watched_at=yes&language=en";

async function fetchRewatchSessions(profileId, dateFrom = null) {
  const entries = [];
  for (const type of ["shows", "anime"]) {
    const query = `${REWATCH_QUERY}${dateFrom ? `&date_from=${encodeURIComponent(dateFrom)}` : ""}`;
    const payload = await fetchAllItems(`/sync/all-items/${type}?${query}`, profileId);
    entries.push(...flattenAllItems(payload).filter((entry) => entry.mediaType === type));
  }
  return entries;
}

function hasRewatchActivityChanged(before, after) {
  if (!before) return true;
  return (
    JSON.stringify(before?.tv_shows || {}) !== JSON.stringify(after?.tv_shows || {}) ||
    JSON.stringify(before?.anime || {}) !== JSON.stringify(after?.anime || {})
  );
}

async function readRewatch(current, profileId) {
  const settings = TraktSettingsStore.get();
  const mode = settings.simklRewatchMode || SimklRewatchMode.OFF;
  const accountType = SimklAuthService.getCurrentAuthState().accountType;
  if (mode === SimklRewatchMode.OFF || !isSimklRewatchPlanEligible(accountType)) {
    const knownFinal = mode === SimklRewatchMode.OFF || accountType != null;
    return knownFinal
      ? { runs: [], sessions: [], sessionsComplete: false }
      : {
          runs: current?.rewatchRuns || [],
          sessions: current?.rewatchSessions || [],
          sessionsComplete: Boolean(current?.rewatchSessionsComplete)
        };
  }
  const dateFrom = current?.rewatchSessionsComplete ? current.watermark || null : null;
  try {
    const read = await fetchRewatchSessions(profileId, dateFrom);
    const sessions = dateFrom
      ? mergeRewatchSessions(read, current?.rewatchSessions || [])
      : mergeRewatchSessions(read, []);
    return {
      runs: deriveSimklRewatchRuns(sessions, true),
      sessions,
      sessionsComplete: true
    };
  } catch (_) {
    return {
      runs: current?.rewatchRuns || [],
      sessions: current?.rewatchSessions || [],
      sessionsComplete: Boolean(current?.rewatchSessionsComplete)
    };
  }
}

async function initialSync(profileId) {
  const { payload: activities } = await simklRequest("/sync/activities", { profileId });
  const entries = [];
  for (const type of ["shows", "movies", "anime"]) {
    const payload = await fetchAllItems(`/sync/all-items/${type}?${BOOTSTRAP_QUERY}`, profileId);
    entries.push(...flattenAllItems(payload).filter((entry) => entry.mediaType === type));
  }
  const { payload: playback } = await simklRequest("/sync/playback", { profileId });
  const rewatch = await readRewatch(null, profileId);
  const now = Date.now();
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    initialized: true,
    watermark: activities?.all || null,
    activities: activities || null,
    entries: Array.from(
      new Map(
        entries.map((entry) => [entryStableKey(entry), entry]).filter(([key]) => Boolean(key))
      ).values()
    ),
    playback: Array.isArray(playback) ? playback : [],
    rewatchRuns: rewatch.runs,
    rewatchSessions: rewatch.sessions,
    rewatchSessionsComplete: rewatch.sessionsComplete,
    lastSyncedAt: now,
    lastCheckedAt: now
  };
}

async function incrementalSync(current, profileId) {
  const { payload: activities } = await simklRequest("/sync/activities", { profileId });
  if (activities?.settings?.all && activities.settings.all !== current.activities?.settings?.all) {
    await SimklAuthService.fetchUserSettings(profileId).catch(() => null);
  }
  const settings = TraktSettingsStore.get();
  const mode = settings.simklRewatchMode || SimklRewatchMode.OFF;
  const accountType = SimklAuthService.getCurrentAuthState().accountType;
  const needsRewatchRead =
    !current.rewatchSessionsComplete &&
    mode !== SimklRewatchMode.OFF &&
    isSimklRewatchPlanEligible(accountType);
  if (activities?.all && activities.all === current.watermark && !needsRewatchRead) {
    return { ...current, activities, lastCheckedAt: Date.now() };
  }
  if (!current.watermark) return initialSync(profileId);
  let entries = current.entries || [];
  if (
    anyDomainChanged(current.activities, activities, [
      "rated_at",
      "plantowatch",
      "watching",
      "completed",
      "hold",
      "dropped"
    ])
  ) {
    const payload = await fetchAllItems(
      `/sync/all-items?date_from=${encodeURIComponent(current.watermark)}&${EXTENDED_QUERY}`,
      profileId
    );
    entries = mergeDelta(entries, payload);
  }
  if (anyDomainChanged(current.activities, activities, ["removed_from_list"])) {
    entries = reconcileCurrentIds(
      entries,
      await fetchAllItems("/sync/all-items?extended=simkl_ids_only", profileId)
    );
  }
  let playback = current.playback || [];
  if (anyDomainChanged(current.activities, activities, ["playback"])) {
    const result = await simklRequest("/sync/playback", { profileId });
    playback = Array.isArray(result.payload) ? result.payload : [];
  }
  const rewatch =
    needsRewatchRead ||
    !current.rewatchSessionsComplete ||
    hasRewatchActivityChanged(current.activities, activities)
      ? await readRewatch(current, profileId)
      : {
          runs: current.rewatchRuns || [],
          sessions: current.rewatchSessions || [],
          sessionsComplete: Boolean(current.rewatchSessionsComplete)
        };
  const now = Date.now();
  return {
    ...current,
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    watermark: activities?.all || current.watermark,
    activities: activities || current.activities,
    entries,
    playback,
    rewatchRuns: rewatch.runs,
    rewatchSessions: rewatch.sessions,
    rewatchSessionsComplete: rewatch.sessionsComplete,
    lastSyncedAt: now,
    lastCheckedAt: now
  };
}

function posterUrl(media = {}) {
  const path = String(media.poster || "").replace(/^\/+|\/+$/g, "");
  return path
    ? `https://wsrv.nl/?url=${encodeURIComponent(`https://simkl.in/posters/${path}_ca.webp`)}&q=90`
    : null;
}

function parseDate(value, fallback = 0) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function statusDefinitionForEntry(entry) {
  return STATUS_DEFINITIONS.find((definition) => definition.status === entry?.status) || null;
}

// Mirrors Android SimklLibraryEntry.destructiveRemovalImpacts: removing a Simkl
// entry clears watched history when it is in any status other than plan to
// watch, or carries watch data, and clears a rating when a rating value or
// rating timestamp is present.
export function destructiveRemovalImpacts(entry) {
  const impacts = [];
  if (!entry) return impacts;
  if (
    entry.status !== "plantowatch" ||
    entry.last_watched_at != null ||
    entry.last_watched != null ||
    Number(entry.watched_episodes_count) > 0 ||
    (entry.seasons || []).some((season) =>
      (season.episodes || []).some((episode) => episode.watched_at != null)
    )
  ) {
    impacts.push("watched_history");
  }
  if (entry.user_rating != null || entry.user_rated_at != null) {
    impacts.push("rating");
  }
  return impacts;
}

function toLibraryEntry(entry, snapshot) {
  const media = mediaForEntry(entry);
  const definition = statusDefinitionForEntry(entry);
  if (!media || !definition) return null;
  const contentId = canonicalContentId(media, entry.mediaType);
  if (!contentId) return null;
  const type = entryMediaType(entry);
  return {
    id: contentId,
    type,
    mediaCategory: entry.mediaType === "anime" ? "anime" : null,
    name: String(media.title || contentId),
    poster: posterUrl(media),
    background: null,
    description: "",
    releaseInfo: media.year == null ? "" : String(media.year),
    imdbRating: null,
    genres: [],
    addonBaseUrl: null,
    listKeys: [definition.key],
    listedAt:
      parseDate(entry.added_to_watchlist_at) ||
      parseDate(entry.last_watched_at) ||
      snapshot.lastSyncedAt ||
      0,
    traktRank: null,
    listMeta: {
      [definition.key]: {
        listedAt:
          parseDate(entry.added_to_watchlist_at) ||
          parseDate(entry.last_watched_at) ||
          snapshot.lastSyncedAt ||
          0,
        traktRank: null
      }
    },
    imdbId: idValue(media.ids, "imdb"),
    tmdbId: Number(idValue(media.ids, "tmdb")) || null,
    simklId: Number(simklId(media.ids)) || null,
    tvdbId: Number(idValue(media.ids, "tvdb")) || null,
    malId: Number(idValue(media.ids, "mal")) || null,
    kitsuId: Number(idValue(media.ids, "kitsu")) || null,
    anilistId: Number(idValue(media.ids, "anilist")) || null,
    anidbId: Number(idValue(media.ids, "anidb")) || null,
    externalIds: media.ids || null,
    year: media.year == null ? null : Number(media.year),
    trackingProviderId: "simkl"
  };
}

export function aliasesForMedia(media = {}, mediaType = "shows") {
  const aliases = new Set();
  const canonical = canonicalContentId(media, mediaType);
  if (canonical) aliases.add(canonical.toLowerCase());
  const ids = media.ids || {};
  for (const key of ["imdb", "tmdb", "tvdb", "mal", "anidb", "anilist", "kitsu", "simkl"]) {
    const value = key === "simkl" ? simklId(ids) : idValue(ids, key);
    if (!value) continue;
    aliases.add((key === "imdb" ? value : `${key}:${value}`).toLowerCase());
  }
  return aliases;
}

// Android SimklSnapshotProjection.showIdSiblings: every alias of an entry
// points at the other aliases of the same franchise, which lets the calendar
// collapse seasons that Simkl serves as separate entries.
export function buildSimklSiblings(snapshot = {}) {
  const groups = new Map();
  (Array.isArray(snapshot.entries) ? snapshot.entries : []).forEach((entry) => {
    const media = mediaForEntry(entry);
    if (!media) return;
    const aliases = Array.from(aliasesForMedia(media, entry.mediaType));
    if (aliases.length <= 1) return;
    const group = new Set();
    for (const alias of aliases) {
      const existing = groups.get(alias);
      if (!existing) continue;
      existing.forEach((value) => group.add(value));
    }
    aliases.forEach((alias) => group.add(alias));
    aliases.forEach((alias) => groups.set(alias, group));
  });
  const siblings = {};
  groups.forEach((group, alias) => {
    if (group.size <= 1) return;
    siblings[alias] = Array.from(group).filter((value) => value !== alias);
  });
  return siblings;
}

export function isSimklDroppedForContent(snapshot = {}, contentId = "") {
  const candidate = String(contentId || "")
    .trim()
    .toLowerCase();
  if (!candidate) return false;
  return (Array.isArray(snapshot.entries) ? snapshot.entries : []).some((entry) => {
    if (!["hold", "dropped"].includes(entry.status)) return false;
    const media = mediaForEntry(entry);
    return Boolean(media && aliasesForMedia(media, entry.mediaType).has(candidate));
  });
}

/**
 * True when the viewer still has episodes of `entry` ahead of them.
 *
 * The Watching list alone is too narrow. Simkl moves an entry to Completed the moment its last
 * aired episode is watched - so a show followed weekly sits at Completed between airings and would
 * drop out until the viewer manually put it back. Every entry carries its own episode counts,
 * which answer the question directly: aired episodes are the total minus the ones not yet out,
 * and anything above what has been watched is still owed to the viewer.
 *
 * On Hold and Dropped are explicit opt-outs, matching Android TV's Continue Watching projection.
 */
function entryHasEpisodesAhead(entry = {}) {
  if (["hold", "dropped"].includes(entry.status)) return false;
  if (entry.status === "watching") return true;
  const total = Number(entry.total_episodes_count || 0);
  const notAired = Number(entry.not_aired_episodes_count || 0);
  const watched = Number(entry.watched_episodes_count || 0);
  if (!total) return false;
  return total - notAired - watched > 0;
}

/**
 * True when any Simkl entry behind `contentId` still has episodes ahead of the viewer.
 *
 * Simkl splits a franchise into one entry per season, cour or arc, while a meta addon serves the
 * whole run under a single ID. Finishing one entry therefore leaves plenty of episodes ahead in the
 * addon's list, and Next Up - which only asks "is there an episode after the furthest one watched?"
 * - keeps offering them. Grouping by alias means a franchise counts as unfinished while any of its
 * entries is, which is what the viewer sees on Simkl.
 *
 * Answers true when the snapshot holds no entries at all, so a profile without Simkl behaves as
 * before.
 */
function isTrackedAsWatching(snapshot, contentId) {
  const entries = snapshot?.entries || [];
  if (!entries.length) return true;
  const candidate = String(contentId || "")
    .trim()
    .toLowerCase();
  if (!candidate) return true;
  return entries.some((entry) => {
    if (!entryHasEpisodesAhead(entry)) return false;
    const media = mediaForEntry(entry);
    if (!media) return false;
    return aliasesForMedia(media, entry.mediaType).has(candidate);
  });
}

function parseContentId(contentId) {
  const raw = String(contentId || "").trim();
  if (!raw) return {};
  if (/^tt\d+$/i.test(raw)) return { imdb: raw };
  const match = raw.match(/^(simkl|imdb|tmdb|tvdb|mal|anidb|anilist|kitsu):(.+)$/i);
  return match ? { [match[1].toLowerCase()]: match[2] } : {};
}

function findEntry(snapshot, item = {}) {
  const candidates = [item.itemId, item.id, item.contentId, item.imdbId && String(item.imdbId)]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());
  return (snapshot.entries || []).find((entry) => {
    const media = mediaForEntry(entry);
    if (!media) return false;
    const aliases = aliasesForMedia(media, entry.mediaType);
    return candidates.some((candidate) => aliases.has(candidate));
  });
}

function externalIds(item = {}, fallbackEntry = null) {
  const parsed = parseContentId(item.itemId || item.id || item.contentId);
  const media = mediaForEntry(fallbackEntry || {}) || {};
  const values = {
    simkl: item.simklId ?? parsed.simkl ?? simklId(media.ids),
    imdb: item.imdbId || parsed.imdb || idValue(media.ids, "imdb"),
    tmdb: item.tmdbId ?? parsed.tmdb ?? idValue(media.ids, "tmdb"),
    tvdb: item.tvdbId ?? parsed.tvdb ?? idValue(media.ids, "tvdb"),
    mal: item.malId ?? parsed.mal ?? idValue(media.ids, "mal"),
    anidb: item.anidbId ?? parsed.anidb ?? idValue(media.ids, "anidb"),
    anilist: item.anilistId ?? parsed.anilist ?? idValue(media.ids, "anilist"),
    kitsu: item.kitsuId ?? parsed.kitsu ?? idValue(media.ids, "kitsu")
  };
  return Object.fromEntries(
    Object.entries(values)
      .filter(([, value]) => value != null && value !== "")
      .map(([key, value]) => [
        key,
        /^\d+$/.test(String(value)) && key !== "imdb" ? Number(value) : value
      ])
  );
}

function mutationMedia(item = {}, fallbackEntry = null) {
  const media = mediaForEntry(fallbackEntry || {}) || {};
  return {
    title: item.title || item.name || media.title || undefined,
    year: item.year == null ? media.year : Number(item.year),
    ids: externalIds(item, fallbackEntry)
  };
}

function isMovieItem(item = {}, fallbackEntry = null) {
  if (fallbackEntry) return entryMediaType(fallbackEntry) === "movie";
  return (
    String(item.itemType || item.type || item.contentType || "movie").toLowerCase() === "movie"
  );
}

function historyMutationBody(item, fallbackEntry, includeWatchedAt, rewatch = {}) {
  const animeVideo = String(item.videoId || "").match(/^(mal|anidb|anilist|kitsu):(\d+):(\d+)/i);
  const media = animeVideo
    ? {
        title: item.title || mediaForEntry(fallbackEntry || {})?.title || undefined,
        year: item.year == null ? mediaForEntry(fallbackEntry || {})?.year : Number(item.year),
        ids: { [animeVideo[1].toLowerCase()]: Number(animeVideo[2]) }
      }
    : mutationMedia(item, fallbackEntry);
  const rewatchFields = {
    ...(rewatch.isRewatch ? { is_rewatch: true } : {}),
    ...(rewatch.rewatchId != null ? { rewatch_id: Number(rewatch.rewatchId) } : {})
  };
  const watchedAt = includeWatchedAt ? new Date(item.watchedAt || Date.now()).toISOString() : null;
  if (isMovieItem(item, fallbackEntry)) {
    return {
      movies: [
        {
          ...media,
          ...(watchedAt ? { watched_at: watchedAt } : {}),
          ...(includeWatchedAt ? rewatchFields : {})
        }
      ],
      shows: []
    };
  }
  const season = animeVideo ? null : item.season == null ? null : Number(item.season);
  const episode = animeVideo
    ? Number(animeVideo[3])
    : item.episode == null
      ? null
      : Number(item.episode);
  if (episode == null) {
    // A show-level history write marks every episode, including unknown ones.
    // Keep show-level removal supported, but only add concrete episodes.
    if (includeWatchedAt) return { movies: [], shows: [] };
    return {
      movies: [],
      shows: [{ ...media, ...(includeWatchedAt ? { status: "completed" } : {}) }]
    };
  }
  if (
    includeWatchedAt &&
    (!Number.isInteger(episode) ||
      episode <= 0 ||
      (season != null && (!Number.isInteger(season) || season < 0)))
  ) {
    return { movies: [], shows: [] };
  }
  const episodeValue = {
    number: episode,
    ...(watchedAt ? { watched_at: watchedAt } : {})
  };
  return {
    movies: [],
    shows: [
      season == null
        ? { ...media, episodes: [episodeValue], ...rewatchFields }
        : { ...media, seasons: [{ number: season, episodes: [episodeValue] }], ...rewatchFields }
    ]
  };
}

function mutationMediaKey(media = {}) {
  const ids = Object.entries(media.ids || {}).sort(([left], [right]) =>
    String(left).localeCompare(String(right))
  );
  return ids.length
    ? JSON.stringify(ids)
    : `${String(media.title || "").toLowerCase()}::${String(media.year || "")}`;
}

function mergeSimklShow(target, source) {
  const merged = { ...target, ...source };
  const directEpisodes = new Map(
    (target.episodes || []).map((episode) => [Number(episode.number), episode])
  );
  (source.episodes || []).forEach((episode) => {
    directEpisodes.set(Number(episode.number), episode);
  });
  if (directEpisodes.size) {
    merged.episodes = Array.from(directEpisodes.values()).sort(
      (left, right) => left.number - right.number
    );
  }

  const seasons = new Map(
    (target.seasons || []).map((season) => [
      Number(season.number),
      { ...season, episodes: [...(season.episodes || [])] }
    ])
  );
  (source.seasons || []).forEach((season) => {
    const seasonNumber = Number(season.number);
    const current = seasons.get(seasonNumber) || { number: seasonNumber, episodes: [] };
    const episodes = new Map(
      (current.episodes || []).map((episode) => [Number(episode.number), episode])
    );
    (season.episodes || []).forEach((episode) => {
      episodes.set(Number(episode.number), episode);
    });
    current.episodes = Array.from(episodes.values()).sort(
      (left, right) => left.number - right.number
    );
    seasons.set(seasonNumber, current);
  });
  if (seasons.size) {
    merged.seasons = Array.from(seasons.values()).sort((left, right) => left.number - right.number);
  }
  return merged;
}

function mergeSimklHistoryBodies(bodies = []) {
  const movies = new Map();
  const shows = new Map();
  bodies.forEach((body) => {
    (body?.movies || []).forEach((movie) => {
      const key = mutationMediaKey(movie);
      movies.set(key, movies.has(key) ? { ...movies.get(key), ...movie } : movie);
    });
    (body?.shows || []).forEach((show) => {
      const key = mutationMediaKey(show);
      shows.set(key, shows.has(key) ? mergeSimklShow(shows.get(key), show) : show);
    });
  });
  return {
    movies: Array.from(movies.values()),
    shows: Array.from(shows.values())
  };
}

function progressFromPlayback(session, snapshot) {
  const media = session?.movie || session?.anime || session?.show;
  if (!media) return null;
  const mediaType = session.movie ? "movies" : session.anime ? "anime" : "shows";
  const isMovie = Boolean(session.movie || (session.anime && !session.episode));
  const contentId = canonicalContentId(media, mediaType);
  if (!contentId) return null;
  const episode = session.episode || {};
  const seasonNumber = episode.tvdb_season ?? episode.season ?? null;
  const episodeNumber = episode.tvdb_number ?? episode.number ?? null;
  if (!isMovie && episodeNumber == null) return null;
  const progress = Math.max(0, Math.min(100, Number(session.progress || 0)));
  const durationMs = Math.max(0, Number(media.runtime || 0)) * 60000;
  return {
    contentId,
    videoId: isMovie ? contentId : `${contentId}:${seasonNumber || 0}:${episodeNumber}`,
    contentType: isMovie ? "movie" : "series",
    title: String(media.title || contentId),
    year: media.year == null ? null : Number(media.year),
    imdbId: idValue(media.ids, "imdb"),
    tmdbId: Number(idValue(media.ids, "tmdb")) || null,
    source: "simkl_playback",
    updatedAt: parseDate(session.paused_at || session.watched_at, snapshot.lastSyncedAt),
    // Simkl keeps only a percentage: the player seeks to it on the stream's own duration.
    positionMs: 0,
    durationMs,
    progressPercent: progress,
    profileId: activeProfileId(),
    season: seasonNumber == null ? null : Number(seasonNumber),
    episode: episodeNumber == null ? null : Number(episodeNumber),
    seasonNumber: seasonNumber == null ? null : Number(seasonNumber),
    episodeNumber: episodeNumber == null ? null : Number(episodeNumber),
    episodeTitle: episode.title || null,
    poster: posterUrl(media),
    simklPlaybackId: session.id == null ? null : Number(session.id),
    isProviderPlaybackPosition: true,
    trackingProviderId: "simkl"
  };
}

function watchedProjection(snapshot) {
  const items = [];
  const historyItems = [];
  const watchedShowSeedItems = [];
  (snapshot.entries || []).forEach((entry) => {
    const media = mediaForEntry(entry);
    if (!media) return;
    const contentId = canonicalContentId(media, entry.mediaType);
    if (!contentId) return;
    const type = entryMediaType(entry);
    const base = {
      contentId,
      contentType: type,
      title: String(media.title || contentId),
      poster: posterUrl(media),
      year: media.year == null ? null : Number(media.year),
      imdbId: idValue(media.ids, "imdb"),
      tmdbId: Number(idValue(media.ids, "tmdb")) || null,
      trackingProviderId: "simkl"
    };
    if (type === "movie") {
      if (entry.last_watched_at || entry.status === "completed") {
        const watchedAt = parseDate(entry.last_watched_at, snapshot.lastSyncedAt);
        items.push({ ...base, watchedAt });
        historyItems.push({
          ...base,
          videoId: contentId,
          source: "simkl_history",
          updatedAt: watchedAt,
          positionMs: 0,
          durationMs: 0,
          progressPercent: 100,
          profileId: activeProfileId()
        });
      }
      return;
    }
    if (["hold", "dropped"].includes(entry.status)) return;
    let hasEpisodeHistory = false;
    (entry.seasons || []).forEach((season) => {
      (season?.episodes || []).forEach((episode) => {
        if (!episode?.watched_at) return;
        const mappedSeason = Number(episode.tvdb?.season || 0);
        const mappedEpisode = Number(episode.tvdb?.episode || 0);
        const hasTvdbCoordinates = mappedSeason > 0 && mappedEpisode > 0;
        const seasonNumber = hasTvdbCoordinates ? mappedSeason : Number(season.number || 0);
        const episodeNumber = hasTvdbCoordinates ? mappedEpisode : Number(episode.number || 0);
        if (episodeNumber <= 0) return;
        hasEpisodeHistory = true;
        const watchedAt = parseDate(episode.watched_at, snapshot.lastSyncedAt);
        const isSimklAbsoluteEpisode = entry.mediaType === "anime" && !hasTvdbCoordinates;
        const watched = {
          ...base,
          season: seasonNumber,
          episode: episodeNumber,
          watchedAt,
          isSimklAbsoluteEpisode
        };
        items.push(watched);
        watchedShowSeedItems.push({
          ...base,
          videoId: `${contentId}:${seasonNumber}:${episodeNumber}`,
          source: "simkl_history",
          updatedAt: watchedAt,
          positionMs: 1,
          durationMs: 1,
          progressPercent: 100,
          profileId: activeProfileId(),
          season: seasonNumber,
          episode: episodeNumber,
          seasonNumber,
          episodeNumber,
          isSimklAbsoluteEpisode
        });
      });
    });
    if (shouldMarkCompletedSeriesWatched(entry.status, hasEpisodeHistory)) {
      const lastWatchedAt = parseDate(entry.last_watched_at, NaN);
      const watchedAt = Number.isFinite(lastWatchedAt)
        ? lastWatchedAt
        : parseDate(entry.added_to_watchlist_at, 0);
      items.push({ ...base, watchedAt });
    }
  });
  return { items, historyItems, watchedShowSeedItems };
}

function watchedProgressKey(contentId, season, episode) {
  return `${String(contentId || "").toLowerCase()}\u0000${season ?? ""}\u0000${episode ?? ""}`;
}

function reconciledPlaybackProgress(snapshot, watchedItems) {
  // Index the latest watched timestamp per content/season/episode once so a
  // large history does not scan every watched item for each playback session.
  const latestWatchedAtByKey = new Map();
  for (const watched of watchedItems) {
    const watchedAt = Number(watched.watchedAt || 0);
    if (Number.isNaN(watchedAt)) continue;
    const key = watchedProgressKey(watched.contentId, watched.season, watched.episode);
    const current = latestWatchedAtByKey.get(key);
    if (current === undefined || watchedAt > current) {
      latestWatchedAtByKey.set(key, watchedAt);
    }
  }
  return (snapshot.playback || [])
    .map((session) => progressFromPlayback(session, snapshot))
    .filter(Boolean)
    .filter((progress) => {
      const entry = findEntry(snapshot, progress);
      if (["hold", "dropped"].includes(entry?.status)) return false;
      if (entry?.status === "completed") {
        const completedAt = parseDate(entry.last_watched_at, NaN);
        if (Number.isFinite(completedAt) && completedAt >= Number(progress.updatedAt || 0)) {
          return false;
        }
      }
      const watchedAt = latestWatchedAtByKey.get(
        watchedProgressKey(progress.contentId, progress.season, progress.episode)
      );
      return watchedAt === undefined || !(watchedAt >= Number(progress.updatedAt || 0));
    });
}

function cachedSnapshotProjection(profileId = activeProfileId()) {
  const key = String(profileId || "1");
  const raw = readEnvelopeRaw();
  // canonicalContentId depends on the anime id preference, which lives in the settings store.
  const settingsRevision = LocalStore.revision("traktSettings");
  const cached = progressProjectionCache.get(key);
  if (
    raw !== undefined &&
    cached &&
    cached.raw === raw &&
    cached.settingsRevision === settingsRevision
  ) {
    return cached;
  }
  const snapshot = getSnapshot(profileId);
  const watched = watchedProjection(snapshot);
  const entry = {
    raw,
    settingsRevision: LocalStore.revision("traktSettings"),
    watchedItems: watched.items,
    progress: {
      historyItems: watched.historyItems,
      playbackItems: reconciledPlaybackProgress(snapshot, watched.items),
      watchedShowSeedItems: watched.watchedShowSeedItems
    }
  };
  if (raw !== undefined) {
    progressProjectionCache.set(key, entry);
  }
  return entry;
}

function cachedWatchedProjection() {
  return cachedSnapshotProjection().watchedItems;
}

function cachedProgressProjection() {
  return cachedSnapshotProjection().progress;
}

// Android SimklSyncSnapshot.ratingEntry: the library entry of the same kind (movie or show).
function ratingEntry(snapshot, item = {}) {
  const movie = ["movie", "film"].includes(String(item.itemType || item.type || "").toLowerCase());
  const candidates = [item.itemId, item.id, item.contentId, item.imdbId && String(item.imdbId)]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());
  return (snapshot.entries || []).find((entry) => {
    if ((entryMediaType(entry) === "movie") !== movie) return false;
    const media = mediaForEntry(entry);
    return (
      Boolean(media) &&
      candidates.some((candidate) => aliasesForMedia(media, entry.mediaType).has(candidate))
    );
  });
}

// Android buildSimklRatingBody.
export function simklRatingBody(item, entry, rating) {
  const movie = ["movie", "film"].includes(String(item.itemType || item.type || "").toLowerCase());
  const bucket =
    entry?.mediaType === "anime"
      ? rating == null
        ? "shows"
        : "anime"
      : entry?.mediaType === "movies" || (!entry && movie)
        ? "movies"
        : "shows";
  const media = mutationMedia(item, entry);
  const row = {
    ...(rating == null ? {} : { rating }),
    ...(String(media.title || "").trim() ? { title: media.title } : {}),
    ...(media.year != null && Number.isFinite(Number(media.year))
      ? { year: Number(media.year) }
      : {}),
    ...(Object.keys(media.ids || {}).length ? { ids: media.ids } : {})
  };
  return { [bucket]: [row] };
}

// Android simklNotFoundCount.
export function simklNotFoundCount(payload) {
  const notFound = payload?.not_found;
  if (!notFound || typeof notFound !== "object") return 0;
  return Object.values(notFound).reduce(
    (sum, value) => sum + (Array.isArray(value) ? value.length : 0),
    0
  );
}

export const SimklSyncService = {
  statusDefinitions: STATUS_DEFINITIONS,

  getSnapshot,

  hasLoadedRemoteProgress(profileId = activeProfileId()) {
    const snapshot = getSnapshot(profileId);
    const key = String(profileId || "1");
    const status = refreshStatusByProfile.get(key);
    if (status === "error") {
      return false;
    }
    // A retry after a failure stays unloaded until it actually succeeds.
    if (status === "loading" && refreshFailedByProfile.get(key) === true) {
      return false;
    }
    return snapshotHasLoadedProgress(snapshot);
  },

  isTrackedAsWatching(contentId, profileId) {
    return isTrackedAsWatching(getSnapshot(profileId), contentId);
  },

  isDroppedOrOnHold(contentId, profileId = activeProfileId()) {
    return isSimklDroppedForContent(getSnapshot(profileId), contentId);
  },

  async getShowIdSiblings(profileId = activeProfileId()) {
    await this.refresh().catch(() => false);
    return buildSimklSiblings(getSnapshot(profileId));
  },

  async refresh({ force = false } = {}) {
    const profileId = activeProfileId();
    const profileVersion = ProfileManager.getProfileDataVersion(profileId);
    if (!SimklAuthService.isAuthenticated()) {
      setRefreshFailed(profileId, true);
      setRefreshStatus(profileId, "error");
      return false;
    }
    const current = getSnapshot(profileId);
    const needsBootstrap = current.schemaVersion !== SNAPSHOT_SCHEMA_VERSION;
    if (
      !force &&
      !needsBootstrap &&
      current.lastCheckedAt &&
      Date.now() - current.lastCheckedAt < AUTOMATIC_REFRESH_INTERVAL_MS
    ) {
      setRefreshStatus(profileId, snapshotHasLoadedProgress(current) ? "loaded" : "error");
      return false;
    }
    const settingsNow = TraktSettingsStore.get();
    if (
      shouldLoadSimklPlanForRewatches(
        settingsNow.simklRewatchMode || SimklRewatchMode.OFF,
        SimklAuthService.getCurrentAuthState()
      )
    ) {
      await SimklAuthService.ensurePlanLoaded(profileId).catch(() => null);
    }
    if (
      refreshInFlight?.profileId === profileId &&
      refreshInFlight.profileVersion === profileVersion
    )
      return refreshInFlight.promise;
    setRefreshStatus(profileId, "loading");
    const promise = (
      needsBootstrap || !current.initialized
        ? initialSync(profileId)
        : incrementalSync(current, profileId)
    )
      .then((snapshot) => {
        if (
          activeProfileId() !== profileId ||
          profileVersion !== ProfileManager.getProfileDataVersion(profileId)
        )
          return false;
        saveSnapshot({ ...snapshot, schemaVersion: SNAPSHOT_SCHEMA_VERSION }, profileId);
        setRefreshFailed(profileId, false);
        setRefreshStatus(profileId, "loaded");
        return true;
      })
      .catch((error) => {
        setRefreshFailed(profileId, true);
        if (activeProfileId() === profileId) {
          setRefreshStatus(profileId, "error");
        }
        throw error;
      })
      .finally(() => {
        if (refreshInFlight?.promise === promise) refreshInFlight = null;
      });
    refreshInFlight = { profileId, profileVersion, promise };
    return promise;
  },

  clearCurrentProfile() {
    const profileId = activeProfileId();
    clearSnapshot(profileId);
    setRefreshFailed(profileId, false);
    setRefreshStatus(profileId, "loaded");
  },

  async getLibraryTabs() {
    await this.refresh().catch(() => false);
    return STATUS_DEFINITIONS.map((definition) => ({
      key: definition.key,
      title: definition.title,
      titleKey: definition.titleKey,
      status: definition.status,
      type: definition.status === "plantowatch" ? "watchlist" : "status",
      trackingProviderId: "simkl",
      selectionGroup: "simkl:status",
      supportedContentTypes: definition.types,
      isMembershipDestination: definition.membershipDestination !== false
    }));
  },

  async getLibraryEntries() {
    await this.refresh().catch(() => false);
    const snapshot = getSnapshot();
    return snapshot.entries
      .map((entry) => toLibraryEntry(entry, snapshot))
      .filter(Boolean)
      .sort((left, right) => right.listedAt - left.listedAt);
  },

  async getMembershipSnapshot(item) {
    await this.refresh().catch(() => false);
    const entry = findEntry(getSnapshot(), item);
    const selected = statusDefinitionForEntry(entry)?.key || null;
    return {
      listMembership: Object.fromEntries(
        STATUS_DEFINITIONS.map((definition) => [definition.key, definition.key === selected])
      )
    };
  },

  async applyMembershipChanges(item, changes, { destructiveRemovalConfirmed = false } = {}) {
    const profileId = activeProfileId();
    const snapshot = getSnapshot(profileId);
    const entry = findEntry(snapshot, item);
    const desired = STATUS_DEFINITIONS.filter(
      (definition) => changes?.desiredMembership?.[definition.key] === true
    );
    if (desired.length > 1) throw new Error("A Simkl item can have only one list status");
    const destination = desired[0] || null;
    if (destination && destination.membershipDestination === false) {
      throw new Error("Completed is managed by watched history");
    }
    if (!destination) {
      const hasHistory = destructiveRemovalImpacts(entry).length > 0;
      if (hasHistory && !destructiveRemovalConfirmed) {
        const error = new Error(
          "Removing this Simkl status would also clear watched history or a rating"
        );
        error.code = "SIMKL_DESTRUCTIVE_REMOVAL_REQUIRED";
        throw error;
      }
      await simklRequest("/sync/history/remove", {
        method: "POST",
        body: historyMutationBody(item, entry, false),
        profileId
      });
      snapshot.entries = snapshot.entries.filter((candidate) => candidate !== entry);
    } else {
      const media = { ...mutationMedia(item, entry), to: destination.status };
      await simklRequest("/sync/add-to-list", {
        method: "POST",
        body: isMovieItem(item, entry)
          ? { movies: [media], shows: [] }
          : { movies: [], shows: [media] },
        profileId
      });
      if (entry) entry.status = destination.status;
    }
    snapshot.lastCheckedAt = 0;
    saveSnapshot(snapshot, profileId);
    return true;
  },

  async markWatched(item, options = {}) {
    return this.markWatchedBatch([item], options);
  },

  async markWatchedBatch(items = [], options = {}) {
    const candidates = (Array.isArray(items) ? items : []).filter((item) => item?.contentId);
    if (!candidates.length) {
      return;
    }
    const profileId = activeProfileId();
    if (candidates.length > 1) {
      await this.refresh().catch(() => false);
      if (activeProfileId() !== profileId) return;
    }
    const snapshot = getSnapshot(profileId);
    const settings = TraktSettingsStore.get();
    const mode = settings.simklRewatchMode || SimklRewatchMode.OFF;
    const accountType = SimklAuthService.getCurrentAuthState().accountType;
    const marks = candidates.map((item) => {
      const entry = findEntry(snapshot, item);
      const explicitRewatch = Boolean(item.explicitRewatch || options.explicitRewatch);
      const wasWatched = this.priorWatchForMark(snapshot, item).wasWatched;
      const repeatViewing =
        wasWatched ||
        markContinuesRunningRewatch(snapshot, {
          ...item,
          contentType: item.contentType,
          episode: item.episode == null ? null : { season: item.season, number: item.episode }
        });
      const isRewatch = shouldRecordSimklRewatchOnMark({
        mode,
        accountType,
        isRepeatViewing: repeatViewing,
        explicitRewatch
      });
      const rewatchId = isRewatch
        ? activeRewatchSessionId(
            snapshot.rewatchSessions || [],
            {
              ids: this.externalIds(item, entry),
              episode: item.episode == null ? null : { season: item.season, number: item.episode }
            },
            snapshot.entries || []
          )
        : null;
      return { item, entry, wasWatched, isRewatch, rewatchId };
    });
    const prepared = simklHistoryWrites(marks);
    const body = mergeSimklHistoryBodies(
      prepared.map(({ item, entry, isRewatch, rewatchId }) =>
        historyMutationBody(item, entry, true, { isRewatch, rewatchId })
      )
    );
    if (!body.movies.length && !body.shows.length) {
      return;
    }
    const recordedRewatch = prepared.filter(({ isRewatch }) => isRewatch);
    const recordRewatch = recordedRewatch.length > 0;
    const path = `/sync/history${recordRewatch ? "?allow_rewatch=yes" : ""}`;
    const { payload } = await simklRequest(path, {
      method: "POST",
      body,
      profileId
    });
    snapshot.lastCheckedAt = 0;
    saveSnapshot(snapshot, profileId);
    const outcome = simklRewatchOutcome(payload);
    // Simkl answers 200 for a repeat it did not book, so only a booked one is shown.
    if (recordRewatch && outcome === "recorded") {
      recordedRewatch.forEach(({ item, entry }) => {
        this.applyOptimisticRewatchMark(item, entry, profileId);
      });
      const pinnedRewatchIds = recordedRewatch
        .map(({ rewatchId }) => rewatchId)
        .filter((value) => value != null);
      this.scheduleRewatchAdoption(profileId, (sessions) => {
        const modeNow = TraktSettingsStore.get().simklRewatchMode || SimklRewatchMode.OFF;
        if (modeNow === SimklRewatchMode.OFF) return true;
        const holds = recordedRewatch.some(({ item }) => {
          const current = getSnapshot(profileId);
          const contentId = this.resolveRewatchContentId(current, item);
          if (!contentId) return false;
          const season = item.season == null ? null : Number(item.season);
          const episode = item.episode == null ? null : Number(item.episode);
          if (episode == null) return runningRewatchSessionsOf(sessions, contentId).length > 0;
          return rewatchSessionHolds(sessions, contentId, season, episode);
        });
        if (holds) return true;
        return (
          pinnedRewatchIds.length > 0 &&
          pinnedRewatchIds.every(
            (id) =>
              !sessions.some(
                (session) =>
                  Number(session.rewatch_id) === Number(id) && isRunningRewatchSession(session)
              )
          )
        );
      });
    }
    return outcome;
  },

  subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    rewatchChangeListeners.add(listener);
    return () => rewatchChangeListeners.delete(listener);
  },

  getAccountRewatchRuns(profileId = activeProfileId()) {
    return getSnapshot(profileId).rewatchRuns || [];
  },

  getOptimisticRewatchRuns(profileId = activeProfileId()) {
    return optimisticRewatchList(profileId);
  },

  setOptimisticRewatchRun(run, profileId = activeProfileId()) {
    if (!run?.contentId) return;
    const key = String(profileId || "1");
    const runKey = String(run.contentId).toLowerCase();
    const map = optimisticRewatchMap(key);
    map.set(runKey, { ...run });
    let timers = optimisticRewatchTimersByProfile.get(key);
    if (!timers) {
      timers = new Map();
      optimisticRewatchTimersByProfile.set(key, timers);
    }
    const existingTimer = timers.get(runKey);
    if (existingTimer) clearTimeout(existingTimer);
    const stored = map.get(runKey);
    timers.set(
      runKey,
      setTimeout(() => {
        if (optimisticRewatchMap(key).get(runKey) !== stored) return;
        optimisticRewatchMap(key).delete(runKey);
        optimisticRewatchTimersByProfile.get(key)?.delete(runKey);
        notifyRewatchChange(key, { type: "optimistic-cleared", run: stored });
      }, OPTIMISTIC_REWATCH_TTL_MS)
    );
    notifyRewatchChange(key, { type: "optimistic", run: stored });
  },

  clearOptimisticRewatchRun(profileId = activeProfileId(), contentId = null) {
    const key = String(profileId || "1");
    const map = optimisticRewatchMap(key);
    let removed = false;
    if (contentId == null) {
      removed = map.size > 0;
      map.clear();
      clearOptimisticRewatchTimer(key, null);
    } else {
      const runKey = String(contentId).toLowerCase();
      removed = map.delete(runKey);
      clearOptimisticRewatchTimer(key, runKey);
    }
    if (removed) notifyRewatchChange(key, { type: "optimistic-cleared" });
  },

  applyOptimisticRewatchMark(item = {}, entry = null, profileId = activeProfileId()) {
    const snapshot = getSnapshot(profileId);
    const contentId = this.resolveRewatchContentId(snapshot, item);
    if (!contentId) return;
    const season = item.season == null ? 0 : Number(item.season);
    const episode = item.episode == null ? NaN : Number(item.episode);
    if (!Number.isFinite(season) || season < 0 || !Number.isFinite(episode) || episode <= 0) {
      return;
    }
    const ids = this.externalIds(item, entry);
    const matchKeys = new Set([contentId, String(item.contentId || "").trim()].filter(Boolean));
    Object.entries(ids).forEach(([key, value]) => {
      if (value == null || value === "") return;
      matchKeys.add(`${key}:${value}`);
      if (key === "imdb") matchKeys.add(String(value));
    });
    const existing = this.getRewatchRuns(profileId).find(
      (run) =>
        rewatchRunMatches(run, contentId) ||
        [...matchKeys].some((key) => rewatchRunMatches(run, key))
    );
    const markedAt = Date.now();
    if (existing) {
      const currentSeason = Number(existing.seasonNumber || 0);
      const currentEpisode = Number(existing.episodeNumber || 0);
      if (season > currentSeason || (season === currentSeason && episode > currentEpisode)) {
        this.setOptimisticRewatchRun(
          {
            ...existing,
            seasonNumber: season,
            episodeNumber: episode,
            markedAtEpochMs: markedAt
          },
          profileId
        );
      } else if (season === currentSeason && episode === currentEpisode) {
        this.setOptimisticRewatchRun(
          {
            ...existing,
            markedAtEpochMs: Math.max(Number(existing.markedAtEpochMs || 0), markedAt)
          },
          profileId
        );
      }
      return;
    }
    this.setOptimisticRewatchRun(
      {
        contentId,
        matchKeys: Array.from(matchKeys),
        seasonNumber: season,
        episodeNumber: episode,
        markedAtEpochMs: markedAt
      },
      profileId
    );
  },

  async refreshRewatchSessions(settled = null, profileId = activeProfileId()) {
    const delays = REWATCH_ADOPTION_DELAYS;
    let lastSessions = null;
    for (const waitMs of delays) {
      await delay(waitMs);
      if (activeProfileId() !== profileId) {
        return { sessions: lastSessions, settled: false };
      }
      const current = getSnapshot(profileId);
      const dateFrom = current.rewatchSessionsComplete ? current.watermark || null : null;
      const read = await fetchRewatchSessions(profileId, dateFrom).catch(() => null);
      if (!read) continue;
      const sessions = dateFrom
        ? mergeRewatchSessions(read, current.rewatchSessions || [])
        : mergeRewatchSessions(read, []);
      lastSessions = sessions;
      if (!settled || settled(sessions)) {
        this.adoptRewatchSessions(sessions, profileId);
        return { sessions, settled: true };
      }
    }
    const full = await fetchRewatchSessions(profileId, null).catch(() => null);
    if (full) {
      const sessions = mergeRewatchSessions(full, []);
      lastSessions = sessions;
      const complete = !settled || settled(sessions);
      this.adoptRewatchSessions(sessions, profileId);
      return { sessions, settled: complete };
    }
    if (lastSessions) this.adoptRewatchSessions(lastSessions, profileId);
    return { sessions: lastSessions, settled: false };
  },

  adoptRewatchSessions(sessions = [], profileId = activeProfileId()) {
    if (activeProfileId() !== profileId) return;
    const current = getSnapshot(profileId);
    const mode = TraktSettingsStore.get().simklRewatchMode || SimklRewatchMode.OFF;
    const runs = deriveSimklRewatchRuns(sessions, mode !== SimklRewatchMode.OFF);
    const map = optimisticRewatchMap(profileId);
    map.forEach((optimisticRun, key) => {
      if (accountCaughtUpWithOptimisticRun(runs, optimisticRun)) {
        map.delete(key);
        clearOptimisticRewatchTimer(profileId, key);
      }
    });
    const next = {
      ...current,
      rewatchSessions: sessions,
      rewatchRuns: runs,
      rewatchSessionsComplete: true
    };
    saveSnapshot(next, profileId);
    notifyRewatchChange(profileId, { type: "adopted", runs });
  },

  scheduleRewatchAdoption(profileId = activeProfileId(), settled = null) {
    void this.refreshRewatchSessions(settled, profileId).catch((error) => {
      console.warn("Simkl rewatch session refresh failed", error);
    });
  },

  refreshRewatchRuns() {
    const profileId = activeProfileId();
    const snapshot = getSnapshot(profileId);
    if (!snapshot.rewatchSessions?.length) return [];
    const mode = TraktSettingsStore.get().simklRewatchMode || SimklRewatchMode.OFF;
    const runs = deriveSimklRewatchRuns(snapshot.rewatchSessions, mode !== SimklRewatchMode.OFF);
    if (mode === SimklRewatchMode.OFF) this.clearOptimisticRewatchRun(profileId);
    snapshot.rewatchRuns = runs;
    saveSnapshot(snapshot, profileId);
    notifyRewatchChange(profileId, { type: "runs", runs });
    return runs;
  },

  getRewatchRuns(profileId = activeProfileId()) {
    const mode = TraktSettingsStore.get().simklRewatchMode || SimklRewatchMode.OFF;
    const accountRuns = getSnapshot(profileId).rewatchRuns || [];
    if (mode === SimklRewatchMode.OFF) return accountRuns;
    return mergeOptimisticRewatchRuns(accountRuns, optimisticRewatchList(profileId));
  },

  runningRewatchForItem(item = {}, profileId = activeProfileId()) {
    const snapshot = getSnapshot(profileId);
    const keys = new Set([String(item?.contentId || "").trim()].filter(Boolean));
    const resolved = this.resolveRewatchContentId(snapshot, item);
    if (resolved) keys.add(resolved);
    const effectiveRun = this.getRewatchRuns(profileId).find((run) =>
      [...keys].some((key) => rewatchRunMatches(run, key))
    );
    if (!effectiveRun || !isRewatchRunCardItem(item, effectiveRun)) return null;
    const accountRun =
      (snapshot.rewatchRuns || []).find(
        (run) =>
          [...keys].some((key) => rewatchRunMatches(run, key)) ||
          rewatchRunMatches(run, effectiveRun.contentId)
      ) || effectiveRun;
    const sessions = runningRewatchSessionsOf(
      snapshot.rewatchSessions || [],
      accountRun.contentId
    ).filter((session) => session.rewatch_id != null);
    if (!sessions.length) return null;
    return { run: accountRun, effectiveRun, sessions };
  },

  async closeRunningRewatch(contentId, profileId = activeProfileId()) {
    const snapshot = getSnapshot(profileId);
    const key = String(contentId || "").trim();
    if (!key) return false;
    const effectiveRun = this.getRewatchRuns(profileId).find((run) => rewatchRunMatches(run, key));
    const accountRun =
      (snapshot.rewatchRuns || []).find(
        (run) =>
          rewatchRunMatches(run, key) ||
          (effectiveRun && rewatchRunMatches(run, effectiveRun.contentId))
      ) || effectiveRun;
    if (!accountRun) return false;
    const sessions = runningRewatchSessionsOf(
      snapshot.rewatchSessions || [],
      accountRun.contentId
    ).filter((session) => session.rewatch_id != null);
    if (!sessions.length) return false;
    let closedAll = true;
    const closedIds = new Set();
    for (const session of sessions) {
      const media = mediaForEntry(session) || {};
      const ids = rewatchCloseIds(media, accountRun);
      let closed = false;
      try {
        await simklRequest("/sync/history?allow_rewatch=yes", {
          method: "POST",
          profileId,
          body: {
            shows: [
              {
                ...(String(media.title || "").trim() ? { title: media.title } : {}),
                ...(media.year != null && Number.isFinite(Number(media.year))
                  ? { year: Number(media.year) }
                  : {}),
                ids,
                is_rewatch: true,
                rewatch_id: Number(session.rewatch_id),
                rewatch_status: "closed"
              }
            ]
          }
        });
        closed = true;
      } catch (_) {
        closed = false;
      }
      if (closed) closedIds.add(Number(session.rewatch_id));
      else closedAll = false;
    }
    if (!closedAll) return false;
    this.clearOptimisticRewatchRun(profileId, accountRun.contentId);
    if (effectiveRun && effectiveRun.contentId !== accountRun.contentId) {
      this.clearOptimisticRewatchRun(profileId, effectiveRun.contentId);
    }
    this.scheduleRewatchAdoption(
      profileId,
      (sessionsNow) =>
        !(sessionsNow || []).some(
          (session) => isRunningRewatchSession(session) && closedIds.has(Number(session.rewatch_id))
        )
    );
    return true;
  },

  resolveRewatchContentId(snapshot, item = {}) {
    const entry = findEntry(snapshot, item);
    if (entry) {
      const media = mediaForEntry(entry);
      if (media) {
        const id = canonicalContentId(media, entry.mediaType || "shows");
        if (id) return id;
      }
    }
    const ids = this.externalIds(item, entry);
    return canonicalContentId(
      { title: item.title || item.name || undefined, year: item.year, ids },
      isMovieItem(item, entry) ? "movies" : "shows"
    );
  },

  rewatchedEpisodesForItem(item = {}, profileId = activeProfileId()) {
    const snapshot = getSnapshot(profileId);
    const contentId = this.resolveRewatchContentId(snapshot, item);
    const episodes = contentId
      ? rewatchedCatalogueEpisodesOf(snapshot.rewatchSessions || [], contentId)
      : new Set();
    if (contentId) {
      const optimistic = optimisticRewatchList(profileId).find((run) =>
        rewatchRunMatches(run, contentId)
      );
      if (
        optimistic &&
        Number(optimistic.seasonNumber) > 0 &&
        Number(optimistic.episodeNumber) > 0
      ) {
        episodes.add(`${Number(optimistic.seasonNumber)}:${Number(optimistic.episodeNumber)}`);
      }
    }
    return { contentId, episodes };
  },

  activeRewatchRunForItem(item = {}, profileId = activeProfileId()) {
    const snapshot = getSnapshot(profileId);
    const contentId = this.resolveRewatchContentId(snapshot, item);
    if (!contentId) return null;
    const entry = findEntry(snapshot, item);
    const keys = new Set([contentId]);
    const ids = this.externalIds(item, entry);
    Object.entries(ids).forEach(([key, value]) => {
      if (value == null || value === "") return;
      keys.add(`${key}:${value}`);
      if (key === "imdb") keys.add(String(value));
    });
    return (
      this.getRewatchRuns(profileId).find(
        (run) =>
          rewatchRunMatches(run, contentId) ||
          [...keys].some((key) => (run.matchKeys || []).includes(key))
      ) || null
    );
  },

  /** Android priorWatchForMark: what the snapshot knew about this item before the mark. */
  priorWatchForMark(snapshot = {}, item = {}) {
    const entry = findEntry(snapshot, item);
    const isMovie = isMovieItem(item, entry) || (entry && entry.mediaType === "movies");
    if (isMovie) {
      const watched = Boolean(entry && (entry.last_watched_at || entry.status === "completed"));
      const watchedAt = entry?.last_watched_at ? Date.parse(entry.last_watched_at) : null;
      return {
        wasWatched: watched,
        watchedAtEpochMs: Number.isFinite(watchedAt) ? watchedAt : null
      };
    }
    const season = item.season == null ? null : Number(item.season);
    const episode = item.episode == null ? null : Number(item.episode);
    let wasWatched = false;
    let latest = null;
    (entry?.seasons || []).forEach((seasonRow) => {
      (seasonRow?.episodes || []).forEach((episodeRow) => {
        if (!episodeRow?.watched_at) return;
        const mapping = episodeRow.tvdb;
        const mappedSeason =
          mapping && mapping.season != null && Number(mapping.episode) > 0
            ? Number(mapping.season)
            : Number(seasonRow.number || 0);
        const mappedEpisode =
          mapping && mapping.season != null && Number(mapping.episode) > 0
            ? Number(mapping.episode)
            : Number(episodeRow.number || 0);
        if ((season == null || mappedSeason === season) && mappedEpisode === episode) {
          wasWatched = true;
          const time = Date.parse(episodeRow.watched_at);
          if (Number.isFinite(time) && (latest == null || time > latest)) latest = time;
        }
      });
    });
    return { wasWatched, watchedAtEpochMs: latest };
  },

  async markRewatched(item) {
    return this.markWatchedBatch([item], { explicitRewatch: true });
  },

  async unmarkRewatched(item) {
    const profileId = activeProfileId();
    const snapshot = getSnapshot(profileId);
    const entry = findEntry(snapshot, item);
    const ids = this.externalIds(item, entry);
    const media = {
      ids,
      episode: item.episode == null ? null : { season: item.season, number: item.episode }
    };
    const rewatchId = activeRewatchSessionIdForEpisode(
      snapshot.rewatchSessions || [],
      media,
      item.season == null ? null : Number(item.season),
      Number(item.episode || 0),
      snapshot.entries || []
    );
    if (rewatchId == null) return this.unmarkWatched(item);
    const body = historyMutationBody(item, entry, false, { isRewatch: false, rewatchId });
    await simklRequest("/sync/history/remove", {
      method: "POST",
      body,
      profileId
    });
    snapshot.lastCheckedAt = 0;
    saveSnapshot(snapshot, profileId);
  },

  async unmarkWatched(item) {
    const profileId = activeProfileId();
    const snapshot = getSnapshot(profileId);
    const entry = findEntry(snapshot, item);
    await simklRequest("/sync/history/remove", {
      method: "POST",
      body: historyMutationBody(item, entry, false),
      profileId
    });
    snapshot.lastCheckedAt = 0;
    saveSnapshot(snapshot, profileId);
  },

  async getProgressSnapshot() {
    await this.refresh().catch(() => false);
    return cachedProgressProjection();
  },

  async getWatchedItems() {
    await this.refresh().catch(() => false);
    return cachedWatchedProjection().slice();
  },

  /** Android SimklRatings.supports: a whole title (not an episode) with an id Simkl can match. */
  supportsRating(item = {}) {
    return item.episode == null && Object.keys(externalIds(item)).length > 0;
  },

  /** Android SimklRatings.rating. */
  userRating(item = {}) {
    const value = ratingEntry(getSnapshot(), item)?.user_rating;
    return value == null || !Number.isFinite(Number(value)) ? null : Number(value);
  },

  /** Android SimklRatings.rate: true when Simkl found the title and took the rating. */
  async rate(item = {}, rating = null) {
    const profileId = activeProfileId();
    const snapshot = getSnapshot(profileId);
    const entry = ratingEntry(snapshot, item);
    const { payload } = await simklRequest(
      rating == null ? "/sync/ratings/remove" : "/sync/ratings",
      {
        method: "POST",
        body: simklRatingBody(item, entry, rating),
        profileId
      }
    );
    if (simklNotFoundCount(payload) > 0) return false;
    if (activeProfileId() !== profileId) return true;
    const current = getSnapshot(profileId);
    const target = ratingEntry(current, item);
    if (target) {
      target.user_rating = rating;
      target.user_rated_at = rating == null ? null : new Date().toISOString();
      saveSnapshot(current, profileId);
    } else {
      // Android commitRating: no entry yet (a new title joins the lists), so refresh.
      void this.refresh({ force: true }).catch(() => false);
    }
    return true;
  },

  findEntry,
  externalIds,
  mutationMedia,
  isMovieItem
};
