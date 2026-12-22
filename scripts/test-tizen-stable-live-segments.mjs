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

async function createParser() {
  const source = buildTizenMediaRuntimeSource(
    await readFile(new URL("../services/tizen/runtime/media-http.cjs", import.meta.url), "utf8"),
    "media-http.cjs"
  );
  const start = source.indexOf("var nuvioLivePlaylists");
  const end = source.indexOf("}})}", start) + 4;
  const context = vm.createContext({
    url,
    querystring,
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
  assert.deepEqual(
    await parse("a", playlist(1, "s4")),
    ["s4/1.ts", "s4/2.ts", "s4/3.ts"],
    "restarted numbering is not mixed"
  );
});

test("a playlist without a media sequence is left alone", async () => {
  const parse = await createParser();
  assert.deepEqual(await parse("a", "#EXTM3U\n#EXTINF:10,\n/s1/a.ts\n"), ["s1/a.ts"]);
  assert.deepEqual(await parse("a", "#EXTM3U\n#EXTINF:10,\n/s2/b.ts\n"), ["s2/b.ts"]);
});
