/**
 * Fonts of a Samsung TV for letters that the default ASS font does not have.
 *
 * libass runs in a worker and only knows the fonts it is given. The files are
 * chosen by the letters inside them, not by their names, and each one is renamed
 * in memory to the default family: libass only looks there for a missing letter.
 */

const DIRECTORIES = ["/usr/share/fonts", "/usr/share/fallback_fonts"];
const FONT_FILE = /\.(?:ttf|otf)$/i;
const FAMILY = "Liberation Sans";
// Japanese, Chinese and Korean together stay below this.
const MAX_BYTES = 20 * 1024 * 1024;
// A Chinese font read at once would block the remote for half a second.
const CHUNK_BYTES = 128 * 1024;
const FACE_SIGNATURES = [0x00010000, 0x4f54544f /* OTTO */, 0x74727565 /* true */];
const REGULAR_WEIGHT = 400;
// "SamsungOneUIThai-300.ttf". The light Samsung fonts claim a regular weight inside.
const WEIGHT_IN_NAME = /-(\d{3})\.\w+$/;
// libass draws outlines. A letter of a colour font would stay empty.
const COLOR_TABLES = ["CBDT", "COLR", "SVG ", "sbix"];

let fontIndex = null;

const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

async function withFile(path, read) {
  const handle = globalThis.tizen.filesystem.openFile(path, "r");
  const readAt = (offset, length) => {
    handle.seek(offset);
    return handle.readData(length);
  };
  try {
    return await read(readAt);
  } finally {
    handle.close();
  }
}

/** Where the tables of a font with a single face are, or null for other files. */
function readTables(readAt) {
  const header = viewOf(readAt(0, 12));
  if (!FACE_SIGNATURES.includes(header.getUint32(0))) return null;
  const count = header.getUint16(4);
  const directory = viewOf(readAt(12, count * 16));
  const tables = {};
  for (let at = 0; at < count * 16; at += 16) {
    const tag = String.fromCharCode(...[0, 1, 2, 3].map((index) => directory.getUint8(at + index)));
    tables[tag] = {
      entry: 12 + at,
      offset: directory.getUint32(at + 8),
      length: directory.getUint32(at + 12)
    };
  }
  return tables;
}

/** Looks a character up in a cmap table. Formats 4 and 12 are the ones fonts use for Unicode. */
export function createLetterLookup(cmap) {
  const unicode = [];
  for (let index = 0; index < cmap.getUint16(2); index += 1) {
    const at = 4 + index * 8;
    const platform = cmap.getUint16(at);
    const encoding = cmap.getUint16(at + 2);
    const offset = cmap.getUint32(at + 4);
    if (platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10))) {
      unicode[cmap.getUint16(offset)] = offset;
    }
  }
  const [, , , , short, , , , , , , , full] = unicode;
  if (full !== undefined) {
    const last = cmap.getUint32(full + 12) - 1;
    return (letter) => {
      const at = findSegment(last, (index) => cmap.getUint32(full + 20 + index * 12) < letter);
      const group = full + 16 + at * 12;
      return at <= last && letter >= cmap.getUint32(group) && cmap.getUint32(group + 8) > 0;
    };
  }
  if (short === undefined) return () => false;
  const size = cmap.getUint16(short + 6);
  const last = size / 2 - 1;
  return (letter) => {
    const at = findSegment(last, (index) => cmap.getUint16(short + 14 + index * 2) < letter);
    if (letter > 0xffff || at > last) return false;
    const start = short + 16 + size + at * 2;
    const first = cmap.getUint16(start);
    if (letter < first) return false;
    const range = cmap.getUint16(start + size * 2);
    const glyph = range
      ? cmap.getUint16(start + size * 2 + range + (letter - first) * 2)
      : letter + cmap.getUint16(start + size);
    return (glyph & 0xffff) > 0;
  };
}

/** The first segment that does not end before a letter. */
function findSegment(last, endsBefore) {
  let low = 0;
  let high = last + 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (endsBefore(middle)) low = middle + 1;
    else high = middle;
  }
  return low;
}

function readFont(path) {
  return withFile(path, (readAt) => {
    const tables = readTables(readAt);
    if (!tables?.cmap || !tables["OS/2"] || !tables.maxp || !tables.name) return null;
    if (COLOR_TABLES.some((tag) => tables[tag])) return null;
    const table = ({ offset, length }) => viewOf(readAt(offset, length));
    const style = table(tables["OS/2"]);
    const italic = style.getUint16(62) & 1;
    if (italic) return null;
    const weight = Number(WEIGHT_IN_NAME.exec(path)?.[1] || style.getUint16(4));
    const lookup = createLetterLookup(table(tables.cmap));
    return {
      path,
      nameEntry: tables.name.entry,
      weightDistance: Math.abs(weight - REGULAR_WEIGHT),
      glyphCount: table(tables.maxp).getUint16(4),
      hasLetter(letter) {
        try {
          return lookup(letter);
        } catch (_) {
          // A damaged table. The other fonts can still be used.
          return false;
        }
      }
    };
  });
}

