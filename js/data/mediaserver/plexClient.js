import { withRequestTimeout } from "../../core/network/requestTimeout.js";
import { mediaServerDeviceId, newMediaServerId } from "./mediaBrowserClient.js";

/* global __NUVIO_APP_VERSION__ */

export const PLEX_ACCOUNT_URL = "https://plex.tv";
export const PLEX_CLIENTS_URL = "https://clients.plex.tv";
const SECTIONS_PATH = "/library/sections";
const METADATA_PATH = "/library/metadata";
const TRANSCODE_PATH = "/video/:/transcode/universal";
const SESSION_PARAM = "X-Plex-Session-Identifier";
const DECISION_FAILED_FROM = 2000;
const EPISODES_TTL_MS = 60000;
const MAX_CACHED_SHOWS = 32;
// The same HLS output the app asks Jellyfin and Emby for.
const TRANSCODE_PROFILE =
  "add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac&replace=true)";
const EPISODE_LIST_EXCLUDED =
  "Media,Genre,Country,Director,Writer,Role,Producer,Similar,Collection,Field,Mood,Style,Rating";
const TEXT_SUBTITLES = ["srt", "ass", "ssa", "vtt", "webvtt", "smi"];
const TYPE_NUMBERS = { movie: 1, series: 2 };
const ITEM_TYPES = { movie: "Movie", show: "Series", episode: "Episode" };
const AUDIO_LABELS = {
  dca: "DTS",
  "dca-ma": "DTS-HD MA",
  truehd: "TrueHD",
  eac3: "E-AC-3",
  ac3: "AC-3"
};
const CHANNEL_LABELS = { 1: "1.0", 2: "2.0", 6: "5.1", 8: "7.1" };

const episodeCache = new Map();

export const isPlexConnection = (connection) => connection?.providerId === "plex";

function clientFields() {
  return {
    "X-Plex-Product": "Nuvio",
    "X-Plex-Version":
      typeof __NUVIO_APP_VERSION__ !== "undefined" ? __NUVIO_APP_VERSION__ : "0.0.0",
    "X-Plex-Client-Identifier": mediaServerDeviceId(),
    "X-Plex-Platform": "Chrome",
    "X-Plex-Device": "Smart TV",
    "X-Plex-Device-Name": "Nuvio on Smart TV",
    "X-Plex-Provides": "player"
  };
}

function plexUrl(base, path, query = {}) {
  const url = new URL(base + path);
  for (const [key, value] of Object.entries(query))
    if (value != null) url.searchParams.set(key, String(value));
  return url.toString();
}

function failureFor(status) {
  if (status === 401) return "servers_failure_auth";
  if (status === 403) return "servers_error_forbidden";
  if (status === 404) return "servers_failure_not_found";
  return status >= 500 ? "servers_failure_unreachable" : "servers_error_failed";
}

// Null when the answer has one of the accepted error statuses or no body.
async function send(
  url,
  { method = "GET", headers = {}, accepted = [], timeoutMs = 15000, readBody = true, signal } = {}
) {
  return withRequestTimeout(
    async (requestSignal) => {
      let response;
      try {
        response = await fetch(url, {
          method,
          headers: { Accept: "application/json", ...headers },
          ...(requestSignal ? { signal: requestSignal } : {}),
          redirect: "error"
        });
      } catch (cause) {
        throw new Error("servers_failure_unreachable", { cause });
      }
      if (accepted.includes(response.status)) return null;
      if (!response.ok) {
        const error = new Error(failureFor(response.status));
        error.status = response.status;
        throw error;
      }
      if (!readBody) {
        void response.body?.cancel?.().catch?.(() => {});
        return null;
      }
      const raw = await response.text();
      return raw ? JSON.parse(raw) : null;
    },
    timeoutMs,
    signal
  );
}

export function plexTvRequest(method, base, path, { token, query, accepted } = {}) {
  return send(plexUrl(base, path, query), {
    method,
    accepted,
    headers: { ...clientFields(), ...(token ? { "X-Plex-Token": token } : {}) }
  });
}

