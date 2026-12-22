import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import querystring from "node:querystring";
import { test } from "node:test";
import url from "node:url";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const {
  buildTizenMediaRuntimeSource
} = require("../services/tizen/runtime/tizen-media-runtime-patch.cjs");

async function createParser(now = Date.now) {
  class FakeDate extends Date {
    static now() {
      return now();
    }
  }
  const source = buildTizenMediaRuntimeSource(
    await readFile(new URL("../services/tizen/runtime/media-http.cjs", import.meta.url), "utf8"),
    "media-http.cjs"
  );
  const start = source.indexOf("var nuvioLivePlaylists");
  const end = source.indexOf("}})}", start) + 4;
  const context = vm.createContext({
    url,
    querystring,
    Date: FakeDate,
    stream: require("node:stream"),
    cfgOpts: { Destination: "d", DestinationHeader: "h", ResponseHeader: "r" }
  });
  const urlJoin = 'function urlJoin(segments){return segments.join("/").replace(/\\/+/g,"/")}';
  const parser = vm.runInContext(`${urlJoin}${source.slice(start, end)};getParserStream`, context);
  return async (key, text) => {
    const stream = parser(
      "/proxy/d=https%3A%2F%2Flive.example",
      url.parse("https://live.example/tv/a.m3u8"),
      key
    );
    const chunks = [];
    stream.on("data", (chunk) => chunks.push(String(chunk)));
    const done = new Promise((resolve, reject) => stream.on("end", resolve).on("error", reject));
    stream.end(text);
    await done;
    return chunks
      .join("")
      .split("\n")
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => line.split("/").slice(-2).join("/"));
  };
}

const playlist = (sequence, signature, count = 3) =>
  `#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${sequence}\n${Array.from({ length: count }, (_, i) => `#EXTINF:10,\n/${signature}/${sequence + i}.ts\n`).join("")}`;

test("a live segment keeps its first address when the server signs it again (#2340)", async () => {
  const parse = await createParser();
  assert.deepEqual(await parse("a", playlist(10, "s1")), ["s1/10.ts", "s1/11.ts", "s1/12.ts"]);
  assert.deepEqual(await parse("a", playlist(11, "s2")), ["s1/11.ts", "s1/12.ts", "s2/13.ts"]);
  assert.deepEqual(
    await parse("b", playlist(11, "s3")),
    ["s3/11.ts", "s3/12.ts", "s3/13.ts"],
    "other playbacks are separate"
  );
});

test("two servers answering the same address in turn are not mixed (#2340)", async () => {
  let now = 1_000_000;
  const parse = await createParser(() => now);
  await parse("a", playlist(4139, "s1"));
  const kept = ["s1/4139.ts", "s1/4140.ts", "s1/4141.ts"];
  now += 6000;
  assert.deepEqual(await parse("a", playlist(2395, "other")), kept, "lower numbering");
  assert.deepEqual(await parse("a", playlist(9000, "other")), kept, "higher numbering");
  now += 6000;
  assert.deepEqual(await parse("a", playlist(4140, "s2")), [
    "s1/4140.ts",
    "s1/4141.ts",
    "s2/4142.ts"
  ]);
  now += 31000;
  assert.deepEqual(
    await parse("a", playlist(1, "new")),
    ["new/1.ts", "new/2.ts", "new/3.ts"],
    "a server that is gone is replaced"
  );
});

test("a playlist without a media sequence is left alone", async () => {
  const parse = await createParser();
  assert.deepEqual(await parse("a", "#EXTM3U\n#EXTINF:10,\n/s1/a.ts\n"), ["s1/a.ts"]);
  assert.deepEqual(await parse("a", "#EXTM3U\n#EXTINF:10,\n/s2/b.ts\n"), ["s2/b.ts"]);
});

test("a live position before the live window is reported as behind it (#2340)", async () => {
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const { createPlayerControllerMethods01 } =
    await import("../js/core/player/playerControllerMethods-01-is-expected-play-interruption.js");
  const check = (seconds, live, range) =>
    createPlayerControllerMethods01().isAvPlayBehindLiveWindow.call({
      isUsingAvPlay: () => true,
      isLivePlaybackItemType: () => live,
      avplayCurrentTimeMs: seconds * 1000,
      getAvPlay: () => ({ getStreamingProperty: () => range })
    });
  assert.equal(check(69.5, true, "80000|138880"), true);
  assert.equal(check(90, true, "80000|138880"), false);
  assert.equal(check(69.5, false, "80000|138880"), false, "VOD is never behind a live window");
  assert.equal(check(69.5, true, ""), false);
});
