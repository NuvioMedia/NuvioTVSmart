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
