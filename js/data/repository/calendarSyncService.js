import { AuthManager } from "../../core/auth/authManager.js";
import { isMissingResourceError } from "./libraryRepositoryHelpers-01-library-source-mode.js";
import { SupabaseApi } from "../remote/supabase/supabaseApi.js";

const PULL_RPC = "sync_pull_calendar_series";
const PUSH_RPC = "sync_push_calendar_series";
const PUSH_BATCH_SIZE = 100;

let remoteUnavailable = false;

function clean(value) {
  const text = String(value ?? "").trim();
  return text || null;
}

function encodeEpisode(episode = {}) {
  const row = {
    video_id: String(episode.videoId || episode.video_id || "").trim(),
    season: Number(episode.season),
    episode: Number(episode.episode),
    released: String(episode.released || "").trim()
  };
  const title = clean(episode.title);
  const thumbnail = clean(episode.thumbnail);
  if (title) row.title = title;
  if (thumbnail) row.thumbnail = thumbnail;
  return row;
}

export function encodeCalendarSeries(series = {}) {
  const row = {
    content_id: String(series.contentId || series.content_id || "").trim(),
    content_type: String(series.contentType || series.content_type || "series"),
    name: String(series.name || ""),
    episodes: (Array.isArray(series.episodes) ? series.episodes : [])
      .map(encodeEpisode)
      .filter(
        (episode) =>
          episode.video_id && episode.season > 0 && episode.episode > 0 && episode.released
      ),
    fetched_at: Number(series.fetchedAt ?? series.fetched_at ?? 0) || 0,
    next_refresh_at: Number(series.nextRefreshAt ?? series.next_refresh_at ?? 0) || 0
  };
  const poster = clean(series.poster);
  const background = clean(series.background);
  const logo = clean(series.logo);
  if (poster) row.poster = poster;
  if (background) row.background = background;
  if (logo) row.logo = logo;
  return row;
}

export function decodeCalendarSeries(row = {}) {
  return {
    contentId: String(row.content_id || row.contentId || "").trim(),
    contentType: String(row.content_type || row.contentType || "series"),
    name: String(row.name || ""),
    poster: row.poster || null,
    background: row.background || null,
    logo: row.logo || null,
    episodes: (Array.isArray(row.episodes) ? row.episodes : []).map((episode) => ({
      videoId: String(episode.video_id || episode.videoId || "").trim(),
      season: Number(episode.season),
      episode: Number(episode.episode),
      title: cleaner(episode.title),
      released: String(episode.released || "").trim(),
      thumbnail: cleaner(episode.thumbnail)
    })),
    fetchedAt: Number(row.fetched_at ?? row.fetchedAt ?? 0) || 0,
    nextRefreshAt: Number(row.next_refresh_at ?? row.nextRefreshAt ?? 0) || 0,
    updatedAt: String(row.updated_at || row.updatedAt || "")
  };
}

function cleaner(value) {
  const text = String(value ?? "").trim();
  return text || null;
}

export const CalendarSyncService = {
  isRemoteUnavailable() {
    return remoteUnavailable;
  },

  async pull(profileId, since = null) {
    if (!AuthManager.isAuthenticated || remoteUnavailable) {
      return null;
    }
    try {
      const body = { p_profile_id: Number(profileId) || 1 };
      if (since) {
        body.p_since = String(since);
      }
      const rows = await SupabaseApi.rpc(PULL_RPC, body, true);
      return Array.isArray(rows)
        ? rows.map(decodeCalendarSeries).filter((row) => row.contentId)
        : null;
    } catch (error) {
      if (isMissingResourceError(error)) {
        remoteUnavailable = true;
        console.warn("Calendar sync is not available on this backend");
      } else {
        console.warn("Calendar pull failed", error);
      }
      return null;
    }
  },

  async push(profileId, series = []) {
    if (!AuthManager.isAuthenticated || remoteUnavailable) {
      return false;
    }
    try {
      for (let index = 0; index < series.length; index += PUSH_BATCH_SIZE) {
        const batch = series.slice(index, index + PUSH_BATCH_SIZE).map(encodeCalendarSeries);
        await SupabaseApi.rpc(
          PUSH_RPC,
          { p_series: batch, p_profile_id: Number(profileId) || 1 },
          true
        );
      }
      return true;
    } catch (error) {
      if (isMissingResourceError(error)) {
        remoteUnavailable = true;
        console.warn("Calendar sync is not available on this backend");
      } else {
        console.warn("Calendar push failed", error);
      }
      return false;
    }
  }
};
