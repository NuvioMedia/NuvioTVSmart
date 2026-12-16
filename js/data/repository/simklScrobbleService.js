import { SimklAuthService, simklRequest } from "./simklAuthService.js";
import { SimklSyncService } from "./simklSyncService.js";
import { SimklRewatchMode, TraktSettingsStore } from "../local/traktSettingsStore.js";
import {
  activeRewatchSessionId,
  simklCompletionThresholdPercent,
  simklPlaybackHadSession,
  simklScrobbleQuery,
  shouldRecordSimklRewatchOnStop
} from "./simklRewatchMode.js";
import { SimklRewatchConsent } from "./simklRewatchConsent.js";
import { ProfileManager } from "../../core/profile/profileManager.js";

const START_DEBOUNCE_MS = 15000;
let startTimer = null;
let failures = 0;
let lastAction = null;
const playbackStateByKey = new Map();

function playbackKey(context = {}) {
  return [
    context.contentId || "",
    context.videoId || "",
    context.contentType || "",
    context.seasonNumber ?? "",
    context.episodeNumber ?? ""
  ].join("|");
}

function enrichContextWithPlaybackState(action, context = {}) {
  const key = playbackKey(context);
  const state = playbackStateByKey.get(key);
  if (action === "stop") playbackStateByKey.delete(key);
  if (!state && action !== "stop") return context;
  return {
    ...context,
    startProgressPercent:
      context.startProgressPercent ?? state?.startProgressPercent ?? null,
    hasPlaybackSession:
      context.hasPlaybackSession ?? Boolean(state?.started)
  };
}

function activeProfileId() {
  return String(ProfileManager.getActiveProfileId() || "1");
}

function clearStartTimer() {
  if (startTimer) clearTimeout(startTimer);
  startTimer = null;
}

function normalizeProgress(value) {
  return Math.round(Math.max(0, Math.min(100, Number(value || 0))) * 100) / 100;
}

function buildPayload(context = {}) {
  const snapshot = SimklSyncService.getSnapshot();
  const entry = SimklSyncService.findEntry(snapshot, {
    contentId: context.contentId,
    imdbId: context.imdbId,
    tmdbId: context.tmdbId
  });
  let ids = SimklSyncService.externalIds(context, entry);
  let season = context.seasonNumber == null ? null : Number(context.seasonNumber);
  let episode = context.episodeNumber == null ? null : Number(context.episodeNumber);
  const animeVideoMatch = String(context.videoId || "").match(
    /^(mal|anidb|anilist|kitsu):(\d+):(\d+)/i
  );
  const isAnime = entry?.mediaType === "anime" || Boolean(animeVideoMatch);
  if (animeVideoMatch) {
    ids = { [animeVideoMatch[1].toLowerCase()]: Number(animeVideoMatch[2]) };
    season = null;
    episode = Number(animeVideoMatch[3]);
  } else if (isAnime && season != null && season > 0) {
    for (const key of ["simkl", "mal", "anidb", "anilist", "kitsu"]) delete ids[key];
  }
  const media = {
    title: context.title || undefined,
    year: context.year == null ? undefined : Number(context.year),
    ids
  };
  const payload = { progress: normalizeProgress(context.progressPercent) };
  if (context.contentType !== "series") {
    payload.movie = media;
  } else {
    if (isAnime && season == null) payload.anime = media;
    else payload.show = media;
    payload.episode = {
      ...(season == null ? {} : { season }),
      number: episode,
      ...(context.episodeTitle ? { title: context.episodeTitle } : {})
    };
  }
  return { payload, entry, isAnime };
}

function responseOutcome(action, progressPercent, thresholdPercent, payload) {
  const reported = String(payload?.action || "").toLowerCase();
  if (reported === "scrobble" || reported === "pause" || reported === "start") {
    return reported;
  }
  if (action === "start") return "start";
  if (action === "pause") return "pause";
  return Number(progressPercent) >= Number(thresholdPercent) ? "scrobble" : "pause";
}

async function markLocallyWatched(context) {
  const { watchedItemsRepository } = await import("./watchedItemsRepository.js");
  await watchedItemsRepository.mark(
    {
      contentId: context.contentId,
      contentType: context.contentType,
      imdbId: context.imdbId || null,
      tmdbId: context.tmdbId || null,
      traktId: context.traktId || null,
      title: context.title,
      season: context.contentType === "series" ? context.seasonNumber : null,
      episode: context.contentType === "series" ? context.episodeNumber : null,
      watchedAt: Date.now()
    },
    { skipTrackingWrite: true }
  );
}

