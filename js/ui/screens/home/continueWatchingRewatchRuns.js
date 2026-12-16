// Android RewatchRunNextUpSeeds.kt: moves a rewatched series onto its run position.
export function rewatchRunMatchesContentId(run = {}, contentId = "") {
  const candidate = String(contentId || "")
    .trim()
    .toLowerCase();
  if (!candidate) return false;
  if (
    String(run.contentId || "")
      .trim()
      .toLowerCase() === candidate
  )
    return true;
  return (run.matchKeys || []).some(
    (key) =>
      String(key || "")
        .trim()
        .toLowerCase() === candidate
  );
}

function newestRunForSeed(runs, contentId) {
  let best = null;
  runs.forEach((run) => {
    if (!rewatchRunMatchesContentId(run, contentId)) return;
    if (!best || Number(run.markedAtEpochMs || 0) > Number(best.markedAtEpochMs || 0)) {
      best = run;
    }
  });
  return best;
}

export function applyRewatchRunPositions(seeds = [], runs = [], { cutoffMs = 0 } = {}) {
  const list = Array.isArray(seeds) ? seeds : [];
  const activeRuns = Array.isArray(runs) ? runs : [];
  if (!activeRuns.length) return list;
  const moved = list.map((seed) => {
    const run = newestRunForSeed(activeRuns, seed?.contentId);
    if (!run) return seed;
    const markedAt = Number(run.markedAtEpochMs || 0);
    if (markedAt < Number(seed?.updatedAt || 0)) return seed;
    const seasonNumber = Number(run.seasonNumber);
    const episodeNumber = Number(run.episodeNumber);
    if (!Number.isFinite(seasonNumber) || !Number.isFinite(episodeNumber)) return seed;
    if (seasonNumber <= 0 || episodeNumber <= 0) return seed;
    if (Number(seed?.season) === seasonNumber && Number(seed?.episode) === episodeNumber) {
      return { ...seed, simklRewatchRun: true };
    }
    return {
      ...seed,
      season: seasonNumber,
      episode: episodeNumber,
      updatedAt: Math.max(Number(seed?.updatedAt || 0), markedAt),
      videoId: "",
      simklRewatchRun: true
    };
  });
  const seenRunIds = new Set();
  const added = [];
  activeRuns.forEach((run) => {
    const contentId = String(run?.contentId || "").trim();
    if (!contentId) return;
    const seasonNumber = Number(run.seasonNumber);
    const episodeNumber = Number(run.episodeNumber);
    const markedAt = Number(run.markedAtEpochMs || 0);
    if (!Number.isFinite(seasonNumber) || !Number.isFinite(episodeNumber)) return;
    if (seasonNumber <= 0 || episodeNumber <= 0) return;
    if (cutoffMs > 0 && markedAt < cutoffMs) return;
    if (list.some((seed) => rewatchRunMatchesContentId(run, seed?.contentId))) return;
    const runKey = contentId.toLowerCase();
    if (seenRunIds.has(runKey)) return;
    seenRunIds.add(runKey);
    added.push({
      contentId,
      contentType: "series",
      videoId: "",
      season: seasonNumber,
      episode: episodeNumber,
      title: contentId,
      episodeTitle: "",
      positionMs: 100,
      durationMs: 100,
      progressPercent: 100,
      updatedAt: markedAt,
      source: "simkl_rewatch",
      simklRewatchRun: true
    });
  });
  return [...moved, ...added].sort(
    (left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0)
  );
}

/** Android optimisticRewatchRunFor: the run a Continue Watching mark asks for. */
export function optimisticRewatchRunForContinueWatchingItem(
  item = {},
  accountRuns = [],
  optimisticRuns = {},
  now = Date.now()
) {
  const contentId = String(item?.contentId || "").trim();
  if (!contentId) return null;
  const accountRun = (Array.isArray(accountRuns) ? accountRuns : []).find((run) =>
    rewatchRunMatchesContentId(run, contentId)
  );
  if (!accountRun) return null;
  const optimistic =
    optimisticRuns instanceof Map
      ? optimisticRuns.get(accountRun.contentId)
      : Array.isArray(optimisticRuns)
        ? optimisticRuns.find((run) => run?.contentId === accountRun.contentId)
        : optimisticRuns?.[accountRun.contentId];
  const atOrPast = (candidate) =>
    Number(candidate?.seasonNumber || 0) > Number(accountRun.seasonNumber || 0) ||
    (Number(candidate?.seasonNumber || 0) === Number(accountRun.seasonNumber || 0) &&
      Number(candidate?.episodeNumber || 0) >= Number(accountRun.episodeNumber || 0));
  const run = optimistic && atOrPast(optimistic) ? optimistic : accountRun;
  const runSeason = Number(run.seasonNumber || 0);
  const runEpisode = Number(run.episodeNumber || 0);
  const itemSeason = item.season == null ? null : Number(item.season);
  const itemEpisode = item.episode == null ? null : Number(item.episode);
  let markedSeason = itemSeason;
  let markedEpisode = itemEpisode;
  if (item.isNextUp) {
    const seedSeason = item.seedSeason == null ? null : Number(item.seedSeason);
    const seedEpisode = item.seedEpisode == null ? null : Number(item.seedEpisode);
    if (seedSeason != null && seedSeason !== runSeason) return null;
    if (seedEpisode != null) {
      if (seedEpisode !== runEpisode) return null;
    } else if (seedSeason == null || itemEpisode == null || itemEpisode - 1 !== runEpisode) {
      return null;
    }
    if (markedEpisode == null) return null;
  } else {
    if (markedSeason == null || markedEpisode == null) return null;
    if (markedSeason !== runSeason) return null;
    if (markedEpisode !== runEpisode && markedEpisode !== runEpisode + 1) return null;
  }
  if (markedEpisode == null || !Number.isFinite(markedEpisode) || markedEpisode <= 0) return null;
  const advancedSeason = runSeason === 0 ? 0 : markedSeason == null ? runSeason : markedSeason;
  const advancedEpisode = runSeason === 0 ? runEpisode + 1 : markedEpisode;
  return {
    ...run,
    seasonNumber: advancedSeason,
    episodeNumber: advancedEpisode,
    markedAtEpochMs: now
  };
}
