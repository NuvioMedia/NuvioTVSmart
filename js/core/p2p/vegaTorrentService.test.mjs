import assert from "node:assert/strict";
import test from "node:test";

globalThis.__NUVIO_PLATFORM__ = "vega";
const { buildMagnet, selectTorrentFile } = await import("./vegaTorrentService.js");

const files = [
  { index: 0, path: "Show/Show.S01E01.mkv", size: 100 },
  { index: 1, path: "Show/Show.S01E02.mkv", size: 300 },
  { index: 2, path: "Show/Show.S01E02.srt", size: 1 }
];
const pick = (request) =>
  selectTorrentFile(files, {
    fileIdx: null,
    filename: "",
    season: null,
    episode: null,
    ...request
  });

test("an explicit index wins over the episode", () => {
  assert.equal(pick({ fileIdx: 0, season: 1, episode: 2 }), 0);
});

test("without an index the file name and then the episode decide", () => {
  assert.equal(pick({ filename: "Show.S01E01.mkv" }), 0);
  assert.equal(pick({ season: 1, episode: 2 }), 1);
  assert.equal(pick({ season: 1, episode: 9 }), -1);
});

test("an index outside the torrent is ignored", () => {
  assert.equal(pick({ fileIdx: 7, season: 1, episode: 1 }), 0);
});

test("the magnet carries each tracker once", () => {
  const magnet = buildMagnet("a".repeat(40), ["udp://one:1", "udp://one:1"]);
  assert.ok(magnet.startsWith(`magnet:?xt=urn:btih:${"a".repeat(40)}&tr=`));
  assert.equal(magnet.split(encodeURIComponent("udp://one:1")).length, 2);
});
