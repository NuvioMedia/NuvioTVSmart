import {
  mirrorWatchTargets,
  findServerEpisode,
  serverEpisodes,
  watchedExternalIds,
  externalIdsMatch,
  libraryEntries,
  externalIdsWithConversions
} from "./serverWatchedMatcher.js";
import {
  serverUserState,
  projectServerUserState,
  reassignServerItemIdentity
} from "./mediaServerUserState.js";
import { MediaServerStore } from "./mediaServerStore.js";
import { serverSyncKey } from "./mediaServerSyncModel.js";
import {
  isPlexConnection,
  plexEpisodes,
  plexItemById,
  plexLibraries,
  plexLibraryItems,
  plexPlayback,
  plexResumeItems,
  plexTitleLookup,
  reportPlexPlayback,
  setPlexPlayed
} from "./plexClient.js";
import {
  MEDIA_SERVER_NAMES,
  newMediaServerId,
  mediaServerRequest,
  mediaServerUrl,
  mediaServerHeaders,
  mediaServerDeviceId,
  mediaServerAssetUrl,
  normalizeMediaServerAddress,
  isSupportedServerVersion,
  serverEndpoint
} from "./mediaBrowserClient.js";
import { ProfileManager } from "../../core/profile/profileManager.js";
import { Platform } from "../../platform/index.js";
import { TizenCapabilities } from "../../platform/tizen/tizenCapabilities.js";
import { TmdbMetadataService } from "../../core/tmdb/tmdbMetadataService.js";
import { I18n } from "../../i18n/index.js";
import {
  AUDIO_CHANNEL_LABELS,
  AUDIO_TAG_LABELS,
  QUALITY_LABELS,
  VISUAL_TAG_LABELS
} from "../../core/debrid/debridStreamPresentationHelpers-01-resolution-labels.js";
const PAGE_SIZE = 100;
const LIST_FIELDS =
  "ProviderIds,Overview,MediaSources,MediaStreams,Genres,DateCreated,UserData,Path";
const refs = new Map();
const genreScopes = new Map();
const titleNames = new Map();
const titleIds = new Map();
globalThis.document?.addEventListener?.("nuvio:media-servers-changed", () => {
  refs.clear();
  genreScopes.clear();
  titleNames.clear();
  titleIds.clear();
});
const key = (id) => encodeURIComponent(String(id));
// Emby spells provider keys inconsistently ("Imdb" for movies, "IMDB" for series).
const providerId = (ids, name) => {
  const wanted = name.toLowerCase();
  const match = Object.keys(ids || {}).find((entry) => entry.toLowerCase() === wanted);
  return match ? ids[match] : undefined;
};
// Android sends every id the title carries in one Emby request, so a server
// that stored only one provider id still finds the item.
const providerLookup = (ids = {}) =>
  ["imdb", "tmdb", "tvdb"]
    .filter((name) => ids[name])
    .map((name) => `${name}.${ids[name]}`)
    .join(",");
const profile = () => String(ProfileManager.getActiveProfileId() || "1");
export const isMediaServerBase = (base) => String(base || "").startsWith("nuvio-server://");
export const parseServerItem = (id) => {
  const match = String(id || "").match(/^server:([^:]+):([^:]+)$/);
  try {
    return match
      ? { connectionId: decodeURIComponent(match[1]), itemId: decodeURIComponent(match[2]) }
      : null;
  } catch (_) {
    return null;
  }
};
export function nativeServerWatchTarget(item) {
  const parent = parseServerItem(item?.contentId || item?.id);
  if (!parent) return null;
  if (item.episode != null) {
    if (
      item.season == null ||
      item.season === "" ||
      !Number.isInteger(Number(item.season)) ||
      Number(item.season) < 0 ||
      !Number.isInteger(Number(item.episode)) ||
      Number(item.episode) < 1
    )
      return null;
    const episode = parseServerItem(item.videoId);
    return episode &&
      episode.connectionId === parent.connectionId &&
      episode.itemId !== parent.itemId
      ? episode
      : null;
  }
  return ["movie", "film"].includes(String(item.contentType || item.type || "").toLowerCase())
    ? parent
    : null;
}

export const canResolveMediaServerStream = (stream) =>
  Boolean((stream?.clientResolve || stream?.raw?.clientResolve)?.mediaServer);