async function send(action, context) {
  if (!SimklAuthService.isAuthenticated() || failures >= 3) return;
  if (context.contentType === "series" && !Number(context.episodeNumber || 0)) return;
  try {
    const settings = TraktSettingsStore.get();
    const mode = settings.simklRewatchMode || SimklRewatchMode.OFF;
    const accountType = SimklAuthService.getCurrentAuthState().accountType;
    const threshold = simklCompletionThresholdPercent(
      settings.simklWatchedThresholdPercent,
      context.contentEndPercent
    );
    const snapshot = SimklSyncService.getSnapshot();
    const { payload: requestPayload, entry } = buildPayload(context);
    const ids = SimklSyncService.externalIds(context, entry);
    const mediaRef = {
      contentId: context.contentId,
      imdbId: context.imdbId || ids.imdb || null,
      tmdbId: context.tmdbId || ids.tmdb || null,
      ids,
      contentType: context.contentType,
      episode:
        context.contentType === "series" && context.episodeNumber != null
          ? {
              season:
                context.seasonNumber == null ? null : Number(context.seasonNumber),
              number: Number(context.episodeNumber)
            }
          : null
    };
    const runningSessionId = activeRewatchSessionId(
      snapshot.rewatchSessions || [],
      mediaRef,
      snapshot.entries || []
    );
    if (runningSessionId != null) SimklRewatchConsent.releaseGrant(mediaRef);
    const hasPlaybackSession = simklPlaybackHadSession(
      context.hasPlaybackSession !== false,
      context.startProgressPercent,
      threshold
    );
    const recordRewatch = shouldRecordSimklRewatchOnStop({
      mode,
      accountType,
      action,
      progressPercent: context.progressPercent,
      completionThresholdPercent: threshold,
      hasRunningSession: runningSessionId != null,
      consented: SimklRewatchConsent.grantedFor(mediaRef),
      hasPlaybackSession
    });
    const query = new URLSearchParams(simklScrobbleQuery(threshold, recordRewatch)).toString();
    const { payload } = await simklRequest(`/scrobble/${action}?${query}`, {
      method: "POST",
      body: requestPayload,
      retry: false
    });
    failures = 0;
    lastAction = action === "stop" ? null : action;
    const key = playbackKey(context);
    if (action === "start") {
      playbackStateByKey.set(key, {
        ...(playbackStateByKey.get(key) || {}),
        started: true
      });
    }
    if (String(payload?.rewatch_status || "").toLowerCase() === "pro_required") {
      SimklAuthService.markPlanAsFree();
    }
    if (payload?.rewatch_id != null) {
      if (context.contentType !== "series") SimklRewatchConsent.releaseGrant(mediaRef);
      SimklSyncService.scheduleRewatchAdoption?.();
    }
    if (action === "stop") {
      SimklRewatchConsent.clearDismissal(mediaRef);
      const outcome = responseOutcome(
        action,
        context.progressPercent,
        threshold,
        payload
      );
      if (outcome === "scrobble") {
        await markLocallyWatched(context);
      }
    }
  } catch (error) {
    failures += 1;
    console.warn(`[SimklScrobble] ${action} failed`, error);
  }
}

export const SimklScrobbleService = {
  isEnabled() {
    return SimklAuthService.isAuthenticated();
  },

  start(context) {
    clearStartTimer();
    const key = playbackKey(context);
    playbackStateByKey.set(key, {
      ...(playbackStateByKey.get(key) || {}),
      started: false,
      startProgressPercent: Number(context?.progressPercent || 0)
    });
    startTimer = setTimeout(() => {
      startTimer = null;
      void send("start", context);
    }, START_DEBOUNCE_MS);
  },

  pause(context) {
    clearStartTimer();
    void send("pause", enrichContextWithPlaybackState("pause", context));
  },

  stop(context) {
    clearStartTimer();
    void send("stop", enrichContextWithPlaybackState("stop", context));
    lastAction = null;
  },

  cancel() {
    clearStartTimer();
    failures = 0;
    lastAction = null;
    playbackStateByKey.clear();
  }
};
