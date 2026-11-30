import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

import { fetchMp4Chapters, parseMp4MoovChapters } from "../js/data/repository/mp4Chapters.js";

function u16(value) {
  return [value >> 8, value & 0xff];
}
function u32(value) {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}
function u64(value) {
  const high = Math.floor(value / 0x100000000);
  return [...u32(high), ...u32(value >>> 0)];
}
function ascii(text) {
  return [...String(text)].map((char) => char.charCodeAt(0));
}
function box(type, payload = []) {
  return [...u32(8 + payload.length), ...ascii(type), ...payload];
}
function fullBox(type, versionFlags, payload = []) {
  return box(type, [...u32(versionFlags), ...payload]);
}
function bytes(value) {
  return new Uint8Array(value);
}
function sampleTitle(title) {
  const text = ascii(title);
  return [...u16(text.length), ...text];
}

function chapterTrackMoov({ chpl = false, referenced = true } = {}) {
  const samples = [...sampleTitle("Intro"), ...sampleTitle("Main")];
  const stts = fullBox("stts", 0, [...u32(1), ...u32(2), ...u32(1000)]);
  const stsc = fullBox("stsc", 0, [...u32(1), ...u32(1), ...u32(2), ...u32(1)]);
  const stsz = fullBox("stsz", 0, [...u32(0), ...u32(2), ...u32(7), ...u32(6)]);
  const stco = fullBox("stco", 0, [...u32(1), ...u32(1000)]);
  const stbl = box("stbl", [...stts, ...stsc, ...stsz, ...stco]);
  const minf = box("minf", stbl);
  const hdlr = fullBox("hdlr", 0, [...u32(0), ...ascii("text"), ...u32(0)]);
  const mdhd = fullBox("mdhd", 0, [
    ...u32(0),
    ...u32(0),
    ...u32(1000),
    ...u32(0),
    ...u16(0x55c4),
    ...u16(0)
  ]);
  const mdia = box("mdia", [...hdlr, ...mdhd, ...minf]);
  const trak = box("trak", [
    ...fullBox("tkhd", 0, [...u32(0), ...u32(0), ...u32(3), ...u32(0)]),
    ...mdia
  ]);
  const referringTrak = box("trak", [
    ...fullBox("tkhd", 0, [...u32(0), ...u32(0), ...u32(1), ...u32(0)]),
    ...box("tref", [...box("chap", [...u32(3)])])
  ]);
  let udta = [];
  if (chpl) {
    udta = box(
      "udta",
      fullBox("chpl", 0, [...u32(0), 1, ...u64(100_000_000), 7, ...ascii("Opening")])
    );
  }
  return {
    moov: bytes([...udta, ...(referenced ? referringTrak : []), ...trak]),
    samples
  };
}

test("an unreferenced subtitle track is never read as chapters", async () => {
  const { moov } = chapterTrackMoov({ referenced: false });
  let reads = 0;
  const chapters = await parseMp4MoovChapters(moov, {
    readSample: () => {
      reads += 1;
      return bytes(sampleTitle("Dialogue line"));
    }
  });
  assert.deepEqual(chapters, []);
  assert.equal(reads, 0);
});

test("a chapter track referenced through tref/chap is read", async () => {
  const { moov, samples } = chapterTrackMoov();
  const offsets = [];
  const chapters = await parseMp4MoovChapters(moov, {
    readSample: (offset, size) => {
      offsets.push(offset);
      const start = offset - 1000;
      return bytes(samples.slice(start, start + size));
    }
  });
  assert.deepEqual(offsets, [1000, 1007]);
  assert.deepEqual(chapters, [
    { startMs: 0, title: "Intro" },
    { startMs: 1000, title: "Main" }
  ]);
});

test("a Nero chpl list wins over the chapter track", async () => {
  const { moov } = chapterTrackMoov({ chpl: true });
  const chapters = await parseMp4MoovChapters(moov, { readSample: () => null });
  assert.deepEqual(chapters, [{ startMs: 10000, title: "Opening" }]);
});

function serveWholeBody(file) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "Content-Length": file.length });
    response.end(Buffer.from(file));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}/movie.mp4`,
        close: () => server.close()
      });
    });
  });
}

const ftyp = box("ftyp", [...ascii("isom"), ...new Array(20).fill(0)]);

test("a source that ignores Range still yields the chpl chapters", async () => {
  const { moov } = chapterTrackMoov({ chpl: true });
  const file = bytes([...ftyp, ...box("moov", [...moov]), ...box("mdat", new Array(64).fill(0))]);
  const { url, close } = await serveWholeBody(file);
  try {
    assert.deepEqual(await fetchMp4Chapters(url), [{ startMs: 10000, title: "Opening" }]);
  } finally {
    close();
  }
});

test("a source that ignores Range reads chapter-track samples at their offsets", async () => {
  const { moov, samples } = chapterTrackMoov();
  const head = [...ftyp, ...box("moov", [...moov])];
  assert.ok(head.length < 1000);
  const padding = box("free", new Array(1000 - head.length - 8).fill(0));
  const file = bytes([...head, ...padding, ...samples]);
  const { url, close } = await serveWholeBody(file);
  try {
    assert.deepEqual(await fetchMp4Chapters(url), [
      { startMs: 0, title: "Intro" },
      { startMs: 1000, title: "Main" }
    ]);
  } finally {
    close();
  }
});
