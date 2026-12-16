import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage ||= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const {
  SubtitleFontStore,
  importSubtitleFontFromUrl,
  isContentSubtitleFontId,
  isSupportedSubtitleFont,
  subtitleFontContentId,
  subtitleFontLineHeightEm
} = await import("./subtitleFonts.js");
const { normalizeSubtitleAppearance, subtitleFontFamilyCss } = await import(
  "./subtitleAppearance.js"
);

function buildFont({
  signature = [0, 1, 0, 0],
  unitsPerEm = 1000,
  winAscent = 750,
  winDescent = 250,
  useOs2 = true
} = {}) {
  const tables = [
    { tag: "head", length: 54 },
    { tag: "hhea", length: 36 },
    ...(useOs2 ? [{ tag: "OS/2", length: 96 }] : [])
  ].sort((left, right) => left.tag.localeCompare(right.tag));
  const headerLength = 12 + tables.length * 16;
  const total = headerLength + tables.reduce((sum, table) => sum + table.length, 0);
  const bytes = new Uint8Array(total);
  bytes.set(signature, 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(4, tables.length);
  let offset = headerLength;
  tables.forEach((table, index) => {
    const record = 12 + index * 16;
    for (let char = 0; char < 4; char += 1) {
      bytes[record + char] = table.tag.charCodeAt(char);
    }
    view.setUint32(record + 8, offset);
    view.setUint32(record + 12, table.length);
    if (table.tag === "head") {
      view.setUint16(offset + 18, unitsPerEm);
    } else if (table.tag === "OS/2") {
      view.setInt16(offset + 74, winAscent);
      view.setInt16(offset + 76, winDescent);
    } else if (table.tag === "hhea") {
      view.setInt16(offset + 4, 900);
      view.setInt16(offset + 6, -100);
    }
    offset += table.length;
  });
  return bytes;
}

test("imported font ids are content-derived UUIDv8 and validated as TTF/OTF", () => {
  const bytes = buildFont();
  const id = subtitleFontContentId(bytes);
  assert.match(id, /^custom-[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(isContentSubtitleFontId(id), true);
  assert.equal(subtitleFontContentId(bytes), id, "same file gives the same id everywhere");
  assert.notEqual(subtitleFontContentId(buildFont({ unitsPerEm: 2048 })), id);
  assert.equal(isSupportedSubtitleFont("My Font.ttf", bytes), true);
  assert.equal(isSupportedSubtitleFont("My Font.otf", buildFont({ signature: [79, 84, 84, 79] })), true);
  assert.equal(isSupportedSubtitleFont("My Font.woff", bytes), false);
  assert.equal(isSupportedSubtitleFont("My Font.ttf", buildFont({ signature: [1, 2, 3, 4] })), false);
  assert.equal(isSupportedSubtitleFont("My Font.ttf", bytes.slice(0, 20)), false);
});

test("the font line height uses OS/2 win metrics and falls back to hhea", () => {
  assert.equal(subtitleFontLineHeightEm(buildFont()), 1);
  assert.equal(subtitleFontLineHeightEm(buildFont({ unitsPerEm: 2048, winAscent: 1638, winDescent: 410 })), 1);
  assert.equal(subtitleFontLineHeightEm(buildFont({ useOs2: false })), 1);
  assert.equal(subtitleFontLineHeightEm(new Uint8Array(0)), null);
});

test("store imports, derives ids, keeps names and migrates legacy random ids", async () => {
  const store = SubtitleFontStore.get();
  await store.__resetForTests();
  storage.clear();
  const bytes = buildFont({ unitsPerEm: 2048, winAscent: 1800, winDescent: 248 });
  const id = subtitleFontContentId(bytes);
  const legacyId = "custom-11111111-2222-4333-8444-555555555555";
  storage.set(
    "subtitleFontsIndex",
    JSON.stringify([{ id: legacyId, name: "Legacy Font", legacyIds: [] }])
  );
  store.__putFontBytesForTests(legacyId, bytes);
  const fonts = await store.load();
  assert.equal(fonts.length, 1);
  assert.equal(fonts[0].id, id);
  assert.equal(fonts[0].name, "Legacy Font");
  assert.deepEqual(fonts[0].legacyIds, [legacyId]);
  assert.equal(store.currentId(legacyId), id);
  assert.equal(await store.lineHeightEm(id), 1);

  const imported = await store.importFont("Fancy.ttf", bytes);
  assert.equal(imported.id, id);
  await store.removeFont(id);
  assert.equal(store.list().length, 0);
});

test("custom ids are kept by appearance normalization and map to a CSS family", () => {
  const id = subtitleFontContentId(buildFont());
  assert.equal(normalizeSubtitleAppearance({ fontId: id }).fontId, id);
  assert.equal(normalizeSubtitleAppearance({ fontId: "custom-x" }).fontId, "default");
  assert.match(subtitleFontFamilyCss(id), /NuvioSubtitle-custom-/);
});

test("a subtitle font can be imported from an HTTP URL and rejects bad inputs", async () => {
  const originalFetch = globalThis.fetch;
  const store = SubtitleFontStore.get();
  await store.__resetForTests();
  storage.clear();
  const bytes = buildFont({ unitsPerEm: 2048, winAscent: 1700, winDescent: 348 });
  globalThis.fetch = async (url) => {
    if (String(url).includes("missing.ttf")) {
      return { ok: false, status: 404, headers: { get: () => null } };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: (name) => (name === "content-length" ? String(bytes.length) : null) },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    };
  };
  try {
    const font = await importSubtitleFontFromUrl("https://fonts.example/My%20Font.ttf");
    assert.equal(font.id, subtitleFontContentId(bytes));
    assert.equal(font.name, "My Font");
    await assert.rejects(
      () => importSubtitleFontFromUrl("https://fonts.example/missing.ttf"),
      /Font download failed/
    );
    await assert.rejects(
      () => importSubtitleFontFromUrl("https://fonts.example/font.woff"),
      /must end in \.ttf or \.otf/
    );
    await assert.rejects(() => importSubtitleFontFromUrl("ftp://fonts.example/font.ttf"), /Invalid/);
  } finally {
    globalThis.fetch = originalFetch;
    await store.__resetForTests();
  }
});