// The TV's image and video elements cannot send headers, so the server takes everything in the
// address, which it reads the same way.
function serverUrl(connection, path, query) {
  return plexUrl(connection.address, path, {
    ...clientFields(),
    ...query,
    "X-Plex-Token": connection.token
  });
}

async function get(connection, path, query, options) {
  return (await send(serverUrl(connection, path, query), options))?.MediaContainer || {};
}

/** The id of the Plex server that answers at this address. */
export async function plexMachineId(address) {
  const reply = await send(plexUrl(address, "/identity"), { timeoutMs: 8000 });
  return reply?.MediaContainer?.machineIdentifier || null;
}

function picture(connection, path, width, height) {
  if (/^https?:\/\//i.test(path || "")) return path;
  if (!String(path || "").startsWith("/")) return null;
  return plexUrl(connection.address, "/photo/:/transcode", {
    width,
    height,
    minSize: 1,
    upscale: 1,
    url: path,
    "X-Plex-Token": connection.token
  });
}

const poster = (connection, path) => picture(connection, path, 400, 600);
const backdrop = (connection, path) => picture(connection, path, 1920, 1080);

// Guid lists carry imdb://, tmdb:// and tvdb://. Libraries on the older agents only have the
// guid field: com.plexapp.agents.imdb://tt0133093?lang=en, or HAMA's anidb-23 for anime.
export function plexProviderIds(item) {
  const ids = {};
  const add = (name, value) => {
    const id =
      name === "Imdb"
        ? String(value || "")
            .match(/^tt\d+$/i)?.[0]
            .toLowerCase()
        : String(value || "").match(/^\d+/)?.[0];
    if (id && !ids[name]) ids[name] = id;
  };
  const names = { imdb: "Imdb", tmdb: "Tmdb", tvdb: "Tvdb" };
  for (const guid of item.Guid || []) {
    const [scheme, value] = String(guid.id || "").split("://");
    const name = names[scheme.toLowerCase()];
    if (name) add(name, value);
  }
  const legacy = String(item.guid || "").match(/^com\.plexapp\.agents\.([a-z0-9]+):\/\/([^/?]+)/i);
  if (legacy) {
    const agent = legacy[1].toLowerCase();
    if (agent === "hama") {
      const [, source, id] = legacy[2].match(/^([a-z]+)\d*-(.+)$/i) || [];
      const name = { ...names, anidb: "Anidb" }[String(source).toLowerCase()];
      if (name) add(name, id);
    } else {
      const name = {
        ...names,
        themoviedb: "Tmdb",
        thetvdb: "Tvdb",
        thetvdbdvdorder: "Tvdb"
      }[agent];
      if (name) add(name, legacy[2]);
    }
  }
  return ids;
}

function resolutionLines(label) {
  const value = String(label || "").toLowerCase();
  if (/4k|uhd/.test(value)) return 2160;
  return value === "sd" ? 480 : Number(value.match(/\d{3,4}/)?.[0]) || null;
}

// A track's title is its owner's free text, which Plex also puts in extendedDisplayTitle. Read
// as tags it would name formats the file does not have.
function trackDescription(stream = {}) {
  const text = String(stream.extendedDisplayTitle || stream.displayTitle || "");
  const own = String(stream.title || "").trim();
  return own ? text.split(own).join(" ").trim() : text;
}

function mediaSource(item, media) {
  const part = media.Part?.[0];
  if (!part) return null;
  const video = part.Stream?.find((stream) => stream.streamType === 1);
  const audio = part.Stream?.find((stream) => stream.streamType === 2);
  const resolution = String(media.videoResolution || "");
  const container = String(media.container || "").toUpperCase();
  const version = item.Media.length > 1 ? media.title || item.editionTitle : "";
  const label = /^\d+$/.test(resolution) ? `${resolution}p` : resolution.toUpperCase();
  const audioLabel =
    AUDIO_LABELS[String(media.audioCodec || "").toLowerCase()] ||
    String(media.audioCodec || "").toUpperCase();
  const channels = media.audioChannels;
  return {
    Id: String(part.id),
    Name: version || label || container || "Plex",
    Path: part.file,
    Size: part.size,
    Container: container === "MATROSKA" ? "MKV" : container,
    Bitrate: Number(media.bitrate || 0) * 1000,
    MediaStreams: [
      {
        Type: "Video",
        Codec: media.videoCodec,
        Height: resolutionLines(resolution),
        DisplayTitle: video?.displayTitle || String(media.videoCodec || "").toUpperCase(),
        VideoRange: trackDescription(video)
      },
      {
        Type: "Audio",
        Codec: audioLabel,
        Channels: channels,
        Language: audio?.languageCode,
        DisplayTitle: [audioLabel, channels && (CHANNEL_LABELS[channels] || `${channels}ch`)]
          .filter(Boolean)
          .join(" "),
        Profile: trackDescription(audio)
      }
    ]
  };
}

// Plex titles in the shape Jellyfin and Emby send, so matching, watch state, details and stream
// results are shared by every server.
export function plexItem(connection, item) {
  const type = ITEM_TYPES[item?.type];
  if (!type || !item.ratingKey) return null;
  const position = Math.max(0, Number(item.viewOffset) || 0);
  const rating = item.audienceRating ?? item.rating;
  return {
    Id: String(item.ratingKey),
    Type: type,
    Name: item.title || "",
    Overview: item.summary,
    ProductionYear: item.year,
    PremiereDate: item.originallyAvailableAt,
    CommunityRating: rating == null ? undefined : Math.round(rating * 10) / 10,
    Genres: (item.Genre || []).map((genre) => genre.tag).filter(Boolean),
    ProviderIds: plexProviderIds(item),
    ParentIndexNumber: item.parentIndex,
    IndexNumber: item.index,
    RunTimeTicks: Number(item.duration || item.Media?.[0]?.duration || 0) * 10000,
    UserData: {
      PlaybackPositionTicks: position * 10000,
      Played: Number(item.viewCount) > 0 && !position,
      LastPlayedDate: item.lastViewedAt ? new Date(item.lastViewedAt * 1000).toISOString() : null
    },
    Images: {
      Primary:
        type === "Episode"
          ? picture(connection, item.thumb, 640, 360)
          : poster(connection, item.thumb),
      Backdrop: backdrop(connection, item.art),
      Logo: picture(
        connection,
        item.Image?.find((image) => image.type === "clearLogo")?.url,
        800,
        310
      )
    },
    MediaSources: (item.Media || []).map((media) => mediaSource(item, media)).filter(Boolean)
  };
}

// A Continue watching card: an episode stands for its show.
function resumeItem(connection, item) {
  if (item.type !== "episode") return plexItem(connection, item);
  if (!item.grandparentRatingKey) return null;
  return {
    Id: String(item.grandparentRatingKey),
    Type: "Series",
    Name: item.grandparentTitle || item.title,
    Overview: item.summary,
    Images: {
      Primary: poster(connection, item.grandparentThumb || item.thumb),
      Backdrop: backdrop(connection, item.grandparentArt || item.art)
    }
  };
}

export async function plexLibraries(connection) {
  const { Directory = [] } = await get(connection, SECTIONS_PATH);
  return Directory.filter((entry) => entry.key && ["movie", "show"].includes(entry.type)).map(
    (entry) => ({
      id: String(entry.key),
      name: entry.title || String(entry.key),
      kind: entry.type === "movie" ? "movie" : "series",
      selected: true
    })
  );
}

export async function plexLibraryItems(
  connection,
  library,
  { start = 0, limit, sort, title, year },
  signal
) {
  const reply = await get(
    connection,
    `${SECTIONS_PATH}/${encodeURIComponent(library.id)}/all`,
    {
      type: TYPE_NUMBERS[library.kind],
      includeGuids: 1,
      "X-Plex-Container-Start": start,
      "X-Plex-Container-Size": limit,
      sort,
      title,
      year
    },
    { signal }
  );
  return {
    Items: (reply.Metadata || []).map((item) => plexItem(connection, item)).filter(Boolean),
    TotalRecordCount: reply.totalSize
  };
}

/** Titles with one of these names, by year first: Plex's name filter also returns longer names. */
export async function plexTitleLookup(connection, library, names, year, matches, signal) {
  for (const title of names) {
    for (const wanted of year ? [year, null] : [null]) {
      const { Items } = await plexLibraryItems(
        connection,
        library,
        { limit: 50, title, year: wanted },
        signal
      );
      const found = Items.filter(matches);
      if (found.length) return found;
    }
  }
  return [];
}

// Items started and not finished. On Deck also lists the next unwatched episode, which the app
// works out itself.
export async function plexResumeItems(connection, signal) {
  const query = { includeGuids: 1, "X-Plex-Container-Start": 0, "X-Plex-Container-Size": 200 };
  let reply;
  try {
    reply = await get(connection, "/hubs/continueWatching/items", query, { signal });
  } catch (error) {
    if (error.status !== 404) throw error;
    reply = await get(connection, "/library/onDeck", query, { signal });
  }
  const sections = connection.libraries.filter((lib) => lib.selected).map((lib) => lib.id);
  const items = reply.Metadata || (reply.Hub || []).flatMap((hub) => hub.Metadata || []);
  return {
    Items: items
      .filter(
        (item) =>
          item.viewOffset > 0 &&
          (item.librarySectionID == null || sections.includes(String(item.librarySectionID)))
      )
      .map((item) => resumeItem(connection, item))
      .filter(Boolean)
      .slice(0, 100)
  };
}

async function metadata(connection, itemId, signal) {
  const reply = await get(
    connection,
    `${METADATA_PATH}/${encodeURIComponent(itemId)}`,
    { includeGuids: 1, includeExtras: 0 },
    { signal }
  );
  if (!reply.Metadata?.[0]) throw new Error("servers_failure_not_found");
  return reply.Metadata[0];
}

export async function plexItemById(connection, itemId, signal) {
  return plexItem(connection, await metadata(connection, itemId, signal));
}

// Every episode of a show comes in one call, kept briefly because marking a season asks for it
// once per episode.
export async function plexEpisodes(connection, showId, { fresh = false, signal } = {}) {
  const cacheKey = JSON.stringify([connection.address, connection.token, showId]);
  const cached = episodeCache.get(cacheKey);
  if (!fresh && cached && Date.now() - cached.at < EPISODES_TTL_MS) return cached.items;
  const reply = await get(
    connection,
    `${METADATA_PATH}/${encodeURIComponent(showId)}/allLeaves`,
    { excludeElements: EPISODE_LIST_EXCLUDED, excludeFields: "tagline" },
    { signal }
  );
  const items = (reply.Metadata || []).map((item) => plexItem(connection, item)).filter(Boolean);
  if (episodeCache.size >= MAX_CACHED_SHOWS) episodeCache.clear();
  episodeCache.set(cacheKey, { at: Date.now(), items });
  return items;
}

export async function setPlexPlayed(connection, itemId, played) {
  await send(
    serverUrl(connection, played ? "/:/scrobble" : "/:/unscrobble", {
      key: itemId,
      identifier: "com.plexapp.plugins.library"
    }),
    { readBody: false }
  );
  episodeCache.clear();
}

// Plex lists the file's codecs but leaves the choice to the app. A file the TV cannot decode is
// converted straight away: some TVs would play it without sound instead of failing.
function canDirectPlay(media, profiles) {
  const holds = (list, value) => !value || list.split(",").includes(String(value).toLowerCase());
  const container = { mpegts: "ts", matroska: "mkv" }[media.container] || media.container;
  return profiles.some(
    (profile) =>
      holds(profile.Container, container) &&
      holds(profile.VideoCodec, media.videoCodec) &&
      holds(profile.AudioCodec, media.audioCodec)
  );
}

// Plex refuses the file itself, not the browsing, when it blocks playback away from home.
function remotePlaybackError(error) {
  return error.status === 403 ? new Error("servers_failure_remote_playback") : error;
}

/** directPlayProfiles is null when the original file already failed and must be converted. */
export async function plexPlayback(connection, target, directPlayProfiles) {
  const item = await metadata(connection, target.itemId);
  const versions = item.Media || [];
  const mediaIndex = Math.max(
    0,
    versions.findIndex((media) =>
      media.Part?.some((part) => String(part.id) === String(target.mediaSourceId))
    )
  );
  const media = versions[mediaIndex];
  const part = media?.Part?.[0];
  if (!part) throw new Error("servers_failure_not_found");
  const itemKey = item.key || `${METADATA_PATH}/${item.ratingKey}`;
  const playSessionId = newMediaServerId();
  let url;
  let playMethod = "DirectPlay";
  if (directPlayProfiles && canDirectPlay(media, directPlayProfiles)) {
    url = serverUrl(connection, part.key || `/library/parts/${part.id}/file`, {
      [SESSION_PARAM]: playSessionId
    });
    try {
      await send(url, { headers: { Range: "bytes=0-0" }, readBody: false });
    } catch (error) {
      // Any other failure is left to the player, which then asks for a conversion.
      if (error.status === 403) throw remotePlaybackError(error);
    }
  } else {
    const query = {
      path: itemKey,
      mediaIndex,
      partIndex: 0,
      protocol: "hls",
      fastSeek: 1,
      directPlay: 0,
      directStream: 1,
      directStreamAudio: 1,
      subtitleSize: 100,
      audioBoost: 100,
      subtitles: "none",
      session: playSessionId,
      [SESSION_PARAM]: playSessionId,
      copyts: 1,
      hasMDE: 1,
      "X-Plex-Client-Profile-Extra": TRANSCODE_PROFILE
    };
    const decision = await get(connection, `${TRANSCODE_PATH}/decision`, query).catch((error) => {
      throw remotePlaybackError(error);
    });
    if (Number(decision.generalDecisionCode) >= DECISION_FAILED_FROM)
      throw new Error("servers_failure_unsupported");
    const video = (decision.Metadata?.[0]?.Media?.[0]?.Part?.[0]?.Stream || []).filter(
      (stream) => stream.streamType === 1
    );
    playMethod =
      video.length && video.every((stream) => stream.decision === "copy")
        ? "DirectStream"
        : "Transcode";
    url = serverUrl(connection, `${TRANSCODE_PATH}/start.m3u8`, query);
  }
  return {
    url,
    item: plexItem(connection, item),
    path: part.file,
    subtitles: (part.Stream || [])
      .filter(
        (stream) =>
          stream.streamType === 3 &&
          String(stream.key || "").startsWith("/") &&
          TEXT_SUBTITLES.includes(String(stream.codec).toLowerCase())
      )
      .map((stream) => ({
        id: `server-sub-${stream.id}`,
        url: plexUrl(connection.address, stream.key, {
          format: stream.codec,
          "X-Plex-Token": connection.token
        }),
        lang: stream.languageCode || "und",
        name: stream.extendedDisplayTitle || stream.displayTitle || stream.title || stream.language,
        headers: {}
      })),
    playback: {
      mediaSourceId: String(part.id),
      playSessionId,
      playMethod,
      itemKey,
      durationMs: item.duration || media.duration || null
    }
  };
}

export async function reportPlexPlayback(connection, playback, event, positionMs, paused) {
  const stopping = event === "stop";
  const session = { [SESSION_PARAM]: playback.playSessionId };
  // A play that never got going has no position worth keeping: a stop at 0 would clear the
  // resume point on the server.
  const sendsTimeline = !stopping || playback.reported;
  if (!stopping) playback.reported = true;
  try {
    if (sendsTimeline)
      await send(
        serverUrl(connection, "/:/timeline", {
          ...session,
          ratingKey: playback.itemId,
          key: playback.itemKey,
          state: stopping ? "stopped" : paused ? "paused" : "playing",
          time: Math.max(0, Math.round(positionMs || 0)),
          duration: playback.durationMs,
          hasMDE: 1
        }),
        { readBody: false }
      );
  } finally {
    if (stopping) {
      episodeCache.clear();
      if (playback.playMethod !== "DirectPlay")
        await send(
          serverUrl(connection, `${TRANSCODE_PATH}/stop`, {
            ...session,
            session: playback.playSessionId
          }),
          { readBody: false }
        ).catch(() => {});
    }
  }
}
