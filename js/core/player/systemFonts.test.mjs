import assert from "node:assert/strict";
import test from "node:test";
import { chooseFonts, createLetterLookup, withDefaultFamily } from "./systemFonts.js";

const u16 = (value) => [(value >> 8) & 255, value & 255];
const u32 = (value) => [...u16(value >>> 16), ...u16(value & 0xffff)];

/** One cmap subtable: format 4 for the basic plane, format 12 for all letters. */
function buildCmap(ranges, format) {
  const header = [...u16(0), ...u16(1), ...u16(3), ...u16(format === 12 ? 10 : 1), ...u32(12)];
  if (format === 12) {
    const groups = ranges.flatMap(([first, last]) => [...u32(first), ...u32(last), ...u32(7)]);
    const size = 16 + groups.length;
    return [
      ...header,
      ...u16(12),
      ...u16(0),
      ...u32(size),
      ...u32(0),
      ...u32(ranges.length)
    ].concat(groups);
  }
  // A third value in a range is a letter that the font lists with glyph 0. Such a
  // range names its glyphs one by one, after the table of offsets.
  const segments = [...ranges, [0xffff, 0xffff]];
  const glyphs = [];
  const offsets = segments.map(([first, last, without], index) => {
    if (without === undefined) return 0;
    const offset = (segments.length - index + glyphs.length) * 2;
    for (let letter = first; letter <= last; letter += 1) glyphs.push(letter === without ? 0 : 9);
    return offset;
  });
  return [
    ...header,
    ...[4, 16 + segments.length * 8 + glyphs.length * 2, 0, segments.length * 2, 0, 0, 0].flatMap(
      u16
    ),
    ...segments.flatMap(([, last]) => u16(last)),
    ...u16(0),
    ...segments.flatMap(([first]) => u16(first)),
    // The delta makes glyph 0 of the last segment, which every font must have.
    ...segments.flatMap(([first]) => u16(first === 0xffff ? 1 : 0)),
    ...offsets.flatMap(u16),
    ...glyphs.flatMap(u16)
  ];
}

function buildFont({
  ranges,
  format = 4,
  weight = 400,
  italic = false,
  glyphs = 100,
  extra = [],
  cmapLength
}) {
  const style = new Array(64).fill(0);
  style.splice(4, 2, ...u16(weight));
  style.splice(62, 2, ...u16(italic ? 1 : 64));
  const tables = {
    "OS/2": style,
    cmap: buildCmap(ranges, format).slice(0, cmapLength),
    maxp: [...u32(0x00010000), ...u16(glyphs)],
    name: [0, 0, 0, 0, 0, 6]
  };
  for (const tag of extra) tables[tag] = [0, 0, 0, 0];
  const tags = Object.keys(tables);
  let offset = 12 + tags.length * 16;
  const directory = [];
  const body = [];
  for (const tag of tags) {
    const data = tables[tag];
    directory.push(...[...tag].map((letter) => letter.charCodeAt(0)));
    directory.push(...u32(0), ...u32(offset), ...u32(data.length));
    body.push(...data, ...new Array((4 - (data.length % 4)) % 4).fill(0));
    offset = 12 + tags.length * 16 + body.length;
  }
  return Uint8Array.from([
    ...u32(0x00010000),
    ...u16(tags.length),
    ...[0, 0, 0, 0, 0, 0],
    ...directory,
    ...body
  ]);
}

/** Loads the module again, because it reads the font directories only once. */
async function loadWithFiles(files, { closed = [], fallback = {} } = {}) {
  const directories = { "/usr/share/fonts": files, "/usr/share/fallback_fonts": fallback };
  globalThis.tizen = {
    filesystem: {
      listDirectory(path, onSuccess, onError) {
        if (!directories[path]) onError(new Error("NotFoundError"));
        else onSuccess(Object.keys(directories[path]));
      },
      openFile(path) {
        const name = path.split("/").pop();
        const bytes = directories[path.slice(0, -name.length - 1)][name];
        if (!bytes) throw new Error("NotFoundError");
        let position = 0;
        return {
          seek: (offset) => (position = offset),
          readData(length) {
            const data = bytes.slice(position, position + length);
            position += data.length;
            return data;
          },
          close: () => closed.push(path)
        };
      }
    }
  };
  const module = await import(`./systemFonts.js?case=${Math.random()}`);
  return module.createSystemFonts();
}

