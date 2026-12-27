import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import { test } from "node:test";

import { localMediaEmbeddedSubtitleRepository } from "../js/data/repository/localMediaEmbeddedSubtitleRepository.js";
import { Platform } from "../js/platform/index.js";
import { TizenEngineFsService } from "../js/platform/tizen/tizenEngineFsService.js";

const require = createRequire(import.meta.url);
const reader = require("../services/webos/src/bitmapSubtitles.js");

function element(id, payload) {
  const idBytes = Buffer.from(id.length % 2 ? `0${id}` : id, "hex");
  const size = Buffer.alloc(8);
  size.writeUInt32BE(payload.length, 4);
  size[0] = 0x01;
  return Buffer.concat([idBytes, size, payload]);
}

function uint(id, value) {
  const data = Buffer.alloc(4);
  data.writeUInt32BE(value);
  return element(id, data);
}

const join = (id, ...children) => element(id, Buffer.concat(children));

// Each line is an ASS block followed by `gap` bytes of the video track.
// `durations` says where they are stored: in the "block", the "index" or both.
// `positions` tells whether the index has the exact position of each line.
function buildMkv(lines, gap, durations = ["block"], positions = true) {
  const video = join("a3", Buffer.from([0x81, 0, 0, 0]), Buffer.alloc(gap));
  const timecode = uint("e7", 0);
  const parts = [timecode];
  let offset = timecode.length;
  const cues = lines.map(({ timeMs, text, durationMs = 1000 }, index) => {
    // Only read when the index has no exact position; 16 bits hold 32 seconds.
    const blockTime = Buffer.alloc(2);
    blockTime.writeInt16BE(timeMs <= 32767 ? timeMs : 0);
    const block = join(
      "a0",
      element(
        "a1",
        Buffer.concat([
          Buffer.from([0x82]),
          blockTime,
          Buffer.from([0]),
          Buffer.from(`${index},0,Default,,0,0,0,,${text}`)
        ])
      ),
      ...(durations.includes("block") ? [uint("9b", durationMs)] : [])
    );
    parts.push(block, video);
    const relativePosition = offset;
    offset += block.length + video.length;
    return { timeMs, relativePosition, durationMs };
  });
  const cluster = join("1f43b675", ...parts);
  const seekHead = (cuesPosition) =>
    join(
      "114d9b74",
      join("4dbb", element("53ab", Buffer.from("1c53bb6b", "hex")), uint("53ac", cuesPosition))
    );
  const headerWith = (cuesPosition) =>
    Buffer.concat([
      seekHead(cuesPosition),
      join("1549a966", uint("2ad7b1", 1000000)),
      join(
        "1654ae6b",
        join(
          "ae",
          uint("d7", 2),
          uint("83", 0x11),
          element("86", Buffer.from("S_TEXT/ASS")),
          element("63a2", Buffer.from("[Script Info]\nScriptType: v4.00+\n"))
        )
      )
    ]);
  const header = headerWith(headerWith(0).length);
  const index = (clusterPosition) =>
    join(
      "1c53bb6b",
      ...cues.map((cue) =>
        join(
          "bb",
          uint("b3", cue.timeMs),
          join(
            "b7",
            uint("f7", 2),
            uint("f1", clusterPosition),
            ...(positions ? [uint("f0", cue.relativePosition)] : []),
            ...(durations.includes("index") ? [uint("b2", cue.durationMs)] : [])
          )
        )
      )
    );
  // Every integer has a fixed width, so the index size does not change.
  const cuesElement = index(header.length + index(0).length);
  return Buffer.concat([
    element("1a45dfa3", Buffer.alloc(0)),
    join("18538067", header, cuesElement, cluster)
  ]);
}

