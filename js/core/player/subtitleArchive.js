// Android SubtitleDownloadBody: some add-ons serve a ZIP under a subtitle URL
// and MIME type, and a season pack can hold every episode. The archive is read
// by its signature, in memory, and the playing episode's subtitle wins.
import pako from "pako";

const ZIP_LOCAL = 0x04034b50;
const ZIP_CENTRAL = 0x02014b50;
const ZIP_EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const RAR_HEADER = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07];
const SEVEN_ZIP_HEADER = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c];

export const SUBTITLE_ARCHIVE_MAX_BYTES = 8 * 1024 * 1024;
export const SUBTITLE_ARCHIVE_MAX_ENTRIES = 256;
const SUBTITLE_EXTENSIONS = new Set(["srt", "vtt", "webvtt", "ass", "ssa", "ttml", "dfxp"]);

export const SubtitleArchiveReason = Object.freeze({
  UnsupportedFormat: "UNSUPPORTED_FORMAT",
  NoSubtitle: "NO_SUBTITLE",
  TooLarge: "TOO_LARGE"
});

export class SubtitleArchiveError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = "SubtitleArchiveError";
    this.reason = reason;
  }
}

function startsWithBytes(bytes, signature) {
  if (bytes.length < signature.length) return false;
  return signature.every((value, index) => bytes[index] === value);
}

function isZip(bytes) {
  return (
    startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06])
  );
}

function tooLarge(message) {
  throw new SubtitleArchiveError(SubtitleArchiveReason.TooLarge, message);
}

function noSubtitle(message) {
  throw new SubtitleArchiveError(SubtitleArchiveReason.NoSubtitle, message);
}

function dataViewOf(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function readName(bytes, offset, length) {
  const slice = bytes.subarray(offset, offset + length);
  try {
    return new TextDecoder("utf-8").decode(slice);
  } catch (_) {
    let text = "";
    for (let index = 0; index < slice.length; index += 1) {
      text += String.fromCharCode(slice[index]);
    }
    return text;
  }
}

function findEndOfCentralDirectory(bytes, view) {
  const minimum = Math.max(0, bytes.length - 65557);
  for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_EOCD) {
      return offset;
    }
  }
  return -1;
}

function subtitleEntryName(name) {
  const path = String(name || "").replace(/\\/g, "/");
  const fileName = path.slice(path.lastIndexOf("/") + 1);
  if (!fileName || fileName.startsWith("._") || path.split("/").includes("__MACOSX")) {
    return "";
  }
  const extension = fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase();
  return SUBTITLE_EXTENSIONS.has(extension) ? fileName : "";
}

export function subtitleEpisodeTag(fileName) {
  const name = String(fileName || "");
  const seasonEpisode =
    /(?:^|[^a-z0-9])s(\d{1,2})[ ._-]*e(\d{1,3})(?:[ ._-]*e(\d{1,3}))?(?![0-9])/i.exec(name);
  if (seasonEpisode) {
    const episodes = [Number(seasonEpisode[2])];
    if (seasonEpisode[3] != null) episodes.push(Number(seasonEpisode[3]));
    return { season: Number(seasonEpisode[1]), episodes: new Set(episodes) };
  }
  const crossEpisode = /(?:^|[^a-z0-9])(\d{1,2})x(\d{2,3})(?![0-9])/i.exec(name);
  if (crossEpisode) {
    return { season: Number(crossEpisode[1]), episodes: new Set([Number(crossEpisode[2])]) };
  }
  const episodeOnly = /(?:^|[^a-z0-9])(?:episode|ep|e)[ ._-]?(\d{1,3})(?![0-9])/i.exec(name);
  if (episodeOnly) {
    return { season: null, episodes: new Set([Number(episodeOnly[1])]) };
  }
  return null;
}

function tagMatches(tag, season, episode) {
  if (!tag || !tag.episodes.has(Number(episode))) {
    return false;
  }
  return tag.season == null || season == null || Number(season) === tag.season;
}

function largest(entries) {
  let winner = null;
  entries.forEach((entry) => {
    if (!winner || entry.bytes.length > winner.bytes.length) {
      winner = entry;
    }
  });
  return winner;
}

function readEntries(bytes) {
  if (bytes.length > SUBTITLE_ARCHIVE_MAX_BYTES) {
    tooLarge(`Subtitle ZIP exceeds ${SUBTITLE_ARCHIVE_MAX_BYTES} bytes`);
  }
  const view = dataViewOf(bytes);
  const eocd = findEndOfCentralDirectory(bytes, view);
  if (eocd < 0) {
    noSubtitle("Subtitle ZIP has no end of central directory");
  }
  if (eocd >= 20 && view.getUint32(eocd - 20, true) === ZIP64_LOCATOR) {
    throw new SubtitleArchiveError(
      SubtitleArchiveReason.UnsupportedFormat,
      "ZIP64 subtitles are not supported"
    );
  }
  const entryCount = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const entries = [];
  let expandedBytes = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (index >= SUBTITLE_ARCHIVE_MAX_ENTRIES) {
      tooLarge("Too many entries in subtitle ZIP");
    }
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== ZIP_CENTRAL) {
      noSubtitle("Malformed subtitle ZIP");
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const rawName = readName(bytes, cursor + 46, nameLength);
    const fileName = subtitleEntryName(rawName);
    cursor += 46 + nameLength + extraLength + commentLength;
    if (!fileName || flags & 0x1) {
      continue;
    }
    if (method !== 0 && method !== 8) {
      continue;
    }
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== ZIP_LOCAL) {
      continue;
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > bytes.length) {
      continue;
    }
    // Refuse a deflate bomb before pako allocates the expanded buffer.
    if (expandedBytes + uncompressedSize > SUBTITLE_ARCHIVE_MAX_BYTES) {
      tooLarge("Subtitle ZIP exceeds expansion limit");
    }
    const compressed = bytes.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) {
      data = compressed;
    } else {
      try {
        data = pako.inflateRaw(compressed);
      } catch (_) {
        continue;
      }
    }
    expandedBytes += data.length;
    if (expandedBytes > SUBTITLE_ARCHIVE_MAX_BYTES) {
      tooLarge("Subtitle ZIP exceeds expansion limit");
    }
    entries.push({ name: fileName, bytes: data });
  }
  return entries;
}

/**
 * Returns the subtitle bytes from a ZIP, or null when the body is not a ZIP.
 * Throws SubtitleArchiveError when it is an archive but yields no subtitle.
 */
export function extractSubtitleArchive(bytes, { season = null, episode = null } = {}) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (startsWithBytes(data, RAR_HEADER) || startsWithBytes(data, SEVEN_ZIP_HEADER)) {
    throw new SubtitleArchiveError(
      SubtitleArchiveReason.UnsupportedFormat,
      "Subtitle is in a RAR or 7z archive"
    );
  }
  if (!isZip(data)) {
    return null;
  }
  const entries = readEntries(data);
  if (!entries.length) {
    noSubtitle("No supported subtitle in ZIP");
  }
  if (entries.length === 1) {
    return entries[0];
  }
  const playingEpisode = Number(episode);
  if (Number.isFinite(playingEpisode) && playingEpisode > 0) {
    const tagged = entries
      .map((entry) => ({ entry, tag: subtitleEpisodeTag(entry.name) }))
      .filter((item) => item.tag);
    if (tagged.length) {
      const matches = tagged
        .filter((item) => tagMatches(item.tag, season, playingEpisode))
        .map((item) => item.entry);
      if (!matches.length) {
        noSubtitle("No subtitle for the playing episode in ZIP");
      }
      return largest(matches);
    }
  }
  return largest(entries);
}
