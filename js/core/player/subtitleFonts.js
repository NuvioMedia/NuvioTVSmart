// Android SubtitleFonts / SubtitleFontStore: imported TTF/OTF subtitle fonts.
// The id is derived from the file content so the same font has the same id on
// every device; legacy random ids are migrated and mapped through legacyIds.
import { LocalStore } from "../storage/localStore.js";

const INDEX_KEY = "subtitleFontsIndex";
const DB_NAME = "nuvio_subtitle_fonts";
const STORE_NAME = "fonts";
const MAX_BYTES = 10 * 1024 * 1024;
const CUSTOM_ID = /^custom-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export const SUBTITLE_FONT_DEFAULT = "default";
export const SUBTITLE_FONT_SERIF = "serif";
export const SUBTITLE_FONT_MONO = "mono";
export const SUBTITLE_BUILT_IN_FONTS = [
  SUBTITLE_FONT_DEFAULT,
  SUBTITLE_FONT_SERIF,
  SUBTITLE_FONT_MONO
];
export const SUBTITLE_FONT_MAX_BYTES = MAX_BYTES;

export function isCustomSubtitleFontId(id) {
  return CUSTOM_ID.test(String(id || ""));
}

export function isContentSubtitleFontId(id) {
  const value = String(id || "");
  return isCustomSubtitleFontId(value) && value.charAt("custom-".length + 14).toLowerCase() === "8";
}

export function subtitleFontIds(fonts = SubtitleFontStore.get().list()) {
  return [...SUBTITLE_BUILT_IN_FONTS, ...fonts.map((font) => font.id)];
}

export function subtitleFontName(fontId, fonts = SubtitleFontStore.get().list()) {
  return fonts.find((font) => font.id === fontId)?.name || null;
}