function serverId(connection, itemId) {
  return `server:${key(connection.id)}:${key(itemId)}`;
}
function libraryKind(item) {
  const kind = String(item.CollectionType || "").toLowerCase();
  if (kind === "movies") return "movie";
  if (kind === "tvshows") return "series";
  if (kind === "boxsets") return "collection";
  if (!kind || ["mixed", "mixedcontent"].includes(kind)) return "mixed";
  return null;
}
function mediaType(item) {
  return String(item.Type).toLowerCase() === "movie"
    ? "movie"
    : String(item.Type).toLowerCase() === "boxset"
      ? "collection"
      : "series";
}
function image(connection, item, type = "Primary", parentId = null) {
  if (item.Images) return parentId ? null : item.Images[type] || null;
  const tag = type === "Backdrop" ? item.BackdropImageTags?.[0] : item.ImageTags?.[type];
  const id = parentId || item.Id;
  if (!tag && !parentId) return null;
  return mediaServerUrl(connection, `/Items/${key(id)}/Images/${type}`, {
    tag,
    maxHeight: type === "Primary" ? 600 : undefined,
    maxWidth: type === "Backdrop" ? 1920 : undefined,
    quality: 90,
    api_key: connection.token
  });
}
// Like the Android app, an episode in the resume row stands for its series: the
// card carries the series id and images, with the episode overview Android keeps.
function resumeCardItem(item) {
  if (String(item?.Type).toLowerCase() !== "episode") return item;
  if (!item.SeriesId) return null;
  return {
    Id: item.SeriesId,
    SeriesId: item.SeriesId,
    Name: item.SeriesName || item.Name,
    Type: "Series",
    Overview: item.Overview,
    ImageTags: {
      ...(item.SeriesPrimaryImageTag ? { Primary: item.SeriesPrimaryImageTag } : {}),
      ...(item.ParentLogoImageTag ? { Logo: item.ParentLogoImageTag } : {})
    },
    BackdropImageTags: item.ParentBackdropImageTags,
    ParentBackdropItemId: item.ParentBackdropItemId
  };
}
export function mapServerItem(connection, item) {
  if (!item?.Id || item.IsMissing) return null;
  const type = mediaType(item);
  const nativeId = serverId(connection, item.Id);
  const imdbId = providerId(item.ProviderIds, "Imdb");
  const tmdbId = providerId(item.ProviderIds, "Tmdb");
  const id =
    connection.useCatalogMetadata && type !== "collection"
      ? imdbId || (tmdbId ? `tmdb:${tmdbId}` : nativeId)
      : nativeId;
  refs.set(`${profile()}:${connection.id}:${id}`, { connectionId: connection.id, itemId: item.Id });
  if (refs.size > 3000) refs.delete(refs.keys().next().value);
  return {
    id,
    type,
    apiType: type,
    name: item.Name || "",
    description: item.Overview || "",
    poster: image(connection, item) || image(connection, item, "Primary", item.SeriesId),
    background:
      image(connection, item, "Backdrop") ||
      (item.ParentBackdropItemId
        ? image(connection, item, "Backdrop", item.ParentBackdropItemId)
        : null),
    logo: image(connection, item, "Logo"),
    genres: item.Genres || [],
    releaseInfo: String(item.ProductionYear || ""),
    released: item.PremiereDate,
    imdbId: imdbId || null,
    tmdbId: tmdbId || null,
    imdbRating: item.CommunityRating,
    serverItem: { connectionId: connection.id, itemId: item.Id },
    userData: item.UserData || {},
    runtimeMinutes: item.RunTimeTicks ? item.RunTimeTicks / 600000000 : null
  };
}
function itemById(connection, itemId, signal) {
  return isPlexConnection(connection)
    ? plexItemById(connection, itemId, signal)
    : get(connection, "item", itemId, { fields: LIST_FIELDS }, signal);
}
async function get(connection, kind, itemId, query = {}, signal) {
  const endpoint = serverEndpoint(connection, kind, itemId);
  return mediaServerRequest(connection, endpoint.path, {
    query: { ...endpoint.query, ...query },
    signal
  });
}
// Android ServerResultValues/ReleaseNameValues: a media server's own words for
// its video and audio streams become the tags the stream templates show.
function standardLines(width, height) {
  const lines = Math.max(Number(height) || 0, Math.round(((Number(width) || 0) * 9) / 16));
  if (lines <= 0) {
    return null;
  }
  return [4320, 2160, 1440, 1080, 720, 576, 480].find((value) => lines >= value * 0.9) || lines;
}

function serverVideoCodec(codec) {
  const value = String(codec || "")
    .trim()
    .toLowerCase();
  if (value === "h264" || value === "avc") return "AVC";
  if (value === "hevc" || value === "h265") return "HEVC";
  if (value === "av1") return "AV1";
  return value ? value.toUpperCase() : null;
}

function serverVisualTags(video = {}) {
  const text =
    `${video.DisplayTitle || ""} ${video.VideoRange || ""} ${video.VideoRangeType || ""}`.toUpperCase();
  const tags = [];
  if (/DOVI|DOLBY\s*VISION|\bDV\b/.test(text)) tags.push("DV");
  if (/HDR10\+|HDR10PLUS/.test(text)) tags.push("HDR10_PLUS");
  else if (/HDR10/.test(text)) tags.push("HDR10");
  else if (/HLG/.test(text)) tags.push("HLG");
  else if (/\bHDR\b/.test(text)) tags.push("HDR");
  if (/10\s*BIT|10BIT/.test(text)) tags.push("TEN_BIT");
  return tags;
}

function serverAudioTags(audio = {}) {
  const text =
    `${audio.DisplayTitle || ""} ${audio.Codec || ""} ${audio.Profile || ""}`.toUpperCase();
  const tags = [];
  if (/ATMOS/.test(text)) tags.push("ATMOS");
  if (/TRUEHD/.test(text)) tags.push("TRUEHD");
  if (/DTS[-\s]?HD[-\s]?MA/.test(text)) tags.push("DTS_HD_MA");
  else if (/DTS[-\s]?HD/.test(text)) tags.push("DTS_HD");
  else if (/DTS[-\s]?X/.test(text)) tags.push("DTS_X");
  else if (/\bDTS\b/.test(text)) tags.push("DTS");
  if (/EAC3|E-AC-3|DD\+|DOLBY\s*DIGITAL\s*PLUS/.test(text)) tags.push("DD_PLUS");
  else if (/AC3|AC-3|DOLBY\s*DIGITAL/.test(text)) tags.push("DD");
  if (/FLAC/.test(text)) tags.push("FLAC");
  if (/OPUS/.test(text)) tags.push("OPUS");
  if (/AAC/.test(text)) tags.push("AAC");
  return tags;
}

