import { matroskaSeekHeadPositions } from "./matroskaChapters.js";
import { readElement } from "./matroskaTrackMetadata.js";
import { fetchRange, runRangeProbe } from "./rangeProbe.js";

// The fonts share the memory of the TV with the video.
const MAX_FONT_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
// Everything that is read, also what turns out to be no font or too large.
const MAX_REQUESTED_BYTES = 48 * 1024 * 1024;
const MAX_READS = 10000;
const HEAD_BYTES = 256 * 1024;
// Attachments follow each other, so one request brings many small fonts.
const READ_AHEAD_BYTES = 2 * 1024 * 1024;
const MAX_ELEMENT_HEADER_BYTES = 12;
const MAX_TEXT_BYTES = 4 * 1024;
const TIMEOUT_MS = 60000;
// A server that ignores Range would send the whole video next to the one that plays.
const PARTIAL_ONLY = { partialOnly: true };

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_SEEK_HEAD = 0x114d9b74;
const ID_ATTACHMENTS = 0x1941a469;
const ID_ATTACHED_FILE = 0x61a7;
const ID_FILE_NAME = 0x466e;
const ID_FILE_MIME_TYPE = 0x4660;
const ID_FILE_DATA = 0x465c;

// Some files call a font "application/octet-stream". Then its name tells.
const FONT_MIME_TYPE = /font|opentype/i;
const FONT_FILE_NAME = /\.(ttf|otf|ttc|otc|woff2?)$/i;
const FONT_SIGNATURES = ["\0\x01\0\0", "true", "OTTO", "ttcf", "wOFF", "wOF2"];

const textOf = (bytes, length) => String.fromCharCode(...bytes.subarray(0, length));

/** Reads parts of a file. What a request brought beyond one part serves the next. */
function createReader(url, headers, probe) {
  let bytes = new Uint8Array(0);
  let start = 0;
  let requested = 0;
  let reads = 0;
  /** The bytes from `position`, at least `length` of them. Nothing from `limit` on is requested. */
  return async (position, length, limit) => {
    reads += 1;
    if (reads > MAX_READS) throw new Error("Too many parts in the Matroska file");
    const offset = position - start;
    const known = offset >= 0 && offset < bytes.length ? bytes.subarray(offset) : new Uint8Array(0);
    if (known.length >= length) return known;
    const from = position + known.length;
    const end = Math.min(position + Math.max(length, READ_AHEAD_BYTES), limit);
    requested += end - from;
    if (requested > MAX_REQUESTED_BYTES) throw new Error("Too much data in the Matroska file");
    const next = await fetchRange(url, headers, from, end - from, probe, PARTIAL_ONLY);
    if (!next || known.length + next.length < length) throw new Error("Incomplete Matroska file");
    bytes = new Uint8Array(known.length + next.length);
    bytes.set(known);
    bytes.set(next, known.length);
    start = position;
    return bytes;
  };
}

/** The element at a position of the file. */
async function elementAt(read, position, limit) {
  const bytes = await read(position, Math.min(MAX_ELEMENT_HEADER_BYTES, limit - position), limit);
  const { id, start, end } = readElement(bytes, 0, bytes.length);
  return { id, start: position + start, end: position + end };
}

/** Where the attachments start: near the start of the file, or where the index says. */
async function findAttachments(read) {
  const head = await read(0, MAX_ELEMENT_HEADER_BYTES, HEAD_BYTES);
  const header = readElement(head, 0, head.length);
  if (header.id !== ID_EBML) return null;
  const segment = readElement(head, header.end, head.length);
  if (segment.id !== ID_SEGMENT) return null;
  let index = new Map();
  let offset = segment.start;
  while (offset < head.length - MAX_ELEMENT_HEADER_BYTES) {
    const element = readElement(head, offset, head.length);
    if (element.id === ID_ATTACHMENTS) return offset;
    if (element.id === ID_SEEK_HEAD && !index.has(ID_ATTACHMENTS)) {
      index = matroskaSeekHeadPositions(head.subarray(offset, element.end));
    }
    offset = element.end;
  }
  // An index that outgrew its place is at the end, and the first one only leads there.
  if (!index.has(ID_ATTACHMENTS) && index.has(ID_SEEK_HEAD)) {
    const position = segment.start + index.get(ID_SEEK_HEAD);
    const bytes = await read(position, MAX_ELEMENT_HEADER_BYTES, position + HEAD_BYTES);
    index = matroskaSeekHeadPositions(bytes);
  }
  return index.has(ID_ATTACHMENTS) ? segment.start + index.get(ID_ATTACHMENTS) : null;
}

/** The data of an attached font, or null for another file such as a cover. */
async function findFontData(read, file, limit) {
  let data = null;
  let isFont = false;
  let offset = file.start;
  // The name and the type usually come first, but the format does not promise that.
  while (offset < file.end && !(data && isFont)) {
    const field = await elementAt(read, offset, limit);
    if (field.end > file.end) throw new Error("Damaged Matroska attachment");
    const pattern = { [ID_FILE_NAME]: FONT_FILE_NAME, [ID_FILE_MIME_TYPE]: FONT_MIME_TYPE }[
      field.id
    ];
    const length = field.end - field.start;
    if (field.id === ID_FILE_DATA) data = field;
    if (pattern && length <= MAX_TEXT_BYTES) {
      isFont = isFont || pattern.test(textOf(await read(field.start, length, limit), length));
    }
    offset = field.end;
  }
  return isFont ? data : null;
}

/**
 * The fonts attached to a Matroska file. A font that is too large is left out, and
 * whatever goes wrong ends the list early: it never throws.
 */
export async function fetchMatroskaFonts(url, headers = {}, signal = null) {
  const fonts = [];
  if (!/^https?:\/\//i.test(String(url || ""))) return fonts;
  const readFonts = async (probe) => {
    const read = createReader(url, headers, probe);
    const position = await findAttachments(read);
    if (position == null) return;
    const attachments = await elementAt(read, position, position + HEAD_BYTES);
    const { end } = attachments;
    if (attachments.id !== ID_ATTACHMENTS || end === Infinity) return;
    let total = 0;
    let offset = attachments.start;
    while (offset < end) {
      const file = await elementAt(read, offset, end);
      const data = file.id === ID_ATTACHED_FILE ? await findFontData(read, file, end) : null;
      const length = data ? data.end - data.start : 0;
      if (length && length <= MAX_FONT_BYTES && total + length <= MAX_TOTAL_BYTES) {
        const bytes = await read(data.start, length, end);
        if (FONT_SIGNATURES.includes(textOf(bytes, 4))) {
          // A copy: a view would keep the whole request in memory.
          fonts.push(bytes.slice(0, length));
          total += length;
        }
      }
      offset = file.end;
    }
  };
  await runRangeProbe(TIMEOUT_MS, readFonts, { signal });
  return fonts;
}