async function readWindows(file, starts) {
  const ranges = [];
  const server = http.createServer((request, response) => {
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(request.headers.range);
    const start = Number(from);
    const end = Math.min(Number(to), file.length - 1);
    ranges.push(end - start + 1);
    response.writeHead(206, { "Content-Range": `bytes ${start}-${end}/${file.length}` });
    response.end(file.slice(start, end + 1));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/video.mkv`;
    await reader.prepareBitmapSubtitleSource({ url });
    const windows = [];
    for (const startSeconds of starts) {
      ranges.length = 0;
      const result = await reader
        .getEmbeddedTextSubtitleWindow({
          url,
          trackOrdinal: 0,
          startSeconds,
          endSeconds: startSeconds + 120
        })
        .catch((error) => error);
      windows.push({ result, ranges: ranges.slice() });
    }
    return windows;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const readWindow = async (file, startSeconds = 0) => (await readWindows(file, [startSeconds]))[0];

const makeLines = (count, textLength) =>
  Array.from({ length: count }, (_, index) => ({
    timeMs: 1000 + index * 10,
    text: `line${index}-${"x".repeat(textLength)}`
  }));

const drawnLines = (result) =>
  result.assBody.match(/^Dialogue:.*$/gm).map((line) => /line\d+-x*$/.exec(line)[0]);

test("neighbouring ASS lines share one range request", async () => {
  const lines = makeLines(1500, 100);
  const { result, ranges } = await readWindow(buildMkv(lines, 200));

  assert.deepEqual(
    drawnLines(result),
    lines.map((line) => line.text)
  );
  assert.ok(ranges.length < 30, `${ranges.length} requests for ${lines.length} lines`);
});

test("distant and probe-crossing ASS lines are still read completely", async () => {
  for (const [textLength, gap] of [
    [100, 70 * 1024],
    [20 * 1024, 10],
    [70 * 1024, 10]
  ]) {
    const lines = makeLines(5, textLength);
    const { result } = await readWindow(buildMkv(lines, gap));
    assert.deepEqual(
      drawnLines(result),
      lines.map((line) => line.text)
    );
  }
});

test("a part keeps every line that is still on screen when it begins", async () => {
  const lines = [
    { timeMs: 170000, durationMs: 9000, text: "line0-" },
    { timeMs: 175000, durationMs: 10000, text: "line1-" },
    { timeMs: 175000, durationMs: 10000, text: "line2-" },
    { timeMs: 176000, durationMs: 9000, text: "line3-" },
    { timeMs: 177000, durationMs: 1000, text: "line4-" },
    { timeMs: 180000, durationMs: 1000, text: "line5-" }
  ];
  const visible = ["line1-", "line2-", "line3-", "line5-"];
  for (const durations of [["block"], ["index"], ["block", "index"]]) {
    // The gap makes every downloaded line cost one request.
    const { result, ranges } = await readWindow(buildMkv(lines, 70 * 1024, durations), 180);
    assert.deepEqual(drawnLines(result), visible, durations.join("+"));
    const expected = durations.includes("index") ? visible.length : lines.length;
    assert.equal(ranges.length, expected, `${durations.join("+")}: requests`);
  }
});

test("a line longer than 30 seconds keeps its own end time in every part", async () => {
  const lines = [
    { timeMs: 10000, durationMs: 200000, text: "line0-" },
    { timeMs: 20000, durationMs: 40000, text: "line1-" },
    { timeMs: 181000, durationMs: 1000, text: "line2-" }
  ];
  const file = buildMkv(lines, 70 * 1024, ["block", "index"]);

  const first = await readWindow(file, 0);
  assert.match(first.result.assBody, /0:00:10\.00,0:03:30\.00,.*line0-/);
  assert.match(first.result.assBody, /0:00:20\.00,0:01:00\.00,.*line1-/);

  const later = await readWindow(file, 180);
  assert.deepEqual(drawnLines(later.result), ["line0-", "line2-"]);
  assert.match(later.result.assBody, /0:00:10\.00,0:03:30\.00,.*line0-/);
  assert.equal(later.ranges.length, 2);
});

test("a long line already read is kept when only its block has the duration", async () => {
  const lines = [
    { timeMs: 10000, durationMs: 200000, text: "line0-" },
    { timeMs: 20000, durationMs: 1000, text: "line1-" }
  ];
  for (const positions of [true, false]) {
    const file = buildMkv(lines, 70 * 1024, ["block"], positions);
    const [first, second, ended] = await readWindows(file, [0, 90, 270]);
    assert.deepEqual(drawnLines(first.result), ["line0-", "line1-"]);
    assert.deepEqual(drawnLines(second.result), ["line0-"], `positions: ${positions}`);
    assert.match(second.result.assBody, /0:00:10\.00,0:03:30\.00,.*line0-/);
    assert.doesNotMatch(ended.result.assBody, /Dialogue:/);
    assert.equal(ended.ranges.length, 0);
  }
});

test("a line with zero duration is never shown", async () => {
  const lines = [
    { timeMs: 20000, durationMs: 0, text: "line0-" },
    { timeMs: 25000, durationMs: 5000, text: "line1-" },
    { timeMs: 30000, durationMs: 0, text: "line2-" }
  ];
  for (const durations of [["block"], ["block", "index"]]) {
    for (const positions of [true, false]) {
      const { result } = await readWindow(buildMkv(lines, 10, durations, positions));
      assert.deepEqual(drawnLines(result), ["line1-"]);
      assert.equal(result.body.match(/line\d-/g).join(), "line1-");
    }
  }

  // A line without any duration still gets an estimated end.
  const untimed = await readWindow(buildMkv(lines, 10, []));
  assert.deepEqual(drawnLines(untimed.result), ["line0-", "line1-", "line2-"]);
});

test("a part over the size limit reports its own error code", async () => {
  const { result } = await readWindow(buildMkv(makeLines(3000, 300), 10));
  assert.match(result.code, /^TEXT_(ASS_)?WINDOW_TOO_LARGE$/);
});

test("the player receives the error code of the Tizen service", async (context) => {
  context.mock.method(Platform, "isTizen", () => true);
  context.mock.method(TizenEngineFsService, "ensureStarted", async () => ({ status: "success" }));
  context.mock.method(TizenEngineFsService, "getLocalBaseUrls", () => ["http://127.0.0.1:2710"]);
  context.mock.method(globalThis, "fetch", async () => ({
    ok: false,
    status: 422,
    json: async () => ({
      returnValue: false,
      errorCode: "TEXT_ASS_WINDOW_TOO_LARGE",
      errorText: "Embedded ASS subtitle window exceeded its safety limit"
    })
  }));

  await assert.rejects(
    localMediaEmbeddedSubtitleRepository.getWindow({
      url: "https://example.test/video.mkv",
      trackOrdinal: 0,
      startSeconds: 90,
      endSeconds: 210
    }),
    { code: "TEXT_ASS_WINDOW_TOO_LARGE" }
  );
});