function serverAudioChannels(audio = {}) {
  const layout = String(audio.ChannelLayout || "").toUpperCase();
  if (layout.includes("7.1")) return ["CH_7_1"];
  if (layout.includes("6.1")) return ["CH_6_1"];
  if (layout.includes("5.1")) return ["CH_5_1"];
  if (layout.includes("2.0") || layout.includes("STEREO")) return ["CH_2_0"];
  const channels = Number(audio.Channels || 0);
  if (channels >= 8) return ["CH_7_1"];
  if (channels >= 6) return ["CH_5_1"];
  if (channels === 2) return ["CH_2_0"];
  return [];
}

const SERVER_LANGUAGE_CODES = {
  eng: "en",
  ita: "it",
  spa: "es",
  fra: "fr",
  fre: "fr",
  deu: "de",
  ger: "de",
  por: "pt",
  pol: "pl",
  ces: "cs",
  cze: "cs",
  jpn: "ja",
  kor: "ko",
  zho: "zh",
  chi: "zh",
  heb: "he"
};

function serverLanguages(audio = {}) {
  const raw = String(audio.Language || "")
    .trim()
    .toLowerCase();
  if (!raw) return [];
  const language = SERVER_LANGUAGE_CODES[raw] || raw.split("-")[0];
  return language && language !== "und" ? [language] : [];
}

function serverQuality(filename, title) {
  const text = `${filename || ""} ${title || ""}`;
  if (/REMUX/i.test(text)) return "BLURAY_REMUX";
  if (/BLU[-\s]?RAY|BDRIP/i.test(text)) return "BLURAY";
  if (/WEB[-\s]?DL/i.test(text)) return "WEB_DL";
  if (/WEBRIP|WEB[-\s]?RIP/i.test(text)) return "WEBRIP";
  if (/HDTV/i.test(text)) return "HDTV";
  return null;
}

function serverStreamFormat(connection, item, source) {
  const video = source.MediaStreams?.find((stream) => stream.Type === "Video") || {};
  const audio = source.MediaStreams?.find((stream) => stream.Type === "Audio") || {};
  const filename = source.Path?.split(/[\\/]/).pop() || null;
  const resolution = standardLines(video.Width, video.Height);
  const bitrate = Number(source.Bitrate || video.BitRate || 0);
  return {
    service: MEDIA_SERVER_NAMES[connection.providerId],
    server: connection.name,
    source: connection.name,
    filename,
    bitrateKbps: bitrate > 0 ? Math.round(bitrate / 1000) : null,
    parsed: {
      parsedTitle: (!isPlexConnection(connection) && source.Name) || item.Name || null,
      year: item.ProductionYear || null,
      resolution: resolution ? `${resolution}p` : null,
      codec: serverVideoCodec(video.Codec),
      quality: QUALITY_LABELS[serverQuality(filename, source.Name || item.Name)] || null,
      hdr: serverVisualTags(video).map((tag) => VISUAL_TAG_LABELS[tag] || tag),
      audio: serverAudioTags(audio).map((tag) => AUDIO_TAG_LABELS[tag] || tag),
      channels: serverAudioChannels(audio).map((tag) => AUDIO_CHANNEL_LABELS[tag] || tag),
      languages: serverLanguages(audio)
    }
  };
}

