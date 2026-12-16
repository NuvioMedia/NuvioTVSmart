import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ||= {
  getItem: () => null,
  setItem() {},
  removeItem() {}
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { normalizeHttpHeaderEntries } = await import("./httpHeaderValidation.js");
const { buildWebOsPlaybackProxyUrl } = await import("../../platform/webos/webosPlaybackProxy.js");
const { PlayerController } = await import("./playerController.js");
const { buildTizenPlaybackProxyUrl } = await import("../../platform/tizen/tizenPlaybackProxy.js");

test("non-ASCII header names and values are dropped and Referer/Origin URLs are normalized", () => {
  const entries = normalizeHttpHeaderEntries(
    {
      "X-Good": "ascii\tvalue",
      "X-Bäd": "value",
      "X-NonAscii": "café",
      "X-CRLF": "a\r\nb",
      Referer: "https://example.com/café?q=1",
      Origin: "https://exämple.com",
      "Bad Url": "https://example.com"
    },
    new Set(["host"])
  );
  assert.deepEqual(entries, [
    ["X-Good", "ascii\tvalue"],
    ["Referer", "https://example.com/caf%C3%A9?q=1"],
    ["Origin", "https://xn--exmple-cua.com/"]
  ]);
  assert.deepEqual(
    normalizeHttpHeaderEntries({ Referer: "not a url café", "X-A": "é" }),
    []
  );
});

test("webOS and Tizen proxy URLs forward only valid ASCII headers with normalized Referer", () => {
  const headers = {
    Referer: "https://example.com/café",
    "X-Bad": "non-ASCII-é",
    "Bad-Name-é": "ok",
    Range: "bytes=0-1",
    Connection: "keep-alive"
  };
  const forwardedHeaders = (proxyUrl) => {
    const decoded = decodeURIComponent(new URL(proxyUrl).pathname);
    const options = decoded.slice(decoded.indexOf("/proxy/") + 7).split("/movie.m3u8")[0];
    return new URLSearchParams(options).getAll("h");
  };
  const webos = buildWebOsPlaybackProxyUrl(
    "http://127.0.0.1:2710",
    "https://cdn.example/movie.m3u8",
    headers
  );
  assert.match(webos, /^http:\/\/127\.0\.0\.1:2710\/proxy\//);
  assert.deepEqual(forwardedHeaders(webos), ["Referer:https://example.com/caf%C3%A9"]);

  const tizen = buildTizenPlaybackProxyUrl(
    "http://127.0.0.1:2711",
    "https://cdn.example/movie.m3u8",
    headers
  );
  assert.match(tizen, /^http:\/\/127\.0\.0\.1:2711\/proxy\//);
  assert.deepEqual(forwardedHeaders(tizen), ["Referer:https://example.com/caf%C3%A9"]);
});

test("PlayerController.normalizePlaybackHeaders keeps valid ASCII headers and normalizes Referer", () => {
  const headers = PlayerController.normalizePlaybackHeaders({
    Referer: "https://example.com/café",
    "X-Bad": "café",
    "Bad-Name-é": "ok",
    Range: "bytes=0-1",
    "Accept-Language": "it-IT"
  });
  assert.deepEqual(headers, {
    Referer: "https://example.com/caf%C3%A9",
    "Accept-Language": "it-IT"
  });
});
