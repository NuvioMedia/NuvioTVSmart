// Android SimklRewatchMode.kt / SimklRewatchRuns.kt, ported for Smart.
import { TraktSettingsStore, SimklAnimeIdPreference } from "../local/traktSettingsStore.js";

export const SIMKL_REWATCH_MIN_PROGRESS_PERCENT = 80;
export const SIMKL_WATCHED_THRESHOLD_MIN_PERCENT = 80;
export const SIMKL_WATCHED_THRESHOLD_MAX_PERCENT = 100;
export const SIMKL_MIN_PROGRESS_MIN_PERCENT = 50;
export const SIMKL_MIN_PROGRESS_MAX_PERCENT = 100;
export const SIMKL_REWATCH_MIN_GAP_MS = 48 * 60 * 60 * 1000;
export const SIMKL_REWATCH_SESSION_READ_DELAYS_MS = [3000, 10000, 25000];
export const SIMKL_REWATCH_RECHECK_DELAYS_MS = [2000, 5000];
export const SIMKL_ALLOW_REWATCH_QUERY = { allow_rewatch: "yes" };
export const SIMKL_FREE_PLAN = "free";

export function isSimklRewatchPlanEligible(accountType) {
  const normalized = String(accountType || "")
    .trim()
    .toLowerCase();
  return normalized === "pro" || normalized === "vip";
}

export function isSimklRewatchModeSelectable(mode, accountType) {
  return mode === "OFF" || isSimklRewatchPlanEligible(accountType);
}

export function shouldLoadSimklPlanForRewatches(mode, authState = {}) {
  return mode !== "OFF" && Boolean(authState?.accessToken) && !authState.accountType;
}

export function resolvedSimklCompletionPercent(userThresholdPercent, contentEndPercent) {
  const numeric = Number(userThresholdPercent);
  const userThreshold = Number.isFinite(numeric)
    ? Math.max(SIMKL_REWATCH_MIN_PROGRESS_PERCENT, numeric)
    : SIMKL_REWATCH_MIN_PROGRESS_PERCENT;
  const marker = contentEndPercent == null ? NaN : Number(contentEndPercent);
  if (!Number.isFinite(marker)) return userThreshold;
  if (marker < SIMKL_REWATCH_MIN_PROGRESS_PERCENT) return userThreshold;
  return marker;
}

export function simklMinProgressPercent(completionThresholdPercent) {
  const numeric = Number(completionThresholdPercent);
  if (!Number.isFinite(numeric)) return SIMKL_REWATCH_MIN_PROGRESS_PERCENT;
  return Math.max(
    SIMKL_MIN_PROGRESS_MIN_PERCENT,
    Math.min(SIMKL_MIN_PROGRESS_MAX_PERCENT, Math.trunc(numeric))
  );
}

export function simklCompletionThresholdPercent(userThresholdPercent, contentEndPercent) {
  return simklMinProgressPercent(
    resolvedSimklCompletionPercent(userThresholdPercent, contentEndPercent)
  );
}

export function simklScrobbleQuery(completionThresholdPercent, recordRewatch) {
  return {
    min_progress: String(simklMinProgressPercent(completionThresholdPercent)),
    ...(recordRewatch ? SIMKL_ALLOW_REWATCH_QUERY : {})
  };
}

export function simklPlaybackHadSession(
  hasPlaybackSession,
  startProgressPercent,
  completionThresholdPercent
) {
  return (
    Boolean(hasPlaybackSession) ||
    (startProgressPercent != null &&
      Number.isFinite(Number(startProgressPercent)) &&
      Number(startProgressPercent) < Number(completionThresholdPercent))
  );
}

export function shouldRecordSimklRewatchOnStop({
  mode,
  accountType,
  action,
  progressPercent,
  completionThresholdPercent = SIMKL_REWATCH_MIN_PROGRESS_PERCENT,
  hasRunningSession = false,
  consented = false,
  hasPlaybackSession = true
}) {
  if (mode === "OFF") return false;
  if (!isSimklRewatchPlanEligible(accountType)) return false;
  if (action !== "stop") return false;
  if (!hasPlaybackSession) return false;
  if (Number(progressPercent) < Number(completionThresholdPercent)) return false;
  if (mode === "AUTOMATIC") return true;
  return Boolean(hasRunningSession || consented);
}