function playableSources(item) {
  return item?.IsMissing
    ? []
    : (item?.MediaSources || []).filter(
        (source) => String(source.Type || "").toLowerCase() !== "placeholder"
      );
}
export function buildServerDeviceProfile({ allowDirectPlay = true } = {}) {
  const vega = Platform.getName() === "vega";
  const nativeTv = allowDirectPlay && Platform.isTv();
  // Samsung TVs from Tizen 6 (2021) onward decode AV1 in the native pipeline.
  // Older Tizen and webOS keep the previous negotiation.
  // Some Vega sticks have no HEVC decoder: the shell reports it (vega/src/App.tsx).
  let nativeVideoCodecs = "h264,hevc";
  if (nativeTv && Platform.isTizen() && TizenCapabilities.get().tizenMajorVersion >= 6) {
    nativeVideoCodecs = "h264,hevc,av1";
  } else if (vega && globalThis.__NUVIO_VEGA_HEVC__ !== true) {
    nativeVideoCodecs = "h264";
  }
  return {
    Name: "Nuvio Smart TV",
    MaxStreamingBitrate: 120000000,
    DirectPlayProfiles: [
      // TV native pipelines support these formats even when HTML canPlayType underreports them.
      ...(nativeTv
        ? [
            {
              Type: "Video",
              // The Vega file reader handles Matroska and MP4 only.
              Container: vega ? "mkv,mp4,m4v" : "mkv,mp4,m4v,ts",
              VideoCodec: nativeVideoCodecs,
              AudioCodec: "aac,mp3,ac3,eac3"
            }
          ]
        : []),
      { Type: "Video", Container: "mp4,m4v,mov", VideoCodec: "h264", AudioCodec: "aac,mp3" }
    ],
    TranscodingProfiles: [
      {
        Type: "Video",
        Container: "ts",
        VideoCodec: "h264",
        AudioCodec: "aac",
        Protocol: "hls",
        Context: "Streaming",
        MaxAudioChannels: "2",
        MinSegments: 1,
        BreakOnNonKeyFrames: false
      }
    ],
    SubtitleProfiles: [
      { Format: "vtt", Method: "External" },
      { Format: "srt", Method: "External" },
      { Format: "ass", Method: "External" }
    ]
  };
}
function resolvedStream(stream, { url, subtitles, item, path, playback }) {
  return {
    status: "success",
    stream: {
      ...stream,
      url,
      subtitles,
      serverUserState: item ? serverUserState(item) : stream.serverUserState,
      serverPlayback: playback,
      raw: { ...stream.raw, subtitles, serverPlayback: playback },
      mimeType: playback.playMethod === "DirectPlay" ? null : "application/x-mpegURL",
      behaviorHints: {
        ...stream.behaviorHints,
        filename: path?.split(/[\\/]/).pop() || stream.behaviorHints?.filename
      }
    }
  };
}
export const MediaServerRepository = {
  connections(id) {
    return MediaServerStore.get(id).connections;
  },
  connection(id, pid) {
    return this.connections(pid).find((entry) => entry.id === id);
  },
  async connect({ providerId, address, username, password, connectionId = null }) {
    if (!["jellyfin", "emby"].includes(providerId)) throw new Error("servers_error_failed");
    const pid = profile();
    const normalized = normalizeMediaServerAddress(address, providerId);
    if (!normalized) throw new Error("servers_error_address");
    const draft = { address: normalized, providerId };
    const info = await mediaServerRequest(draft, "/System/Info/Public", { publicInfo: true });
    if (
      !isSupportedServerVersion(providerId, info?.Version) ||
      (providerId === "emby" && /jellyfin/i.test(info?.ProductName || ""))
    )
      throw new Error("servers_error_unsupported");
    const auth = await mediaServerRequest(draft, "/Users/AuthenticateByName", {
      method: "POST",
      body: { Username: username, Pw: password }
    });
    if (!auth?.AccessToken || !auth.User?.Id) throw new Error("servers_error_auth");
    const id = connectionId || newMediaServerId();
    const connection = {
      ...draft,
      id,
      name: info.ServerName || new URL(normalized).hostname,
      remoteServerId: auth.ServerId || info.Id,
      remoteUserId: auth.User.Id,
      userName: auth.User.Name || username,
      token: auth.AccessToken,
      enabled: true,
      useCatalogMetadata: false,
      importWatchState: false,
      libraries: [],
      aioStreams: Boolean(info.AIOStreams || info.aioStreams)
    };
    return this.saveSignIn(connection, pid);
  },
  // The server and the user were chosen and checked by the plex.tv sign-in.
  async connectPlex(server, user, isCurrent) {
    const pid = profile();
    const connection = {
      id: newMediaServerId(),
      providerId: "plex",
      address: normalizeMediaServerAddress(server.address, "plex"),
      name: server.name,
      remoteServerId: server.machineId,
      remoteUserId: user.id,
      userName: user.name,
      token: server.token,
      enabled: true,
      useCatalogMetadata: false,
      importWatchState: false,
      libraries: []
    };
    const existing = this.connections(pid).find(
      (entry) => serverSyncKey(entry) === serverSyncKey(connection)
    );
    if (existing) connection.id = existing.id;
    return this.saveSignIn(connection, pid, isCurrent);
  },
  async saveSignIn(connection, pid, isCurrent = () => true) {
    const { id } = connection;
    connection.libraries = await this.libraries(connection);
    if (profile() !== pid || !isCurrent()) throw new Error("servers_error_failed");
    const old = this.connection(id, pid);
    MediaServerStore.set(
      [
        ...this.connections(pid).filter((entry) => entry.id !== id),
        {
          ...connection,
          ...(old
            ? {
                enabled: old.enabled,
                useCatalogMetadata: old.useCatalogMetadata,
                importWatchState: old.importWatchState,
                libraries: connection.libraries.map((lib) => ({
                  ...lib,
                  selected: old.libraries.find((entry) => entry.id === lib.id)?.selected !== false
                }))
              }
            : {})
        }
      ],
      pid
    );
    this.changed();
    return connection;
  },
  async libraries(connection) {
    if (isPlexConnection(connection)) return plexLibraries(connection);
    const data = await get(connection, "views");
    return (data?.Items || [])
      .map((item) => ({
        id: item.Id,
        name: item.Name || "",
        kind: libraryKind(item),
        selected: true
      }))
      .filter((lib) => lib.kind);
  },
  async refreshLibraries(id) {
    const pid = profile();
    const connection = this.connection(id, pid);
    const libraries = await this.libraries(connection);
    const current = this.connection(id, pid);
    if (
      profile() !== pid ||
      !current ||
      current.token !== connection.token ||
      current.address !== connection.address ||
      current.remoteUserId !== connection.remoteUserId
    )
      return;
    MediaServerStore.update(
      id,
      {
        libraries: libraries.map((lib) => ({
          ...lib,
          selected: current.libraries.find((entry) => entry.id === lib.id)?.selected !== false
        }))
      },
      pid
    );
    this.changed();
  },
  update(id, partial) {
    MediaServerStore.update(id, partial);
    this.changed();
  },
  async remove(id) {
    const pid = profile();
    const connection = this.connection(id, pid);
    if (!connection) return;
    MediaServerStore.set(
      this.connections(pid).filter((entry) => entry.id !== id),
      pid
    );
    this.changed();
    if (isPlexConnection(connection)) return;
    try {
      await mediaServerRequest(connection, "/Sessions/Logout", { method: "POST" });
    } catch (_) {
      /* Removal remains effective while the server is unavailable. */
    }
  },
  changed() {
    refs.clear();
    genreScopes.clear();
    titleNames.clear();
    titleIds.clear();
    globalThis.document?.dispatchEvent?.(new CustomEvent("nuvio:media-servers-changed"));
  },
  addons() {
    return this.connections()
      .filter((entry) => entry.enabled && entry.libraries.some((lib) => lib.selected))
      .map((connection) => {
        const kinds = [
          ...new Set(
            connection.libraries
              .filter((lib) => lib.selected)
              .flatMap((lib) =>
                lib.kind === "mixed"
                  ? ["movie", "series"]
                  : lib.kind === "collection"
                    ? []
                    : [lib.kind]
              )
          )
        ];
        const revision = MediaServerStore.get().revision;
        return {
          id: `media-server-${connection.id}`,
          name: connection.name,
          displayName: connection.name,
          version: String(revision),
          baseUrl: `nuvio-server://${connection.id}?revision=${revision}`,
          types: kinds,
          resources: [
            { name: "catalog", types: [] },
            { name: "stream", types: kinds },
            { name: "meta", types: ["movie", "series", "collection"], idPrefixes: ["server:"] }
          ],
          catalogs: [
            {
              id: "resume",
              type: "movie",
              apiType: "movie",
              name: `${connection.name} · ${I18n.t("servers_resume_row")}`,
              extra: []
            },
            ...connection.libraries
              .filter((lib) => lib.selected)
              .map((lib) => ({
                id: `library-${lib.id}`,
                type: lib.kind,
                apiType: lib.kind,
                name: lib.name,
                extra: [{ name: "skip", isRequired: false }]
              })),
            ...kinds.map((type) => ({
              id: `search-${type}`,
              type,
              apiType: type,
              name: connection.name,
              extra: [{ name: "search", isRequired: true }]
            }))
          ]
        };
      });
  },
  fromBase(base) {
    return this.connection(String(base).slice("nuvio-server://".length).split("?")[0]);
  },
  // Android ServerStreams.preferredSourceNames: servers whose catalog metadata is in use
  // list before the other sources, and a native server request keeps its own server first.
  preferredStreamSourceNames(type, videoId) {
    const ref = parseServerItem(videoId);
    if (ref) {
      const connection = this.connection(ref.connectionId);
      return connection ? [connection.name] : [];
    }
    if (!/^(tt\d+|tmdb:\d+)(?::\d+:\d+)?$/.test(String(videoId || ""))) return [];
    return [
      ...new Set(
        this.connections()
          .filter(
            (connection) =>
              connection.enabled &&
              connection.useCatalogMetadata &&
              connection.libraries.some(
                (library) =>
                  library.selected && (library.kind === type || library.kind === "mixed")
              )
          )
          .map((connection) => connection.name)
      )
    ];
  },
  async catalog({ addonBaseUrl, catalogId, type, skip = 0, extraArgs = {}, signal }) {
    const pid = profile();
    const connection = this.fromBase(addonBaseUrl);
    if (!connection?.enabled) return { status: "error", message: "servers_failure_not_found" };
    try {
      let data;
      let hasMore = false;
      if (catalogId === "resume") {
        if (skip) return { status: "success", data: { items: [], hasMore: false } };
        data = isPlexConnection(connection)
          ? await plexResumeItems(connection, signal)
          : await get(
              connection,
              "resume",
              null,
              {
                limit: 100,
                fields: LIST_FIELDS,
                mediaTypes: "Video",
                imageTypeLimit: 1,
                enableImageTypes: "Primary,Backdrop,Logo,Thumb"
              },
              signal
            );
      } else if (catalogId.startsWith("search-")) {
        const search = String(extraArgs.search || "").trim();
        if (!search || skip) return { status: "success", data: { items: [], hasMore: false } };
        const libraries = connection.libraries.filter(
          (lib) => lib.selected && (lib.kind === type || lib.kind === "mixed")
        );
        const scopes = connection.aioStreams ? [null] : libraries;
        const results = await Promise.all(
          scopes.map((lib) =>
            isPlexConnection(connection)
              ? plexLibraryItems(connection, lib, { title: search, limit: 100 }, signal)
              : get(
                  connection,
                  "items",
                  null,
                  {
                    parentId: lib?.id,
                    recursive: true,
                    includeItemTypes: type === "movie" ? "Movie" : "Series",
                    searchTerm: search,
                    limit: 100,
                    fields: LIST_FIELDS
                  },
                  signal
                )
          )
        );
        data = { Items: results.flatMap((result) => result?.Items || []) };
      } else if (catalogId.startsWith("collection-")) {
        data = await get(
          connection,
          "items",
          null,
          {
            parentId: catalogId.slice("collection-".length),
            recursive: false,
            fields: LIST_FIELDS,
            sortBy: "SortName",
            sortOrder: "Ascending",
            startIndex: skip,
            limit: PAGE_SIZE,
            enableTotalRecordCount: true
          },
          signal
        );
        hasMore = skip + (data?.Items?.length || 0) < Number(data?.TotalRecordCount || 0);
      } else {
        const library = connection.libraries.find(
          (lib) => lib.id === catalogId.replace(/^library-/, "") && lib.selected
        );
        if (!library) return { status: "error", message: "servers_failure_not_found" };
        const scopeKey = `${pid}:${connection.id}:${library.id}`;
        const query = {
          genreIds: genreScopes.get(scopeKey),
          parentId: library.id,
          recursive: library.kind !== "collection",
          includeItemTypes:
            library.kind === "mixed"
              ? "Movie,Series"
              : library.kind === "movie"
                ? "Movie"
                : library.kind === "series"
                  ? "Series"
                  : undefined,
          fields: LIST_FIELDS,
          sortBy: library.kind === "collection" ? "SortName" : "DateCreated,SortName",
          sortOrder: library.kind === "collection" ? "Ascending" : "Descending",
          startIndex: skip,
          limit: PAGE_SIZE,
          enableTotalRecordCount: true
        };
        data = isPlexConnection(connection)
          ? await plexLibraryItems(
              connection,
              library,
              { start: skip, limit: PAGE_SIZE, sort: "addedAt:desc" },
              signal
            )
          : await get(connection, "items", null, query, signal);
        if (
          !skip &&
          !data?.Items?.length &&
          library.kind !== "collection" &&
          !isPlexConnection(connection)
        ) {
          const genres = await mediaServerRequest(connection, "/Genres", {
            query: { parentId: library.id, userId: connection.remoteUserId, limit: 1 },
            signal
          });
          const genre = genres?.Items?.[0]?.Id;
          if (genre) {
            genreScopes.set(scopeKey, genre);
            data = await get(connection, "items", null, { ...query, genreIds: genre }, signal);
          }
        }
        hasMore = skip + (data?.Items?.length || 0) < Number(data?.TotalRecordCount || 0);
      }
      if (profile() !== pid) return { status: "error", message: "servers_error_failed" };
      const seen = new Set();
      const items = (data?.Items || [])
        .map((item) => (catalogId === "resume" ? resumeCardItem(item) : item))
        .map((item) => mapServerItem(connection, item))
        .filter((item) => item && !seen.has(item.id) && seen.add(item.id));
      return {
        status: "success",
        data: {
          items,
          hasMore,
          supportsSkip: hasMore,
          skipStep: PAGE_SIZE,
          nextSkip: skip + (data?.Items?.length || 0),
          addonBaseUrl,
          addonId: `media-server-${connection.id}`,
          addonName: connection.name,
          catalogId,
          catalogName: connection.name,
          type
        }
      };
    } catch (error) {
      return {
        status: "error",
        message: error?.message?.startsWith("servers_")
          ? error.message
          : "servers_failure_unreachable"
      };
    }
  },
  async meta(id, signal) {
    const pid = profile();
    const ref = parseServerItem(id);
    if (!ref) return null;
    const connection = this.connection(ref.connectionId);
    if (!connection?.enabled) return null;
    let item = await itemById(connection, ref.itemId, signal);
    if (profile() !== pid) return null;
    // Cards and progress saved from the resume row can still carry an episode id.
    const fromEpisode = String(item?.Type).toLowerCase() === "episode" && Boolean(item.SeriesId);
    const episodeItem = fromEpisode ? item : null;
    if (fromEpisode) {
      item = await get(connection, "item", item.SeriesId, { fields: LIST_FIELDS }, signal);
      if (profile() !== pid) return null;
    }
    const result = mapServerItem(connection, item);
    if (!result) return null;
    result.id = fromEpisode ? serverId(connection, item.Id) : id;
    if (fromEpisode) {
      reassignServerItemIdentity(connection.id, episodeItem.Id, result, pid);
    }
    result.videos = [];
    let stateItems = [item];
    if (result.type === "series") {
      stateItems = isPlexConnection(connection)
        ? await plexEpisodes(connection, item.Id, { fresh: true, signal })
        : await serverEpisodes(connection, item.Id, { fields: LIST_FIELDS }, signal);
      result.videos = stateItems
        .filter((episode) => !episode.IsMissing)
        .map((episode) => ({
          id: serverId(connection, episode.Id),
          title: episode.Name || "",
          season: episode.ParentIndexNumber,
          episode: episode.IndexNumber,
          thumbnail: image(connection, episode),
          released: episode.PremiereDate,
          overview: episode.Overview,
          runtimeMinutes: episode.RunTimeTicks / 600000000,
          rating: episode.CommunityRating,
          available: !episode.IsMissing
        }));
    }
    if (profile() !== pid) return null;
    if (connection.importWatchState) projectServerUserState(result, stateItems, pid);
    return result;
  },
  async streams(base, type, videoId, signal) {
    const pid = profile();
    const connection = this.fromBase(base);
    if (!connection?.enabled) return { status: "success", data: [] };
    try {
      const ref = parseServerItem(videoId) || refs.get(`${profile()}:${connection.id}:${videoId}`);
      if (ref && ref.connectionId !== connection.id) return { status: "success", data: [] };
      const targets = ref ? [ref] : [];
      if (!ref) {
        const match = String(videoId).match(/^(tt\d+|tmdb:\d+)(?::(\d+):(\d+))?$/);
        if (!match) return { status: "success", data: [] };
        const parsedIds = watchedExternalIds({ videoId: match[1] });
        const scopes = connection.libraries.filter(
          (library) => library.selected && (library.kind === type || library.kind === "mixed")
        );
        if (!scopes.length) return { status: "success", data: [] };
        const lookup = async (query, ids, year) => {
          if (isPlexConnection(connection)) {
            // Plex finds titles by name only; the ids of what comes back still decide. A
            // translated name is not in the library, so the original one is tried too.
            if (!("searchTerm" in query)) return [];
            const original = TmdbMetadataService.cachedOriginalTitle(ids.tmdb, type);
            const names = [...new Set([query.searchTerm, original].filter(Boolean))];
            const matches = (item) => externalIdsMatch(ids, watchedExternalIds(item));
            const found = await Promise.all(
              scopes.map(async (library) =>
                names.length
                  ? plexTitleLookup(connection, library, names, year, matches, signal)
                  : (await libraryEntries(connection, library, type, signal)).filter(matches)
              )
            );
            return found.flat();
          }
          const matches = await Promise.all(
            scopes.map((library) =>
              get(
                connection,
                "items",
                null,
                {
                  parentId: library.id,
                  recursive: true,
                  includeItemTypes: type === "movie" ? "Movie" : "Series",
                  fields: LIST_FIELDS,
                  limit: 100,
                  ...query
                },
                signal
              )
            )
          );
          const unique = new Map(
            matches.flatMap((result) => result?.Items || []).map((item) => [item.Id, item])
          );
          // A title narrows the search; only provider identity can authorize playback.
          return [...unique.values()].filter((item) =>
            externalIdsMatch(ids, watchedExternalIds(item))
          );
        };
        let exact = await lookup({ anyProviderIdEquals: providerLookup(parsedIds) }, parsedIds);
        if (!exact.length && !signal?.aborted && profile() === pid) {
          const titleKey = `${pid}:${type}:${match[1]}`;
          let { title, year } = titleNames.get(titleKey) || {};
          let ids = titleIds.get(titleKey);
          if (!title || !ids) {
            const { metaRepository } = await import("../repository/metaRepository.js");
            let timer;
            try {
              const cached = metaRepository.getCachedMeta(type, match[1]);
              const meta =
                cached ||
                (
                  await Promise.race([
                    metaRepository.getMetaFromAllAddons(type, match[1]).catch(() => null),
                    new Promise((resolve) => {
                      timer = setTimeout(() => resolve(null), 3000);
                    })
                  ])
                )?.data;
              title = String(meta?.name || "").trim();
              year = String(meta?.releaseInfo || meta?.year || "").match(/\d{4}/)?.[0];
              ids = await externalIdsWithConversions({
                ...(meta || {}),
                videoId: match[1],
                episode: type === "movie" ? null : 0
              });
              if (!Object.keys(ids).length) ids = parsedIds;
              if (title) {
                if (titleNames.size >= 200) {
                  const oldest = titleNames.keys().next().value;
                  titleNames.delete(oldest);
                  titleIds.delete(oldest);
                }
                titleNames.set(titleKey, { title, year });
                titleIds.set(titleKey, ids);
              }
            } finally {
              clearTimeout(timer);
            }
          }
          if (!signal?.aborted && profile() === pid) {
            const query = providerLookup(ids);
            if (query && query !== providerLookup(parsedIds))
              exact = await lookup({ anyProviderIdEquals: query }, ids);
            if (!exact.length && (title || isPlexConnection(connection)))
              exact = await lookup({ searchTerm: title }, ids, year);
          }
        }
        // Plex keeps the same title once per library (HD and 4K), and Android lists them all.
        if (exact.length !== 1 && !isPlexConnection(connection))
          return { status: "success", data: [] };
        for (const { Id } of exact) {
          let itemId = Id;
          if (type !== "movie" && match[2] && match[3]) {
            const episodes = await serverEpisodes(
              connection,
              itemId,
              { season: Number(match[2]), fields: LIST_FIELDS },
              signal
            );
            const exactEpisodes = episodes.filter(
              (episode) =>
                episode.ParentIndexNumber === Number(match[2]) &&
                episode.IndexNumber === Number(match[3]) &&
                (!episode.IndexNumberEnd || episode.IndexNumberEnd === episode.IndexNumber) &&
                !episode.IsMissing
            );
            if (exactEpisodes.length !== 1) continue;
            itemId = exactEpisodes[0].Id;
          } else if (type !== "movie") return { status: "success", data: [] };
          targets.push({ connectionId: connection.id, itemId });
        }
      }
      const items = await Promise.all(
        targets.map((target) => itemById(connection, target.itemId, signal))
      );
      if (profile() !== pid) return { status: "success", data: [] };
      const versions = items.flatMap((item, index) =>
        playableSources(item).map((source) => ({ item, source, target: targets[index] }))
      );
      const data = versions.map(({ item, source, target }) => {
        const video = source.MediaStreams?.find((stream) => stream.Type === "Video");
        const audio = source.MediaStreams?.find((stream) => stream.Type === "Audio");
        return {
          id: `${connection.id}:${item.Id}:${source.Id}`,
          name: connection.name,
          title: source.Name || video?.DisplayTitle || item.Name,
          description: [video?.DisplayTitle, audio?.DisplayTitle, source.Container?.toUpperCase()]
            .filter(Boolean)
            .join(" • "),
          addonName: connection.name,
          clientResolve: { mediaServer: { ...target, mediaSourceId: source.Id } },
          serverUserState: serverUserState(item),
          behaviorHints: { filename: source.Path?.split(/[\\/]/).pop(), videoSize: source.Size },
          serverFormat: serverStreamFormat(connection, item, source),
          serverItem: target
        };
      });
      return { status: "success", data };
    } catch (error) {
      return { status: "error", message: error?.message || "servers_failure_unreachable" };
    }
  },
  async resolve(stream, { allowDirectPlay = true } = {}) {
    const target = (stream.clientResolve || stream.raw?.clientResolve)?.mediaServer;
    if (!target) return { status: "unavailable" };
    const pid = profile();
    const connection = this.connection(target.connectionId, pid);
    if (!connection?.enabled) return { status: "unavailable" };
    if (isPlexConnection(connection)) {
      const plex = await plexPlayback(
        connection,
        target,
        allowDirectPlay ? buildServerDeviceProfile().DirectPlayProfiles : null
      );
      if (profile() !== pid) return { status: "unavailable" };
      return resolvedStream(stream, {
        ...plex,
        playback: { ...target, profileId: pid, ...plex.playback }
      });
    }
    const body = {
      UserId: connection.remoteUserId,
      MediaSourceId: target.mediaSourceId,
      MaxStreamingBitrate: 120000000,
      EnableDirectPlay: allowDirectPlay,
      EnableDirectStream: true,
      EnableTranscoding: true,
      AllowVideoStreamCopy: true,
      AllowAudioStreamCopy: true,
      AutoOpenLiveStream: false,
      IsPlayback: true,
      DeviceProfile: buildServerDeviceProfile({ allowDirectPlay })
    };
    const resumeItem = allowDirectPlay
      ? await get(connection, "item", target.itemId, { fields: "UserData" }).catch(() => null)
      : null;
    if (profile() !== pid) return { status: "unavailable" };
    const info = await mediaServerRequest(connection, `/Items/${key(target.itemId)}/PlaybackInfo`, {
      method: "POST",
      query: {
        userId: connection.remoteUserId,
        mediaSourceId: target.mediaSourceId,
        maxStreamingBitrate: body.MaxStreamingBitrate,
        enableDirectPlay: allowDirectPlay
      },
      body
    });
    if (profile() !== pid || info?.ErrorCode) return { status: "unavailable" };
    const source =
      info?.MediaSources?.find((entry) => entry.Id === target.mediaSourceId) ||
      info?.MediaSources?.find((entry) => String(entry.Type).toLowerCase() !== "placeholder");
    if (!source) return { status: "unavailable" };
    let url, playMethod;
    if (source.SupportsDirectPlay && allowDirectPlay) {
      url = mediaServerUrl(connection, `/Videos/${key(target.itemId)}/stream`, {
        static: true,
        mediaSourceId: source.Id,
        playSessionId: info.PlaySessionId,
        deviceId: mediaServerDeviceId(),
        tag: source.ETag,
        api_key: connection.token
      });
      playMethod = "DirectPlay";
    } else if (source.TranscodingUrl) {
      url = new URL(mediaServerAssetUrl(connection, source.TranscodingUrl));
      if (url.origin === new URL(connection.address).origin)
        url.searchParams.set("api_key", connection.token);
      url = url.toString();
      playMethod = source.SupportsDirectStream ? "DirectStream" : "Transcode";
    } else return { status: "unavailable" };
    const subtitles = (source.MediaStreams || [])
      .filter(
        (entry) =>
          String(entry.Type).toLowerCase() === "subtitle" &&
          entry.DeliveryUrl &&
          String(entry.DeliveryMethod).toLowerCase() === "external"
      )
      .map((entry) => {
        const url = new URL(mediaServerAssetUrl(connection, entry.DeliveryUrl));
        const sameOrigin = url.origin === new URL(connection.address).origin;
        if (sameOrigin) url.searchParams.set("api_key", connection.token);
        return {
          id: `server-sub-${entry.Index}`,
          url: url.toString(),
          lang: entry.Language || "und",
          name: entry.DisplayTitle,
          headers: sameOrigin ? mediaServerHeaders(connection) : {}
        };
      });
    const playback = {
      ...target,
      profileId: pid,
      mediaSourceId: source.Id,
      playSessionId: info.PlaySessionId,
      playMethod
    };
    return resolvedStream(stream, {
      url,
      subtitles,
      item: resumeItem,
      path: source.Path,
      playback
    });
  },
  async report(playback, event, positionMs, paused) {
    const connection = this.connection(playback.connectionId, playback.profileId);
    if (!connection) return;
    if (isPlexConnection(connection))
      return reportPlexPlayback(connection, playback, event, positionMs, paused);
    const path =
      event === "start"
        ? "/Sessions/Playing"
        : event === "stop"
          ? "/Sessions/Playing/Stopped"
          : "/Sessions/Playing/Progress";
    await mediaServerRequest(connection, path, {
      method: "POST",
      body: {
        ItemId: playback.itemId,
        MediaSourceId: playback.mediaSourceId,
        PlaySessionId: playback.playSessionId,
        PositionTicks: Math.max(0, Math.round(positionMs || 0)) * 10000,
        IsPaused: Boolean(paused),
        PlayMethod: playback.playMethod,
        CanSeek: true,
        ...(event === "pause"
          ? { EventName: "Pause" }
          : event === "resume"
            ? { EventName: "Unpause" }
            : event === "progress"
              ? { EventName: "TimeUpdate" }
              : {})
      }
    });
  },
  async watchedTargets(item, profileId = profile()) {
    const pid = String(profileId);
    if (profile() !== pid) throw new Error("servers_watched_failed");
    const direct = parseServerItem(item.contentId || item.id);
    if (!direct) return mirrorWatchTargets(this.connections(pid), item);
    const connection = this.connection(direct.connectionId, pid);
    if (!connection?.enabled) throw new Error("servers_watched_failed");
    let target = nativeServerWatchTarget(item);
    // Older local history did not persist videoId. Resolve exact coordinates
    // from the parent series; never fall back to marking the series itself.
    if (
      !target &&
      item.episode != null &&
      item.videoId == null &&
      item.season != null &&
      item.season !== "" &&
      Number.isInteger(Number(item.season)) &&
      Number(item.season) >= 0 &&
      Number.isInteger(Number(item.episode)) &&
      Number(item.episode) > 0
    ) {
      const episode = await findServerEpisode(connection, direct.itemId, item);
      if (episode?.Id && episode.Id !== direct.itemId)
        target = { connectionId: connection.id, itemId: episode.Id };
    }
    if (!target) throw new Error("servers_watched_failed");
    return [target];
  },
  async writeWatchedTarget(target, played, profileId, connectionSnapshot) {
    const connection = this.connection(target.connectionId, profileId);
    if (
      profile() !== String(profileId) ||
      !connection?.enabled ||
      JSON.stringify(connection) !== JSON.stringify(connectionSnapshot)
    )
      throw new Error("servers_watched_failed");
    if (isPlexConnection(connection)) return setPlexPlayed(connection, target.itemId, played);
    const endpoint = serverEndpoint(connection, "played", target.itemId);
    await mediaServerRequest(connection, endpoint.path, {
      method: played ? "POST" : "DELETE",
      query: endpoint.query
    });
  },
  async markWatched(item, played, profileId = profile()) {
    const targets = await this.watchedTargets(item, profileId);
    for (const target of targets) {
      await this.writeWatchedTarget(
        target,
        played,
        profileId,
        this.connection(target.connectionId, profileId)
      );
    }
    return true;
  }
};