const letters = (text) => new Set([...text].map((letter) => letter.codePointAt(0)));
const KANA = [0x3040, 0x30ff];
const HANGUL = [0xac00, 0xd7a3];

test("cmap formats 4 and 12 find exactly their letters", () => {
  for (const format of [4, 12]) {
    const ranges = [[0x41, 0x5a], KANA];
    const hasLetter = createLetterLookup(
      new DataView(Uint8Array.from(buildCmap(ranges, format)).buffer)
    );
    for (const letter of [0x41, 0x5a, 0x3040, 0x30ff]) assert.equal(hasLetter(letter), true);
    for (const letter of [0x40, 0x5b, 0x303f, 0x3100, 0x1f600]) {
      assert.equal(hasLetter(letter), false, `format ${format}: ${letter.toString(16)}`);
    }
  }
});

test("a letter that a font lists without a glyph is missing", () => {
  const hasLetter = createLetterLookup(
    new DataView(
      Uint8Array.from(
        buildCmap(
          [
            [0x41, 0x43],
            [0x61, 0x65, 0x63]
          ],
          4
        )
      ).buffer
    )
  );
  for (const letter of [0x41, 0x61, 0x62, 0x64, 0x65]) assert.equal(hasLetter(letter), true);
  assert.equal(hasLetter(0x63), false);
});

test("a regular weight wins, then the font with most letters, then the smallest one", () => {
  const font = (path, covered, weightDistance, glyphCount) => ({
    path,
    weightDistance,
    glyphCount,
    hasLetter: (letter) => letters(covered).has(letter)
  });
  const fonts = [
    font("heavy", "あい한", 200, 100),
    font("large", "あい", 0, 9000),
    font("small", "あい", 50, 3000),
    font("korean", "한", 0, 3000)
  ];
  const pathsFor = (text) => chooseFonts(fonts, letters(text))?.map(({ path }) => path);
  assert.deepEqual(pathsFor("あい"), ["small"]);
  assert.deepEqual(pathsFor("あい한"), ["small", "korean"]);
  assert.equal(pathsFor("あx"), undefined);
});

test("skips fonts that libass cannot use and gives the chosen one the default family", async () => {
  const closed = [];
  const loadSystemFonts = await loadWithFiles(
    {
      "Italic.ttf": buildFont({ ranges: [KANA], italic: true }),
      "Emoji.ttf": buildFont({ ranges: [KANA], extra: ["CBDT"] }),
      "Broken.ttf": Uint8Array.from([1, 2, 3]),
      "Cut.ttf": buildFont({ ranges: [KANA], format: 12, cmapLength: 28 }),
      "Japanese.otf": buildFont({ ranges: [KANA], format: 12 }),
      "readme.txt": Uint8Array.from([1])
    },
    { closed, fallback: null }
  );
  const [file, ...others] = await loadSystemFonts(letters("あ"));
  assert.equal(others.length, 0);
  assert.equal(new TextDecoder("utf-16be").decode(file.slice(-30)), "Liberation Sans");
  assert.match(closed.at(-1), /Japanese\.otf$/);
  assert.equal(closed.filter((path) => path.endsWith("Broken.ttf")).length, 1);
  assert.equal(closed.filter((path) => path.endsWith("readme.txt")).length, 0);
});

test("the weight in a file name wins over the one inside", async () => {
  const closed = [];
  const font = (glyphs) => buildFont({ ranges: [KANA], glyphs });
  const loadSystemFonts = await loadWithFiles(
    { "Kana-200.ttf": font(10), "Kana-400.ttf": font(30), "Kana-600.ttf": font(20) },
    { closed }
  );
  assert.equal((await loadSystemFonts(letters("あ"))).length, 1);
  assert.match(closed.at(-1), /Kana-400/);
});

