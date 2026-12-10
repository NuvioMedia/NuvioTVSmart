import { parseEpisodeReleaseInstant, parseIsoTimestamp } from "../util/episodeReleaseDate.js";
import {
  CALENDAR_MISSING_RECHECK_MS,
  calendarRetryAt,
  isCalendarStale,
  nextCalendarRefreshAt,
  trimCalendarEpisodes
} from "./calendarPolicy.js";

// Android CalendarSnapshots: the cached row is the single source of truth for
// what the calendar shows, while pending/retries describe the sync state.
export const CALENDAR_PULL_OVERLAP_SECONDS = 120;

function emptySnapshot(snapshot = {}) {
  return {
    series: Array.isArray(snapshot.series) ? snapshot.series : [],
    cursor: snapshot.cursor || null,
    pending: Array.isArray(snapshot.pending) ? snapshot.pending : [],
    retries: snapshot.retries && typeof snapshot.retries === "object" ? snapshot.retries : {}
  };
}

function withResultRow(target, fields) {
  return {
    contentId: target.contentId,
    contentType: target.contentType,
    name: fields.name,
    poster: fields.poster || null,
    background: fields.background || null,
    logo: fields.logo || null,
    episodes: fields.episodes || [],
    fetchedAt: fields.fetchedAt,
    nextRefreshAt: fields.nextRefreshAt
  };
}

export function withCalendarResults(snapshot, results = [], nowMs = Date.now()) {
  const base = emptySnapshot(snapshot);
  if (!Array.isArray(results) || !results.length) {
    return snapshot;
  }
  const now = Number(nowMs || 0);
  const byId = new Map(base.series.map((entry) => [entry.contentId, entry]));
  const pending = new Set(base.pending);
  const retries = { ...base.retries };

  results.forEach(({ target, result }) => {
    if (!target?.contentId || !result) {
      return;
    }
    const id = target.contentId;
    if (result.status === "found") {
      const schedule = result.schedule || {};
      const episodes = trimCalendarEpisodes(schedule.episodes || [], now);
      byId.set(
        id,
        withResultRow(target, {
          name: schedule.name || target.name,
          poster: schedule.poster || target.poster,
          background: schedule.background || target.background,
          logo: schedule.logo || target.logo,
          episodes,
          fetchedAt: now,
          nextRefreshAt: nextCalendarRefreshAt(
            episodes,
            now,
            episodes.length === 0 &&
              (Array.isArray(schedule.episodes) ? schedule.episodes : []).some(
                (episode) => parseEpisodeReleaseInstant(episode?.released) != null
              )
          )
        })
      );
      pending.add(id);
      delete retries[id];
      return;
    }
    if (result.status === "missing") {
      const existing = byId.get(id);
      byId.set(
        id,
        withResultRow(target, {
          name: existing?.name || target.name,
          poster: existing?.poster || target.poster,
          background: existing?.background || target.background,
          logo: existing?.logo || target.logo,
          episodes: trimCalendarEpisodes(existing?.episodes || [], now),
          fetchedAt: now,
          nextRefreshAt: now + CALENDAR_MISSING_RECHECK_MS
        })
      );
      pending.add(id);
      delete retries[id];
      return;
    }
    if (result.status === "failed") {
      const failures = Number(retries[id]?.failures || 0) + 1;
      retries[id] = { failures, retryAt: calendarRetryAt(failures, now) };
    }
  });

  return {
    ...base,
    series: Array.from(byId.values()),
    pending: Array.from(pending),
    retries
  };
}

function remoteRowToSeries(row = {}) {
  const contentId = String(row.contentId || row.content_id || "").trim();
  return {
    contentId,
    contentType: String(row.contentType || row.content_type || "series"),
    name: String(row.name || contentId),
    poster: row.poster || null,
    background: row.background || null,
    logo: row.logo || null,
    episodes: Array.isArray(row.episodes) ? row.episodes : [],
    fetchedAt: Number(row.fetchedAt ?? row.fetched_at ?? 0) || 0,
    nextRefreshAt: Number(row.nextRefreshAt ?? row.next_refresh_at ?? 0) || 0
  };
}

export function withCalendarRemote(snapshot, rows = []) {
  const base = emptySnapshot(snapshot);
  if (!Array.isArray(rows) || !rows.length) {
    return snapshot;
  }
  const byId = new Map(base.series.map((entry) => [entry.contentId, entry]));
  const superseded = new Set();
  rows.forEach((row) => {
    const series = remoteRowToSeries(row);
    if (!series.contentId) {
      return;
    }
    const local = byId.get(series.contentId);
    if (!local || series.fetchedAt > Number(local.fetchedAt || 0)) {
      byId.set(series.contentId, series);
      superseded.add(series.contentId);
    }
  });

  let newestCursor = base.cursor;
  let newestAt = parseIsoTimestamp(base.cursor);
  rows.forEach((row) => {
    const updatedAt = String(row.updatedAt || row.updated_at || "").trim();
    const parsed = parseIsoTimestamp(updatedAt);
    if (!parsed) {
      return;
    }
    if (newestAt == null || parsed > newestAt) {
      newestAt = parsed;
      newestCursor = updatedAt;
    }
  });

  return {
    ...base,
    series: Array.from(byId.values()),
    cursor: newestCursor,
    pending: base.pending.filter((id) => !superseded.has(id))
  };
}

export function prunedCalendarSnapshot(snapshot, trackedIds = new Set(), nowMs = Date.now()) {
  const base = emptySnapshot(snapshot);
  const tracked = trackedIds instanceof Set ? trackedIds : new Set(trackedIds || []);
  const kept = base.series.filter(
    (entry) => tracked.has(entry.contentId) || !isCalendarStale(entry, nowMs)
  );
  const retryKeys = Object.keys(base.retries);
  if (kept.length === base.series.length && retryKeys.every((key) => tracked.has(key))) {
    return snapshot;
  }
  const keptIds = new Set(kept.map((entry) => entry.contentId));
  return {
    ...base,
    series: kept,
    pending: base.pending.filter((id) => keptIds.has(id)),
    retries: Object.fromEntries(
      retryKeys.filter((key) => tracked.has(key)).map((key) => [key, base.retries[key]])
    )
  };
}

export function calendarPullSince(cursor) {
  const instant = parseIsoTimestamp(cursor);
  if (instant == null) {
    return null;
  }
  return new Date(instant - CALENDAR_PULL_OVERLAP_SECONDS * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
}