export function shouldRecordSimklRewatchOnMark({
  mode,
  accountType,
  isRepeatViewing,
  explicitRewatch = false
}) {
  return (
    (Boolean(explicitRewatch) || Boolean(isRepeatViewing)) &&
    mode !== "OFF" &&
    isSimklRewatchPlanEligible(accountType)
  );
}

/**
 * Android simklHistoryWrites: which marks travel. One mark is always sent. With several, episodes
 * Simkl already has are left out, unless they continue a running rewatch. One show entry carries
 * only one flag, so new episodes marked beside a rewatch go as first watches on their own.
 */
export function simklHistoryWrites(marks = []) {
  if (marks.length === 1) return marks;
  const byShow = new Map();
  marks.forEach((mark) => {
    const key = String(mark.item?.contentId || "");
    byShow.set(key, [...(byShow.get(key) || []), mark]);
  });
  return Array.from(byShow.values()).flatMap((group) => {
    const pending = group.filter((mark) => !mark.wasWatched || mark.rewatchId != null);
    if (pending.every((mark) => mark.isRewatch) || !pending.some((mark) => mark.isRewatch)) {
      return pending;
    }
    return pending
      .filter((mark) => !mark.wasWatched)
      .map((mark) => ({ ...mark, isRewatch: false, rewatchId: null }));
  });
}

export function simklHistoryRewatchWasRecorded(status, addedCount) {
  if (Number(addedCount) <= 0) return false;
  const normalized = String(status || "")
    .trim()
    .toLowerCase();
  return normalized === "active" || normalized === "completed" || normalized === "closed";
}

export function shouldAskToStartSimklRewatch({
  mode,
  accountType,
  priorWatch = {},
  nowEpochMs = Date.now(),
  progressPercent = 0,
  completionBarPercent = 80
}) {
  if (mode !== "SEMI_AUTOMATIC") return false;
  if (!isSimklRewatchPlanEligible(accountType)) return false;
  if (Number(progressPercent) >= Number(completionBarPercent)) return false;
  if (!priorWatch.wasWatched) return false;
  const watchedAt = Number(priorWatch.watchedAtEpochMs);
  if (priorWatch.watchedAtEpochMs == null || !Number.isFinite(watchedAt)) return true;
  return nowEpochMs - watchedAt >= SIMKL_REWATCH_MIN_GAP_MS;
}