export function subtitleFontFamilyName(fontId) {
  return `NuvioSubtitle-${String(fontId || "").replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value, (byte) => Number(byte) & 255);
  return new Uint8Array(0);
}

function uint16(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function int16(bytes, offset) {
  const value = uint16(bytes, offset);
  return value & 0x8000 ? value - 0x10000 : value;
}

function uint32(bytes, offset) {
  return (
    bytes[offset] * 0x1000000 +
    ((bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3])
  );
}

function decodeAscii(bytes, start, end) {
  let text = "";
  for (let index = start; index < end && index < bytes.length; index += 1) {
    text += String.fromCharCode(bytes[index]);
  }
  return text;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function sha256(bytes) {
  const length = bytes.length;
  const paddedLength = Math.ceil((length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[length] = 0x80;
  const bitLength = length * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);
  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      w[index] = view.getUint32(offset + index * 4, false);
    }
    for (let index = 16; index < 64; index += 1) {
      const s0 = ((w[index - 15] >>> 7) | (w[index - 15] << 25)) ^
        ((w[index - 15] >>> 18) | (w[index - 15] << 14)) ^ (w[index - 15] >>> 3);
      const s1 = ((w[index - 2] >>> 17) | (w[index - 2] << 15)) ^
        ((w[index - 2] >>> 19) | (w[index - 2] << 13)) ^ (w[index - 2] >>> 10);
      w[index] = (w[index - 16] + s0 + w[index - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let index = 0; index < 64; index += 1) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[index] + w[index]) >>> 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }
  const output = new Uint8Array(32);
  const outputView = new DataView(output.buffer);
  for (let index = 0; index < 8; index += 1) {
    outputView.setUint32(index * 4, hash[index], false);
  }
  return output;
}

/** Same file, same id on every device: a UUIDv8 built from the file's SHA-256. */
export function subtitleFontContentId(value) {
  const hash = sha256(toBytes(value));
  hash[6] = ((hash[6] & 0x0f) | 0x80) & 0xff;
  hash[8] = ((hash[8] & 0x3f) | 0x80) & 0xff;
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `custom-${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function isSupportedSubtitleFont(fileName, value) {
  const extension = String(fileName || "").split(".").pop().toLowerCase();
  if (!["ttf", "otf"].includes(extension)) return false;
  const bytes = toBytes(value);
  if (bytes.length < 12 || bytes.length > MAX_BYTES) return false;
  const signature = [bytes[0], bytes[1], bytes[2], bytes[3]];
  const isTrueType = signature.every((byte, index) => byte === [0, 1, 0, 0][index]);
  const isOpenType = decodeAscii(bytes, 0, 4) === "OTTO";
  if (!isTrueType && !isOpenType) return false;
  const tables = uint16(bytes, 4);
  if (tables === 0 || 12 + tables * 16 > bytes.length) return false;
  for (let index = 0; index < tables; index += 1) {
    const offset = 12 + index * 16;
    const start = uint32(bytes, offset + 8);
    const length = uint32(bytes, offset + 12);
    if (start > bytes.length || length > bytes.length - start) return false;
  }
  return true;
}

export function subtitleFontLineHeightEm(value) {
  const bytes = toBytes(value);
  if (bytes.length < 12) return null;
  const table = (tag, minimumLength) => {
    const count = uint16(bytes, 4);
    if (12 + count * 16 > bytes.length) return null;
    for (let index = 0; index < count; index += 1) {
      const record = 12 + index * 16;
      const start = uint32(bytes, record + 8);
      if (decodeAscii(bytes, record, record + 4) === tag && start + minimumLength <= bytes.length) {
        return start;
      }
    }
    return null;
  };
  const head = table("head", 20);
  if (head == null) return null;
  const unitsPerEm = uint16(bytes, head + 18);
  if (!(unitsPerEm > 0)) return null;
  const os2 = table("OS/2", 78);
  const winHeight = os2 == null ? 0 : int16(bytes, os2 + 74) + int16(bytes, os2 + 76);
  let height;
  if (winHeight !== 0) {
    height = winHeight;
  } else {
    const hhea = table("hhea", 8);
    if (hhea == null) return null;
    height = int16(bytes, hhea + 4) - int16(bytes, hhea + 6);
  }
  const result = height / unitsPerEm;
  return Number.isFinite(result) && result > 0 ? result : null;
}

let databasePromise = null;
const memoryBytes = new Map();

function openDatabase() {
  if (typeof globalThis.indexedDB === "undefined") return Promise.resolve(null);
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve) => {
    let request;
    try {
      request = globalThis.indexedDB.open(DB_NAME, 1);
    } catch (_) {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return databasePromise;
}

function runDatabase(mode, operation) {
  return openDatabase().then((database) => {
    if (!database) return null;
    return new Promise((resolve, reject) => {
      try {
        const tx = database.transaction(STORE_NAME, mode);
        const request = operation(tx.objectStore(STORE_NAME));
        let result = null;
        if (request) {
          request.onsuccess = () => {
            result = request.result;
          };
        }
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error || new Error("Subtitle font store failed"));
        tx.onabort = () => reject(tx.error || new Error("Subtitle font store aborted"));
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function writeBytes(id, bytes) {
  if (typeof globalThis.indexedDB === "undefined") {
    memoryBytes.set(id, bytes);
    return;
  }
  await runDatabase("readwrite", (store) => store.put({ id, bytes }));
}

async function readBytes(id) {
  if (typeof globalThis.indexedDB === "undefined") {
    return memoryBytes.get(id) || null;
  }
  const record = await runDatabase("readonly", (store) => store.get(id));
  if (!record?.bytes) return null;
  return toBytes(record.bytes);
}

async function deleteBytes(id) {
  if (typeof globalThis.indexedDB === "undefined") {
    memoryBytes.delete(id);
    return;
  }
  await runDatabase("readwrite", (store) => store.delete(id));
}

function normalizeFont(font = {}) {
  const id = String(font.id || "").trim();
  if (!isCustomSubtitleFontId(id)) return null;
  const legacyIds = Array.isArray(font.legacyIds)
    ? font.legacyIds.map((value) => String(value || "").trim()).filter(Boolean)
    : [];
  return {
    id,
    name: String(font.name || "").trim().slice(0, 80) || id,
    legacyIds
  };
}

let instance = null;

export class SubtitleFontStore {
  constructor() {
    this._fonts = null;
    this._lineHeights = new Map();
    this._listeners = new Set();
    this._loadPromise = null;
  }

  static get() {
    if (!instance) instance = new SubtitleFontStore();
    return instance;
  }

  _readIndex() {
    const stored = LocalStore.get(INDEX_KEY, []);
    return (Array.isArray(stored) ? stored : []).map(normalizeFont).filter(Boolean);
  }

  _writeIndex(fonts) {
    LocalStore.set(INDEX_KEY, fonts);
    this._fonts = fonts;
    this._notify();
  }

  _notify() {
    this._listeners.forEach((listener) => {
      try {
        listener();
      } catch (_) {}
    });
  }

  list() {
    if (!this._fonts) this._fonts = this._readIndex();
    return this._fonts.map((font) => ({ ...font, legacyIds: [...font.legacyIds] }));
  }

  /** Legacy random ids map to the content-derived id of the same imported font. */
  currentId(id) {
    const value = String(id || "").trim();
    const fonts = this.list();
    const direct = fonts.find((font) => font.id === value || font.legacyIds.includes(value));
    return direct ? direct.id : value;
  }

  listen(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  async load() {
    if (this._loadPromise) return this._loadPromise;
    this._loadPromise = (async () => {
      let fonts = this._readIndex();
      if (!fonts.every((font) => isContentSubtitleFontId(font.id))) {
        try {
          let changed = false;
          const migrated = [];
          const seen = new Set();
          for (const font of fonts) {
            if (isContentSubtitleFontId(font.id)) {
              if (!seen.has(font.id)) {
                seen.add(font.id);
                migrated.push(font);
              }
              continue;
            }
            const bytes = await readBytes(font.id);
            if (!bytes) throw new Error("legacy font bytes missing");
            const id = subtitleFontContentId(bytes);
            const next = {
              id,
              name: font.name,
              legacyIds: [...new Set([...font.legacyIds, font.id])]
            };
            if (!seen.has(id)) {
              await writeBytes(id, bytes);
              await deleteBytes(font.id);
              seen.add(id);
              migrated.push(next);
              changed = true;
            } else {
              const existing = migrated.find((entry) => entry.id === id);
              if (existing) {
                existing.legacyIds = [...new Set([...existing.legacyIds, ...next.legacyIds])];
                changed = true;
              }
              await deleteBytes(font.id);
            }
          }
          if (changed) {
            fonts = migrated;
            this._writeIndex(fonts);
          }
        } catch (_) {
          // Keep the usable index if a legacy file cannot be migrated now.
        }
      }
      this._fonts = fonts;
      return this.list();
    })().finally(() => {
      this._loadPromise = null;
    });
    return this._loadPromise;
  }

  async importFont(fileName, value) {
    await this.load();
    const bytes = toBytes(value);
    if (!isSupportedSubtitleFont(fileName, bytes)) {
      throw new Error("Unsupported subtitle font");
    }
    const id = subtitleFontContentId(bytes);
    const existing = this.list().find((font) => font.id === id);
    if (existing) return existing;
    const baseName = String(fileName || "").replace(/\.[^.]+$/, "").trim().slice(0, 80);
    const font = { id, name: baseName || String(fileName || id), legacyIds: [] };
    await writeBytes(id, bytes);
    this._writeIndex([...this.list(), font]);
    return { ...font, legacyIds: [] };
  }

  import(fileName, bytes) {
    return this.importFont(fileName, bytes);
  }

  async removeFont(id) {
    const target = String(id || "").trim();
    await this.load();
    const remaining = this.list().filter((font) => font.id !== target);
    await deleteBytes(target);
    this._lineHeights.delete(target);
    this._writeIndex(remaining);
  }

  remove(id) {
    return this.removeFont(id);
  }

  async getFontBytes(id) {
    if (!isCustomSubtitleFontId(id)) return null;
    return readBytes(String(id));
  }

  async lineHeightEm(id) {
    const key = String(id || "");
    if (this._lineHeights.has(key)) return this._lineHeights.get(key);
    const bytes = await this.getFontBytes(key);
    if (!bytes) return null;
    const value = subtitleFontLineHeightEm(bytes);
    if (value != null) this._lineHeights.set(key, value);
    return value;
  }

  __putFontBytesForTests(id, value) {
    memoryBytes.set(String(id), toBytes(value));
  }

  async __resetForTests() {
    this._fonts = null;
    this._lineHeights.clear();
    memoryBytes.clear();
    this._listeners.clear();
    databasePromise = null;
  }
}

const fontFacePromises = new Map();

/** Injects an @font-face for an imported font and resolves its file line height. */
export function ensureSubtitleFontFace(fontId) {
  const id = String(fontId || "").trim();
  if (!isCustomSubtitleFontId(id) || typeof document === "undefined") return Promise.resolve(null);
  if (fontFacePromises.has(id)) return fontFacePromises.get(id);
  const promise = (async () => {
    const store = SubtitleFontStore.get();
    const bytes = await store.getFontBytes(id);
    if (!bytes) return null;
    const family = subtitleFontFamilyName(id);
    const existing = document.getElementById(`nuvio-subtitle-font-${id}`);
    if (!existing) {
      try {
        const isOpenType = decodeAscii(bytes, 0, 4) === "OTTO";
        const blob = new Blob([bytes], { type: isOpenType ? "font/otf" : "font/ttf" });
        const url = URL.createObjectURL(blob);
        const style = document.createElement("style");
        style.id = `nuvio-subtitle-font-${id}`;
        style.textContent = `@font-face{font-family:"${family}";src:url("${url}") format("${
          isOpenType ? "opentype" : "truetype"
        }");font-display:swap;}`;
        (document.head || document.documentElement).appendChild(style);
      } catch (_) {
        return null;
      }
    }
    return {
      family,
      lineHeightEm: await store.lineHeightEm(id)
    };
  })().catch(() => null);
  fontFacePromises.set(id, promise);
  return promise;
}

/** Imports a TTF/OTF subtitle font from an HTTP(S) URL (TV-friendly fallback for file pickers). */
export async function importSubtitleFontFromUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch (error) {
    throw new Error("Invalid subtitle font URL", { cause: error });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Invalid subtitle font URL");
  }
  const fileName = decodeURIComponent(parsed.pathname.split("/").pop() || "").trim();
  if (!/^[^/]+\.(ttf|otf)$/i.test(fileName)) {
    throw new Error("Font URL must end in .ttf or .otf");
  }
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort?.(), 20000);
  try {
    const response = await fetch(parsed.href, {
      method: "GET",
      redirect: "follow",
      ...(controller ? { signal: controller.signal } : {})
    });
    if (!response.ok) throw new Error(`Font download failed (${response.status})`);
    const declaredSize = Number(response.headers?.get?.("content-length") || 0);
    if (declaredSize > MAX_BYTES) throw new Error("Subtitle font is larger than 10 MB");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > MAX_BYTES) throw new Error("Subtitle font is larger than 10 MB");
    return await SubtitleFontStore.get().importFont(fileName, bytes);
  } finally {
    clearTimeout(timer);
  }
}

/** Opens the browser file picker and imports the chosen TTF/OTF subtitle font. */
export function pickSubtitleFontFile() {
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".ttf,.otf,font/ttf,font/otf";
      input.style.position = "fixed";
      input.style.opacity = "0";
      input.onchange = async () => {
        const file = input.files?.[0];
        input.remove();
        if (!file) {
          resolve(null);
          return;
        }
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          resolve(await SubtitleFontStore.get().importFont(file.name, bytes));
        } catch (_) {
          resolve(null);
        }
      };
      (document.body || document.documentElement).appendChild(input);
      input.click();
    } catch (_) {
      resolve(null);
    }
  });
}

export function __resetSubtitleFontFacesForTests() {
  fontFacePromises.clear();
}