test("a worker gets every font once", async () => {
  const loadSystemFonts = await loadWithFiles({
    "Japanese.ttf": buildFont({ ranges: [KANA] }),
    "Korean.ttf": buildFont({ ranges: [HANGUL] })
  });
  assert.equal((await loadSystemFonts(letters("あ"))).length, 1);
  assert.equal((await loadSystemFonts(letters("いう"))).length, 0);
  assert.equal((await loadSystemFonts(letters("あ한"))).length, 1);
  assert.equal(await loadSystemFonts(letters("あ☃")), null);
});

test("uses the second directory, and fonts that could not be read are asked for again", async () => {
  const { warn } = console;
  console.warn = () => {};
  try {
    const files = { "Japanese.ttf": buildFont({ ranges: [KANA] }) };
    const korean = buildFont({ ranges: [HANGUL] });
    const fallback = { "Korean.ttf": korean };
    const loadSystemFonts = await loadWithFiles(files, { fallback });
    assert.equal((await loadSystemFonts(new Set())).length, 0);
    // Reads the index.
    assert.equal(await loadSystemFonts(letters("☃")), null);
    delete fallback["Korean.ttf"];
    assert.equal(await loadSystemFonts(letters("あ한")), null);
    fallback["Korean.ttf"] = korean;
    assert.equal((await loadSystemFonts(letters("あ"))).length, 1);
    assert.equal((await loadSystemFonts(letters("あ한"))).length, 1);
  } finally {
    console.warn = warn;
  }
});

test("a font that arrives too late does not count as loaded", async () => {
  const closed = [];
  // Two pieces, with a pause between them.
  const font = new Uint8Array(140000);
  font.set(buildFont({ ranges: [KANA] }));
  const loadSystemFonts = await loadWithFiles({ "Japanese.ttf": font }, { closed });
  let pieces = 0;
  assert.equal(await loadSystemFonts(letters("あ"), () => (pieces += 1) < 2), null);
  assert.equal(pieces, 3);
  assert.equal(closed.length, 2);
  // Given up while the last piece was read.
  pieces = 0;
  assert.equal(await loadSystemFonts(letters("あ"), () => (pieces += 1) < 3), null);
  assert.equal((await loadSystemFonts(letters("あ"))).length, 1);
});

test("a worker gets 20 MB of fonts at most", async () => {
  const { warn } = console;
  console.warn = () => {};
  try {
    const large = (ranges, megabytes) => {
      const file = new Uint8Array(megabytes * 1024 * 1024);
      file.set(buildFont({ ranges: [ranges] }));
      return file;
    };
    const loadSystemFonts = await loadWithFiles({
      "Japanese.ttf": large(KANA, 11),
      "Korean.ttf": large(HANGUL, 10),
      "Thai.ttf": large([0x0e00, 0x0e7f], 8)
    });
    // Not the files themselves: a failed comparison would print them.
    const count = async (text) => (await loadSystemFonts(letters(text)))?.length;
    assert.equal(await count("あ한"), undefined);
    assert.equal(await count("あ"), 1);
    assert.equal(await count("한"), undefined);
    assert.equal(await count("ก"), 1);
  } finally {
    console.warn = warn;
  }
});

test("resolves to null when the app may not read the fonts, as in the store version", async () => {
  const { warn } = console;
  console.warn = () => {};
  try {
    const loadSystemFonts = await loadWithFiles({});
    delete globalThis.tizen;
    assert.equal(await loadSystemFonts(letters("あ")), null);
    assert.deepEqual(await loadSystemFonts(new Set()), []);
  } finally {
    console.warn = warn;
  }
});

test("renaming only changes the name table", () => {
  const font = buildFont({ ranges: [KANA] });
  const nameEntry = 12 + 3 * 16;
  const renamed = withDefaultFamily(font, nameEntry);
  const view = new DataView(renamed.buffer);
  assert.equal(view.getUint32(nameEntry + 8), font.length);
  assert.equal(view.getUint32(nameEntry + 12), renamed.length - font.length);
  const changed = [...font.keys()].filter((index) => renamed[index] !== font[index]);
  assert.ok(changed.every((index) => index >= nameEntry + 8 && index < nameEntry + 16));
});
