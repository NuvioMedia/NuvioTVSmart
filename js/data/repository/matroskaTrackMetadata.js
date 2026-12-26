import { fetchRange, runRangeProbe } from "./rangeProbe.js";

const INITIAL_HEADER_BYTES = 64 * 1024;
const MAX_HEADER_BYTES = 1024 * 1024;
const PROBE_TIMEOUT_MS = 3000;
// Never consume a full-file response while looking for the header.
const PARTIAL_ONLY = { partialOnly: true };

export function readElement(bytes, offset, limit) {
  const readVint = (start, isId) => {
    const first = bytes[start];
    if (!first) throw new Error("Invalid EBML integer");
    let width = 1;
    let marker = 128;
    while (!(first & marker)) {
      width += 1;
      marker /= 2;
    }
    if (width > (isId ? 4 : 8) || start + width > limit) throw new Error("Truncated EBML integer");
    let value = isId ? first : first & (marker - 1);
    let unknown = !isId && value === marker - 1;
    for (let index = 1; index < width; index += 1) {
      value = value * 256 + bytes[start + index];
      unknown = unknown && bytes[start + index] === 255;
    }
    if (!unknown && !Number.isSafeInteger(value)) throw new Error("Oversized EBML integer");
    return { value, width, unknown };
  };
  const id = readVint(offset, true);
  const size = readVint(offset + id.width, false);
  const start = offset + id.width + size.width;
  return { id: id.value, start, end: size.unknown ? Infinity : start + size.value };
}

export function children(bytes, start, end) {
  const elements = [];
  while (start < end) {
    const element = readElement(bytes, start, end);
    if (element.end > end) throw new Error("Truncated EBML element");
    elements.push(element);
    start = element.end;
  }
  return elements;
}

function parseTrackEntries(bytes, element) {
  const entries = children(bytes, element.start, element.end).filter((entry) => entry.id === 0xae);
  const ids = new Set();
  return entries
    .map((entry, containerStreamIndex) => {
      const fields = children(bytes, entry.start, entry.end);
      const find = (id) => fields.find((field) => field.id === id);
      const integer = (id) => {
        const field = find(id);
        if (!field) return null;
        if (field.end - field.start > 6) throw new Error("Oversized track integer");
        return bytes.slice(field.start, field.end).reduce((value, byte) => value * 256 + byte, 0);
      };
      const string = (id) => {
        const field = find(id);
        if (!field) return "";
        if (field.end - field.start > 1024) throw new Error("Oversized track string");
        // Legacy muxers still write Latin-1/CP1250 names. Decode with U+FFFD
        // replacement like Android's UTF-8 decoder instead of dropping the file.
        return new TextDecoder("utf-8")
          .decode(bytes.subarray(field.start, field.end))
          .replace(/\0+$/, "")
          .trim();
      };
      const id = integer(0xd7);
      const type = integer(0x83);
      if (!id || !type || ids.has(id)) throw new Error("Invalid track identity");
      ids.add(id);
      return {
        id,
        type: type === 2 ? "audio" : type === 17 ? "subtitle" : "other",
        containerStreamIndex,
        codec: string(0x86),
        name: string(0x536e),
        // Matroska defaults a missing Language to English, as Media3 and
        // mkvmerge-based muxers do. An explicit und still stays unknown.
        language: string(0x22b59d) || string(0x22b59c) || "eng",
        forced: integer(0x55aa) === 1
      };
    })
    .filter((track) => track.type === "audio" || track.type === "subtitle");
}

// Read one bounded header and, when indexed, the bounded Tracks element.
export function parseMatroskaTracks(bytes) {
  try {
    const header = readElement(bytes, 0, bytes.length);
    if (header.id === 0x1654ae6b)
      return header.end <= bytes.length ? parseTrackEntries(bytes, header) : [];
    if (header.id !== 0x1a45dfa3 || header.end > bytes.length) return [];
    let offset = header.end;
    let segment;
    while (offset < bytes.length) {
      const element = readElement(bytes, offset, bytes.length);
      if (element.id === 0x18538067) {
        segment = element;
        break;
      }
      offset = element.end;
    }
    if (!segment) return [];
    const limit = Math.min(segment.end, bytes.length);
    offset = segment.start;
    while (offset < limit) {
      const element = readElement(bytes, offset, limit);
      if (element.end > limit) return [];
      if (element.id === 0x1654ae6b) {
        return parseTrackEntries(bytes, element);
      }
      if (element.id === 0x1f43b675) return [];
      offset = element.end;
    }
  } catch (_) {
    // Malformed or incomplete metadata must not affect playback.
  }
  return [];
}

