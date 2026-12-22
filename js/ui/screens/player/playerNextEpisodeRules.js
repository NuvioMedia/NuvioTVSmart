import {
  END_OF_VIDEO_EPSILON_SECONDS,
  findFollowingPostCreditsScene
} from "../../../core/player/skipIntervalRules.js";

const VALID_NEXT_EPISODE_THRESHOLD_MODES = new Set(["PERCENTAGE", "MINUTES_BEFORE_END"]);
const OUTRO_SEGMENT_TYPES = new Set(["outro", "ed", "mixed-ed"]);
const ISO_DATE_PATTERN = /\b\d{4}-\d{2}-\d{2}\b/;

function parseEpisodeReleaseInstant(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return null;
  }

  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  const parsed = Date.parse(dateOnly ? `${raw}T00:00:00.000Z` : raw);
  if (Number.isFinite(parsed)) {
    return parsed;
  }

  const embeddedDate = raw.match(ISO_DATE_PATTERN)?.[0] || "";
  if (!embeddedDate) {
    return null;
  }
  const embeddedParsed = Date.parse(`${embeddedDate}T00:00:00.000Z`);
  return Number.isFinite(embeddedParsed) ? embeddedParsed : null;
}

function hasEpisodeAired(value, now = Date.now()) {
  const raw = String(value || "").trim();
  if (!raw) {
    return true;
  }

  const releaseTime = parseEpisodeReleaseInstant(raw);
  if (!Number.isFinite(releaseTime)) {
    return true;
  }

  const nowTime = Number(now);
  return Number.isFinite(nowTime) ? releaseTime <= nowTime : true;
}

function normalizeNextEpisodeThresholdMode(value) {
  const mode = String(value || "")
    .trim()
    .toUpperCase();
  return VALID_NEXT_EPISODE_THRESHOLD_MODES.has(mode) ? mode : "PERCENTAGE";
}

function normalizeThresholdPercent(value) {
  const percent = Number(value);
  if (!Number.isFinite(percent)) {
    return 99;
  }
  return Math.round(Math.max(97, Math.min(100, percent)) * 2) / 2;
}

function normalizeThresholdMinutesBeforeEnd(value) {
  const minutes = Number(value);
  if (!Number.isFinite(minutes)) {
    return 2;
  }
  return Math.round(Math.max(0, Math.min(3.5, minutes)) * 2) / 2;
}

function getOutroSegments(skipIntervals = [], durationSeconds = 0) {
  const duration = Number(durationSeconds);
  return (
    (Array.isArray(skipIntervals) ? skipIntervals : [])
      .filter((interval) =>
        OUTRO_SEGMENT_TYPES.has(
          String(interval?.type || "")
            .trim()
            .toLowerCase()
        )
      )
      .filter(
        (interval) =>
          Number.isFinite(Number(interval?.startTime)) && Number.isFinite(Number(interval?.endTime))
      )
      .map((interval) => ({
        ...interval,
        startTime: Number(interval.startTime),
        endTime: Number(interval.endTime)
      }))
      // Outro timestamps from a longer release can start after this file ends.
      // They can never be reached, so fall back to the user's threshold.
      .filter((interval) => !(duration > 0) || interval.startTime < duration)
  );
}

function shouldShowNextEpisodeCard({
  positionSeconds = 0,
  durationSeconds = 0,
  skipIntervals = [],
  thresholdMode = "PERCENTAGE",
  thresholdPercent = 99,
  thresholdMinutesBeforeEnd = 2
} = {}) {
  const duration = Number(durationSeconds);
  const position = Number(positionSeconds);
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position) || position < 0) {
    return false;
  }

  if (position > duration + END_OF_VIDEO_EPSILON_SECONDS) return false;

  const outroSegments = getOutroSegments(skipIntervals, duration);
  if (outroSegments.length) {
    const latestOutroEndSeconds = Math.max(...outroSegments.map((interval) => interval.endTime));
    const postOutroGapSeconds = duration - latestOutroEndSeconds;
    const mode = normalizeNextEpisodeThresholdMode(thresholdMode);
    const userThresholdSeconds =
      mode === "MINUTES_BEFORE_END"
        ? normalizeThresholdMinutesBeforeEnd(thresholdMinutesBeforeEnd) * 60
        : ((100 - normalizeThresholdPercent(thresholdPercent)) / 100) * duration;

    const latestOutro = outroSegments.reduce((latest, interval) =>
      interval.endTime > latest.endTime ? interval : latest
    );
    const scene = findFollowingPostCreditsScene(latestOutro, skipIntervals, duration);
    if (scene) {
      const sceneEnd = Math.min(duration, Number(scene.endTime));
      const userTrigger = duration - userThresholdSeconds;
      // A heuristic scene is only a guess: follow the user's threshold, but never before the
      // outro ends. A known scene holds the card until it ends.
      const earliestCard = scene.provider === "heuristic" ? Number(scene.startTime) : sceneEnd;
      return position >= Math.max(earliestCard, userTrigger);
    }

    if (postOutroGapSeconds > userThresholdSeconds) {
      if (mode === "MINUTES_BEFORE_END") {
        const remainingSeconds = duration - position;
        return (
          remainingSeconds <= normalizeThresholdMinutesBeforeEnd(thresholdMinutesBeforeEnd) * 60
        );
      }
      return position / duration >= normalizeThresholdPercent(thresholdPercent) / 100;
    }

    return position >= Math.min(...outroSegments.map((interval) => interval.startTime));
  }

  const mode = normalizeNextEpisodeThresholdMode(thresholdMode);
  if (mode === "MINUTES_BEFORE_END") {
    const remainingSeconds = duration - position;
    return remainingSeconds <= normalizeThresholdMinutesBeforeEnd(thresholdMinutesBeforeEnd) * 60;
  }
  return position / duration >= normalizeThresholdPercent(thresholdPercent) / 100;
}

function shouldEnterStillWatchingPrompt({
  stillWatchingEnabled = false,
  autoPlayNextEpisodeEnabled = false,
  nextEpisodeHasAired = false,
  consecutiveAutoPlayCount = 0,
  threshold = 3
} = {}) {
  return (
    Boolean(stillWatchingEnabled) &&
    Boolean(autoPlayNextEpisodeEnabled) &&
    Boolean(nextEpisodeHasAired) &&
    Number(consecutiveAutoPlayCount || 0) >= Number(threshold || 0)
  );
}

// Start of the earliest outro or credits interval followed by a post-credits scene: the skip button
// there jumps to the scene, so the next episode must be preloaded before it shows (Android parity).
function postCreditsSkipStartSeconds(skipIntervals = [], durationSeconds = 0) {
  const intervals = Array.isArray(skipIntervals) ? skipIntervals : [];
  const starts = intervals
    .filter((interval) => Number.isFinite(Number(interval?.startTime)))
    .filter((interval) =>
      findFollowingPostCreditsScene(interval, intervals, Number(durationSeconds))
    )
    .map((interval) => Number(interval.startTime));
  return starts.length ? Math.min(...starts) : null;
}

export {
  postCreditsSkipStartSeconds,
  hasEpisodeAired,
  normalizeNextEpisodeThresholdMode,
  normalizeThresholdMinutesBeforeEnd,
  normalizeThresholdPercent,
  shouldEnterStillWatchingPrompt,
  shouldShowNextEpisodeCard
};