const listDirectory = (path) =>
  new Promise((resolve) => {
    globalThis.tizen.filesystem.listDirectory(path, resolve, () => resolve([]));
  }).then((names) => names.filter((name) => FONT_FILE.test(name)).map((name) => `${path}/${name}`));

async function indexFonts() {
  const fonts = [];
  for (const path of (await Promise.all(DIRECTORIES.map(listDirectory))).flat()) {
    const font = await readFont(path).catch(() => null);
    if (font) fonts.push(font);
    await pause();
  }
  return fonts;
}

/** A regular weight first, then most letters, then the font made for just this script. */
function compareChoices(a, b) {
  const weight = ({ font }) => Math.round(font.weightDistance / 200);
  return (
    weight(a) - weight(b) ||
    b.letters.length - a.letters.length ||
    a.font.glyphCount - b.font.glyphCount ||
    a.font.weightDistance - b.font.weightDistance
  );
}

export function chooseFonts(fonts, letters) {
  const chosen = [];
  let missing = [...letters];
  while (missing.length) {
    const [best] = fonts
      .map((font) => ({ font, letters: missing.filter(font.hasLetter) }))
      .filter((choice) => choice.letters.length)
      .sort(compareChoices);
    if (!best) return null;
    chosen.push(best.font);
    missing = missing.filter((letter) => !best.font.hasLetter(letter));
  }
  return chosen;
}

/** A copy of a font file that only goes by the name of the default family. */
export function withDefaultFamily(bytes, nameEntry) {
  const text = [...FAMILY].flatMap((letter) => [0, letter.charCodeAt(0)]);
  // Family (1) and full name (4) for Microsoft, Unicode, American English.
  const record = (id) => [0, 3, 0, 1, 4, 9, 0, id, 0, text.length, 0, 0];
  const table = [0, 0, 0, 2, 0, 30, ...record(1), ...record(4), ...text];
  const offset = Math.ceil(bytes.length / 4) * 4;
  const renamed = new Uint8Array(offset + table.length);
  renamed.set(bytes);
  renamed.set(table, offset);
  const view = viewOf(renamed);
  view.setUint32(nameEntry + 8, offset);
  view.setUint32(nameEntry + 12, table.length);
  return renamed;
}

function readWholeFile(path, limit, isWanted) {
  return withFile(path, async (readAt) => {
    const chunks = [];
    let size = 0;
    for (;;) {
      if (!isWanted()) throw new Error("no longer needed");
      const chunk = readAt(size, CHUNK_BYTES);
      chunks.push(chunk);
      size += chunk.length;
      if (size > limit) throw new Error(`${path} is too large`);
      if (chunk.length < CHUNK_BYTES) break;
      await pause();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  });
}

/** One set of TV fonts per worker, because a worker cannot forget a font. */
export function createSystemFonts() {
  const loaded = new Set();
  let loadedBytes = 0;

  /**
   * Resolves to the font files a worker still needs to draw these letters, or
   * to null when the TV has no font for one of them or does not let us read it.
   * Stops when the caller does not wait any more: these files never reach the worker.
   */
  return async function loadSystemFonts(letters, isWanted = () => true) {
    if (!letters.size) return [];
    try {
      fontIndex ||= indexFonts();
      const missing = [...letters].filter(
        (letter) => ![...loaded].some((font) => font.hasLetter(letter))
      );
      const chosen = chooseFonts(await fontIndex, missing);
      if (!chosen) return null;
      const files = [];
      let bytesLeft = MAX_BYTES - loadedBytes;
      for (const font of chosen) {
        const bytes = await readWholeFile(font.path, bytesLeft, isWanted);
        files.push(withDefaultFamily(bytes, font.nameEntry));
        bytesLeft -= bytes.length;
      }
      if (!isWanted()) return null;
      // Only now: after a failed read the caller gets none of these files.
      loadedBytes = MAX_BYTES - bytesLeft;
      for (const font of chosen) loaded.add(font);
      return files;
    } catch (error) {
      if (isWanted()) console.warn("TV fonts are not available", error);
      return null;
    }
  };
}