function parseUtcMs(value) {
  if (!value) return null;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

function idsValue(ids = {}, key) {
  const value = ids?.[key];
  return value == null || value === "" ? null : String(value);
}

function simklIdOf(ids = {}) {
  return idsValue(ids, "simkl") || idsValue(ids, "simkl_id");
}

export function canonicalRewatchContentId(media = {}, mediaType = "shows") {
  const ids = media.ids || {};
  const preference = TraktSettingsStore.get().simklAnimeIdPreference;
  const hasAnimeIds = ["mal", "kitsu", "anidb"].some((key) => Boolean(idsValue(ids, key)));
  if (hasAnimeIds) {
    const order =
      preference === SimklAnimeIdPreference.MAL
        ? ["mal", "kitsu", "anidb"]
        : preference === SimklAnimeIdPreference.KITSU
          ? ["kitsu", "mal", "anidb"]
          : null;
    if (order) {
      for (const key of order) {
        if (idsValue(ids, key)) return `${key}:${idsValue(ids, key)}`;
      }
    }
    if (preference === SimklAnimeIdPreference.TVDB && idsValue(ids, "tvdb")) {
      return `tvdb:${idsValue(ids, "tvdb")}`;
    }
  }
  if (idsValue(ids, "imdb")) return idsValue(ids, "imdb");
  for (const key of ["tmdb", "tvdb", "mal", "anidb", "anilist", "kitsu", "simkl"]) {
    const value = key === "simkl" ? simklIdOf(ids) : idsValue(ids, key);
    if (value) return `${key}:${value}`;
  }
  return null;
}

function mediaOfEntry(entry = {}) {
  return entry.media || entry.movie || entry.show || null;
}

function entryStableKey(entry = {}) {
  const media = mediaOfEntry(entry);
  if (!media) return null;
  const ids = media.ids || {};
  const stableId = simklIdOf(ids) || canonicalRewatchContentId(media, entry.mediaType || "shows");
  return stableId ? `${entry.mediaType || "shows"}:${stableId}` : null;
}

export function isRunningRewatchSession(entry) {
  return (
    entry?.is_rewatch === true &&
    String(entry?.rewatch_status || "")
      .trim()
      .toLowerCase() === "active"
  );
}

export function runningRewatchSessions(entries = []) {
  return (Array.isArray(entries) ? entries : []).filter(
    (entry) => entry?.is_rewatch === true && isRunningRewatchSession(entry)
  );
}

function completeMapping(tvdb) {
  if (!tvdb) return null;
  const season = tvdb.season == null ? null : Number(tvdb.season);
  const episode = tvdb.episode == null ? null : Number(tvdb.episode);
  if (season == null || !Number.isFinite(season)) return null;
  if (episode == null || !Number.isFinite(episode) || episode <= 0) return null;
  return { season, episode };
}

/**
 * The episodes a session row holds, in the catalogue's numbering (TVDB mapping when present).
 */
export function catalogueRewatchedEpisodes(entry = {}) {
  const rowWatchedAt = parseUtcMs(entry.last_watched_at);
  const episodes = [];
  (entry.seasons || []).forEach((season) => {
    const seasonNumber = Number(season?.number || 0);
    (season?.episodes || []).forEach((episode) => {
      const number = Number(episode?.number || 0);
      if (!Number.isFinite(number) || number <= 0) return;
      const mapping = completeMapping(episode?.tvdb);
      episodes.push({
        seasonNumber: mapping ? mapping.season : seasonNumber,
        episodeNumber: mapping ? mapping.episode : number,
        watchedAtEpochMs: parseUtcMs(episode?.watched_at) ?? rowWatchedAt
      });
    });
  });
  return episodes;
}

function newestPerEpisode(episodes = []) {
  const byKey = new Map();
  episodes.forEach((episode) => {
    const key = `${episode.seasonNumber}:${episode.episodeNumber}`;
    const current = byKey.get(key);
    if (
      !current ||
      Number(episode.watchedAtEpochMs ?? -Infinity) > Number(current.watchedAtEpochMs ?? -Infinity)
    ) {
      byKey.set(key, episode);
    }
  });
  return Array.from(byKey.values());
}

function consecutiveChains(episodes = []) {
  const bySeason = new Map();
  episodes.forEach((episode) => {
    if (!bySeason.has(episode.seasonNumber)) bySeason.set(episode.seasonNumber, []);
    bySeason.get(episode.seasonNumber).push(episode);
  });
  const chains = [];
  bySeason.forEach((seasonEpisodes) => {
    seasonEpisodes
      .slice()
      .sort((left, right) => left.episodeNumber - right.episodeNumber)
      .forEach((episode) => {
        const running = chains[chains.length - 1];
        if (
          running &&
          running.seasonNumber === episode.seasonNumber &&
          episode.episodeNumber === running.lastEpisode + 1
        ) {
          running.episodes.push(episode);
          running.lastEpisode = episode.episodeNumber;
        } else {
          chains.push({
            seasonNumber: episode.seasonNumber,
            lastEpisode: episode.episodeNumber,
            episodes: [episode]
          });
        }
      });
  });
  return chains.map((chain) => chain.episodes);
}

function rewatchMatchKeys(media = {}, contentId) {
  const ids = media.ids || {};
  const keys = [contentId];
  const imdb = idsValue(ids, "imdb");
  if (imdb) keys.push(imdb, `imdb:${imdb}`);
  const tmdb = idsValue(ids, "tmdb");
  if (tmdb) keys.push(`tmdb:${tmdb}`);
  const tvdb = idsValue(ids, "tvdb");
  if (tvdb) keys.push(`tvdb:${tvdb}`);
  const simkl = simklIdOf(ids);
  if (simkl) keys.push(`simkl:${simkl}`);
  for (const key of ["mal", "kitsu", "anidb", "anilist"]) {
    const value = idsValue(ids, key);
    if (value) keys.push(`${key}:${value}`);
  }
  return Array.from(new Set(keys.filter(Boolean)));
}

function buildRewatchRun(contentId, rows) {
  const episodes = newestPerEpisode(rows.flatMap((row) => catalogueRewatchedEpisodes(row)));
  if (!episodes.length) return null;
  const newest = episodes.reduce((best, episode) => {
    const bestTime = Number(best?.watchedAtEpochMs ?? -Infinity);
    const time = Number(episode.watchedAtEpochMs ?? -Infinity);
    if (time !== bestTime) return time > bestTime ? episode : best;
    if (episode.seasonNumber !== best.seasonNumber)
      return episode.seasonNumber > best.seasonNumber ? episode : best;
    return episode.episodeNumber > best.episodeNumber ? episode : best;
  });
  const chain = consecutiveChains(episodes).find((candidate) =>
    candidate.some(
      (episode) =>
        episode.seasonNumber === newest.seasonNumber &&
        episode.episodeNumber === newest.episodeNumber
    )
  );
  if (!chain) return null;
  const position = chain.reduce((best, episode) =>
    episode.episodeNumber > best.episodeNumber ? episode : best
  );
  return {
    contentId,
    matchKeys: Array.from(
      new Set(rows.flatMap((row) => rewatchMatchKeys(mediaOfEntry(row) || {}, contentId)))
    ),
    seasonNumber: position.seasonNumber,
    episodeNumber: position.episodeNumber,
    markedAtEpochMs: newest.watchedAtEpochMs ?? position.watchedAtEpochMs ?? 0
  };
}

export function deriveSimklRewatchRuns(entries = [], offerRuns = false) {
  if (!offerRuns) return [];
  const sessions = runningRewatchSessions(entries).filter((entry) => Boolean(mediaOfEntry(entry)));
  if (!sessions.length) return [];
  const grouped = new Map();
  sessions.forEach((entry) => {
    const contentId = canonicalRewatchContentId(mediaOfEntry(entry), entry.mediaType || "shows");
    if (!contentId) return;
    if (!grouped.has(contentId)) grouped.set(contentId, []);
    grouped.get(contentId).push(entry);
  });
  return Array.from(grouped.entries())
    .map(([contentId, rows]) => buildRewatchRun(contentId, rows))
    .filter(Boolean)
    .sort((left, right) => right.markedAtEpochMs - left.markedAtEpochMs);
}

/** Android RewatchRunNextUpSeeds.mergeOptimisticRewatchRuns. */
export function mergeOptimisticRewatchRuns(accountRuns = [], optimisticRuns = {}) {
  const account = Array.isArray(accountRuns) ? accountRuns : [];
  const optimisticList = Array.isArray(optimisticRuns)
    ? optimisticRuns.filter(Boolean)
    : Object.values(optimisticRuns || {}).filter(Boolean);
  if (!optimisticList.length) return account;
  const byContentId = new Map(
    optimisticList.map((run) => [String(run.contentId || "").toLowerCase(), run])
  );
  const accountKeys = new Set();
  const merged = account.map((run) => {
    const key = String(run.contentId || "").toLowerCase();
    accountKeys.add(key);
    return byContentId.get(key) || run;
  });
  optimisticList.forEach((run) => {
    const key = String(run.contentId || "").toLowerCase();
    if (key && !accountKeys.has(key)) merged.push(run);
  });
  return merged.sort(
    (left, right) => Number(right.markedAtEpochMs || 0) - Number(left.markedAtEpochMs || 0)
  );
}

/** Android accountCaughtUpWithOptimisticRun. */
export function accountCaughtUpWithOptimisticRun(accountRuns = [], optimisticRun) {
  if (!optimisticRun) return true;
  const account = Array.isArray(accountRuns) ? accountRuns : [];
  const run =
    account.find(
      (candidate) =>
        rewatchRunMatches(candidate, optimisticRun.contentId) ||
        (optimisticRun.matchKeys || []).some((key) => rewatchRunMatches(candidate, key))
    ) || null;
  if (!run) return true;
  const seasonDiff = Number(run.seasonNumber || 0) - Number(optimisticRun.seasonNumber || 0);
  if (seasonDiff !== 0) return seasonDiff > 0;
  return Number(run.episodeNumber || 0) >= Number(optimisticRun.episodeNumber || 0);
}

/** Android isRewatchRunCard: whether a Next Up card stands for this run's position. */
export function isRewatchRunCardItem(item = {}, run = {}) {
  if (!item?.isNextUp || !run) return false;
  const seedSeason = item.seedSeason == null ? null : Number(item.seedSeason);
  if (seedSeason == null || seedSeason !== Number(run.seasonNumber)) return false;
  if (item.seedEpisode == null) return true;
  return Number(item.seedEpisode) === Number(run.episodeNumber);
}

export function mergeRewatchSessions(read = [], stored = []) {
  const changedKeys = new Set(
    (Array.isArray(read) ? read : []).map(entryStableKey).filter(Boolean)
  );
  const kept = (Array.isArray(stored) ? stored : []).filter((entry) => {
    const key = entryStableKey(entry);
    return !key || !changedKeys.has(key);
  });
  const additions = runningRewatchSessions(read);
  const bySessionKey = new Map();
  [...kept, ...additions].forEach((entry) => {
    const key = `${entryStableKey(entry) || ""}:${entry.rewatch_id ?? 0}`;
    bySessionKey.set(key, entry);
  });
  return Array.from(bySessionKey.entries())
    .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
    .map(([, entry]) => entry);
}

export function rewatchRunMatches(run, contentId) {
  const normalized = String(contentId || "").toLowerCase();
  if (!normalized) return false;
  return (
    String(run?.contentId || "").toLowerCase() === normalized ||
    (run?.matchKeys || []).some((key) => String(key).toLowerCase() === normalized)
  );
}

export function runningRewatchSessionsOf(entries = [], contentId) {
  const normalized = String(contentId || "").toLowerCase();
  return runningRewatchSessions(entries).filter((entry) => {
    const media = mediaOfEntry(entry);
    if (!media) return false;
    const canonical = canonicalRewatchContentId(media, entry.mediaType || "shows");
    return (
      String(canonical || "").toLowerCase() === normalized ||
      rewatchMatchKeys(media, canonical || "").some(
        (key) => String(key).toLowerCase() === normalized
      )
    );
  });
}

export function rewatchedCatalogueEpisodesOf(entries = [], contentId) {
  const pairs = new Set();
  runningRewatchSessionsOf(entries, contentId).forEach((entry) => {
    catalogueRewatchedEpisodes(entry).forEach((episode) => {
      pairs.add(`${episode.seasonNumber}:${episode.episodeNumber}`);
    });
  });
  return pairs;
}

function mediaMatchesTarget(media = {}, target = {}) {
  const left = media.ids || {};
  const right = target.ids || {};
  for (const key of ["simkl", "imdb", "tmdb", "tvdb", "mal", "kitsu", "anidb", "anilist"]) {
    const a = key === "simkl" ? simklIdOf(left) : idsValue(left, key);
    const b = key === "simkl" ? simklIdOf(right) : idsValue(right, key);
    if (a && b && a === b) return true;
  }
  return false;
}

/** Running session ids that belong to the media target (and its catalogue season when known). */
export function activeRewatchSessionIds(entries = [], media = {}, library = []) {
  const running = runningRewatchSessions(entries).filter((entry) =>
    mediaMatchesTarget(mediaOfEntry(entry) || {}, media)
  );
  const season = media?.episode?.season == null ? null : Number(media.episode.season);
  if (!library.length || season == null || season <= 0) return running;
  const seriesIds = new Set(
    library
      .filter((row) => !row?.is_rewatch && mediaMatchesTarget(mediaOfEntry(row) || {}, media))
      .map((row) => canonicalRewatchContentId(mediaOfEntry(row) || {}, row.mediaType || "shows"))
      .filter(Boolean)
      .map((id) => id.toLowerCase())
  );
  return running.filter((entry) => {
    const sessionContentId = canonicalRewatchContentId(
      mediaOfEntry(entry) || {},
      entry.mediaType || "shows"
    );
    if (seriesIds.has(String(sessionContentId || "").toLowerCase())) return true;
    return true;
  });
}

export function activeRewatchSessionId(entries = [], media = {}, library = []) {
  const sessions = activeRewatchSessionIds(entries, media, library);
  if (!sessions.length) return null;
  return (
    sessions
      .slice()
      .sort(
        (left, right) =>
          (parseUtcMs(right.last_watched_at) ?? -Infinity) -
          (parseUtcMs(left.last_watched_at) ?? -Infinity)
      )[0].rewatch_id ?? null
  );
}

export function activeRewatchSessionIdForEpisode(
  entries = [],
  media = {},
  seasonNumber,
  episodeNumber,
  library = []
) {
  const sessions = activeRewatchSessionIds(entries, media, library);
  const matches = sessions.filter((entry) =>
    catalogueRewatchedEpisodes(entry).some(
      (episode) =>
        episode.episodeNumber === Number(episodeNumber) &&
        (seasonNumber == null || episode.seasonNumber === Number(seasonNumber))
    )
  );
  if (!matches.length) return null;
  matches.sort(
    (left, right) =>
      (parseUtcMs(right.last_watched_at) ?? -Infinity) -
      (parseUtcMs(left.last_watched_at) ?? -Infinity)
  );
  return matches[0].rewatch_id ?? null;
}

export function rewatchSessionHolds(entries = [], contentId, season, episode) {
  const episodes = rewatchedCatalogueEpisodesOf(entries, contentId);
  return episodes.has(`${Number(season || 0)}:${Number(episode || 0)}`);
}

export function rewatchSessionEnded(entries = [], rewatchId) {
  if (rewatchId == null) return false;
  return (Array.isArray(entries) ? entries : []).some(
    (entry) =>
      entry?.is_rewatch === true &&
      Number(entry.rewatch_id) === Number(rewatchId) &&
      Boolean(entry.rewatch_status) &&
      !isRunningRewatchSession(entry)
  );
}

export function markContinuesRunningRewatch(snapshot = {}, media = {}) {
  const episode = media.episode;
  if (!episode || episode.number == null) return false;
  const entries = snapshot.entries || [];
  const entry = entries.find((row) => mediaMatchesTarget(mediaOfEntry(row) || {}, media));
  if (!entry) return false;
  if (
    (entry.seasons || []).some((season) =>
      (season?.episodes || []).some((item) => item?.watched_at != null)
    )
  ) {
    return false;
  }
  const runs = snapshot.rewatchRuns || [];
  const run = runs.find(
    (candidate) =>
      rewatchRunMatches(candidate, media.contentId) ||
      rewatchRunMatches(candidate, canonicalRewatchContentId(media, "shows"))
  );
  if (!run) return false;
  const sessions = snapshot.rewatchSessions || [];
  if (
    rewatchedCatalogueEpisodesOf(sessions, run.contentId).has(
      `${Number(episode.season || 0)}:${Number(episode.number)}`
    )
  ) {
    return true;
  }
  if (Number(run.seasonNumber) === 0) {
    return (
      Number(episode.season || 0) === 0 && Number(episode.number) === Number(run.episodeNumber) + 1
    );
  }
  return (
    episode.season != null &&
    Number(episode.season) === Number(run.seasonNumber) &&
    Number(episode.number) === Number(run.episodeNumber) + 1
  );
}
