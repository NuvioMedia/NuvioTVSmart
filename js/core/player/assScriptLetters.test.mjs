import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { brotliDecompressSync } from "node:zlib";
import { DEFAULT_FONT_LETTERS, findUncoveredLetters } from "./assScriptLetters.js";
import { createLetterLookup } from "./systemFonts.js";

const script = (...texts) =>
  [
    "[Script Info]",
    "Title: 日本語",
    "[V4+ Styles]",
    "Style: 標準,Arial,60",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...texts.map((text) => `Dialogue: 0,0:00:01.00,0:00:02.00,標準,名前,0,0,0,,${text}`)
  ].join("\n");

const lettersOf = (...texts) => String.fromCodePoint(...findUncoveredLetters(script(...texts)));

/** The cmap table of a WOFF2 file. It is stored as it is, only compressed. */
function readWoff2Cmap(file) {
  let at = 48;
  const readBase128 = () => {
    let value = 0;
    let byte;
    do {
      byte = file[at++];
      value = value * 128 + (byte & 127);
    } while (byte & 128);
    return value;
  };
  let offset = 0;
  let cmap = null;
  for (let left = file.readUInt16BE(12); left > 0; left -= 1) {
    const flags = file[at++];
    const tag = flags & 63;
    if (tag === 63) at += 4;
    let length = readBase128();
    // glyf (10) and loca (11) are the tables that WOFF2 transforms.
    if (tag === 10 || tag === 11 ? flags >> 6 === 0 : flags >> 6 !== 0) length = readBase128();
    if (tag === 0) cmap = [offset, offset + length];
    offset += length;
  }
  const data = brotliDecompressSync(file.subarray(at, at + file.readUInt32BE(20)));
  return new DataView(Uint8Array.from(data.subarray(...cmap)).buffer);
}

test("the letter table is the one of the packaged default font", async () => {
  const file = await readFile(
    new URL("../../../node_modules/jassub/dist/default.woff2", import.meta.url)
  );
  const hasLetter = createLetterLookup(readWoff2Cmap(file));
  const ranges = DEFAULT_FONT_LETTERS.split(" ").map((range) =>
    range.split("-").map((value) => Number.parseInt(value, 16))
  );
  const listed = (letter) =>
    ranges.some(([first, last = first]) => letter >= first && letter <= last);
  const different = [];
  for (let letter = 0x20; letter <= 0xffff; letter += 1) {
    if (listed(letter) !== hasLetter(letter)) different.push(letter.toString(16));
  }
  assert.deepEqual(different, []);
});

test("only visible text of Dialogue lines counts", () => {
  assert.equal(lettersOf("Zażółć gęślą jaźń", "Съешь ещё №5 ♪", "{\\fn標準}Hello{note: 漢}"), "");
  assert.equal(lettersOf("日本", "a{\\i1}本☆"), "日本☆");
  assert.equal(findUncoveredLetters(`${script("Hi")}\nComment: 0,0,0,x,,0,0,0,,日`).size, 0);
  assert.equal(findUncoveredLetters(script("日").replace("Dialogue:", " Dialogue:")).size, 1);
  assert.equal(findUncoveredLetters(script("日").replace("Dialogue:", "dialogue:")).size, 0);
});

test("the text begins after the fields that the script declares", () => {
  const short = script("x")
    .replace("Layer, Start", "Start")
    .replace(/Dialogue.*/, "Dialogue: 0:00:01.00,0:00:02.00,D,,0,0,0,,日,本");
  assert.equal(String.fromCodePoint(...findUncoveredLetters(short)), "日本");
});

test("letters outside the basic plane are found and invisible ones are ignored", () => {
  assert.equal(lettersOf("😀"), "😀");
  assert.equal(lettersOf("\u200b\u202a\ufe0f\u00ad\u3000\u{e0100}a\tb"), "");
});