// A SeekHead position is relative to the Segment payload, not the file.
export function matroskaTracksOffset(bytes) {
  try {
    const header = readElement(bytes, 0, bytes.length);
    if (header.id !== 0x1a45dfa3 || header.end > bytes.length) return null;
    const segment = readElement(bytes, header.end, bytes.length);
    if (segment.id !== 0x18538067) return null;
    const limit = Math.min(segment.end, bytes.length);
    let offset = segment.start;
    while (offset < limit) {
      const element = readElement(bytes, offset, limit);
      if (element.end > limit || element.id === 0x1f43b675) return null;
      if (element.id === 0x114d9b74) {
        for (const seek of children(bytes, element.start, element.end).filter(
          (entry) => entry.id === 0x4dbb
        )) {
          const fields = children(bytes, seek.start, seek.end);
          const integer = (id) => {
            const field = fields.find((entry) => entry.id === id);
            if (!field || field.end - field.start > 8) return null;
            const value = bytes
              .subarray(field.start, field.end)
              .reduce((total, byte) => total * 256 + byte, 0);
            return Number.isSafeInteger(value) ? value : null;
          };
          if (integer(0x53ab) !== 0x1654ae6b) continue;
          const relative = integer(0x53ac);
          const target = relative == null ? null : segment.start + relative;
          return target != null &&
            Number.isSafeInteger(target + MAX_HEADER_BYTES) &&
            target > element.end &&
            target < segment.end
            ? target
            : null;
        }
      }
      offset = element.end;
    }
  } catch (_) {
    // Incomplete indexes are not a reason to scan or download the movie.
  }
  return null;
}

export async function fetchMatroskaTracks(url) {
  if (!/^https?:\/\//i.test(url)) return [];
  const tracks = await runRangeProbe(PROBE_TIMEOUT_MS, async (probe) => {
    const header = await fetchRange(url, {}, 0, INITIAL_HEADER_BYTES, probe, PARTIAL_ONLY);
    // Skip the larger read for containers that cannot carry Matroska tracks.
    if (
      !header ||
      header.length < 4 ||
      header[0] !== 0x1a ||
      header[1] !== 0x45 ||
      header[2] !== 0xdf ||
      header[3] !== 0xa3
    ) {
      return [];
    }
    const tracks = parseMatroskaTracks(header);
    if (tracks.length) return tracks;
    const offset = matroskaTracksOffset(header);
    let start = 0;
    let head = header;
    let size = MAX_HEADER_BYTES;
    if (offset != null) {
      start = offset;
      head = await fetchRange(url, {}, offset, INITIAL_HEADER_BYTES, probe, PARTIAL_ONLY);
      if (!head) return [];
      // The advertised position must contain Tracks, never another Segment or index.
      const element = readElement(head, 0, head.length);
      if (element.id !== 0x1654ae6b) return [];
      if (element.end <= head.length) return parseMatroskaTracks(head);
      // ASS tracks keep their styles in Tracks, which can outgrow the first chunk.
      size = element.end;
    }
    // Large attachments can push Tracks past the first chunk.
    if (head.length < INITIAL_HEADER_BYTES || size > MAX_HEADER_BYTES) return [];
    const tail = await fetchRange(
      url,
      {},
      start + head.length,
      size - head.length,
      probe,
      PARTIAL_ONLY
    );
    if (!tail) return [];
    const combined = new Uint8Array(head.length + tail.length);
    combined.set(head);
    combined.set(tail, head.length);
    return parseMatroskaTracks(combined);
  });
  // A probe that ran out of time still means "no tracks" for track discovery.
  return tracks || [];
}
