import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlayerControllerMethods15 } from "../core/player/playerControllerMethods-15-set-playback-rate.js";
import { createPlayerControllerMethods16 } from "../core/player/playerControllerMethods-16-set-web-os-embedded-subtitle-track.js";
import { getLatestAppUpdate, parseVidaaPackage } from "../core/update/appUpdateService.js";
import {
  fetchVidaaRead,
  fetchViaVidaaDebridProxy,
  hasVidaaRuntime,
  requestVidaaService,
  VidaaPlaybackProxy
} from "./vidaa/companion.js";
import { DebridApi } from "../data/remote/api/debridApi.js";

const origin = "http://127.0.0.1:8810";
function runtime(t, answer) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.__NUVIO_PLATFORM__ = "vidaa";
  globalThis.__NUVIO_VIDAA_SESSION__ = "a".repeat(64);
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: { hostname: "127.0.0.1", origin }
  });
  globalThis.fetch = async (url, init) => {
    if (url !== "/_vidaa/rpc") throw new TypeError("Failed to fetch");
    calls.push(JSON.parse(init.body));
    return answer(calls.at(-1));
  };
  t.after(() => {
    globalThis.fetch = original;
    delete globalThis.location;
    delete globalThis.__NUVIO_PLATFORM__;
    delete globalThis.__NUVIO_VIDAA_SESSION__;
  });
  return calls;
}

function sessionFetch(t, { previous, next, alwaysStale = false }) {
  const origin = "http://127.0.0.1:8810";
  let reads = 0;
  let posts = 0;
  const originalFetch = globalThis.fetch;
  globalThis.__NUVIO_PLATFORM__ = "vidaa";
  globalThis.__NUVIO_VIDAA_SESSION__ = previous;
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: new URL(origin)
  });
  globalThis.fetch = async (url, init) => {
    if (url === "/") {
      reads++;
      const page = new Response(
        `<head><script>window.__NUVIO_VIDAA_SESSION__="${next}";window.__NUVIO_VIDAA_ENGINE__=true;</script>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
      Object.defineProperty(page, "url", { value: origin + "/" });
      return page;
    }
    assert.equal(url, "/_vidaa/rpc");
    posts++;
    if (alwaysStale || init.headers["X-Nuvio-Session"] === previous) {
      return Response.json(
        {
          returnValue: false,
          errorCode: "VIDAA_SESSION_EXPIRED",
          errorText: "VIDAA session expired"
        },
        { status: 403 }
      );
    }
    assert.equal(init.headers["X-Nuvio-Session"], next);
    return Response.json({ returnValue: true, diagnostics: true });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.location;
    delete globalThis.__NUVIO_PLATFORM__;
    delete globalThis.__NUVIO_VIDAA_SESSION__;
  });
  return {
    reads: () => reads,
    posts: () => posts
  };
}

test("concurrent stale VIDAA sessions share one token refresh and one retry each", async (t) => {
  const previous = "a".repeat(64);
  const next = "b".repeat(64);
  const mock = sessionFetch(t, { previous, next });
  const results = await Promise.all(
    Array.from({ length: 8 }, () => requestVidaaService({ method: "diagnostics" }))
  );
  assert.equal(results.length, 8);
  assert.equal(globalThis.__NUVIO_VIDAA_SESSION__, next);
  assert.equal(mock.reads(), 1);
  assert.equal(mock.posts(), 16);
});

test("VIDAA RPC retries at most once and never replays empty or malformed responses", async (t) => {
  runtime(t, () => Response.json({ returnValue: true }));
  for (const [status, body] of [
    [403, ""],
    [502, ""],
    [200, "{"],
    [200, "null"],
    [200, "[]"]
  ]) {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response(body, { status });
    };
    await assert.rejects(requestVidaaService({ method: "diagnostics" }), (error) => {
      return (
        error.status === status &&
        error.errorCode === `VIDAA_HTTP_${status}` &&
        !(error instanceof SyntaxError) &&
        /empty response|invalid JSON/.test(error.message)
      );
    });
    assert.equal(calls, 1);
  }

  const previous = "c".repeat(64);
  const next = "d".repeat(64);
  const mock = sessionFetch(t, { previous, next, alwaysStale: true });
  await assert.rejects(requestVidaaService({ method: "diagnostics" }), /VIDAA session expired/);
  assert.equal(mock.reads(), 1);
  assert.equal(mock.posts(), 2);
});

test("a stream the local service refuses still opens directly", async (t) => {
  runtime(t, () => Response.json({ returnValue: false, errorText: "refused" }, { status: 400 }));
  assert.equal(hasVidaaRuntime(), true);
  const url = "https://media.example/live.m3u8";
  const result = await VidaaPlaybackProxy.resolve(url);
  assert.deepEqual([result.status, result.url, result.proxied], ["unavailable", url, false]);
  assert.equal(VidaaPlaybackProxy.requiresProxy(origin + "/media/a.m3u8"), false);
  assert.equal(VidaaPlaybackProxy.requiresProxy("https://media.example/a.mkv"), false);
});

test("a read blocked by the browser goes through the service, a write or a cut answer does not", async (t) => {
  let truncated = false;
  const calls = runtime(t, () =>
    Response.json({ status: 200, headers: {}, bodyBase64: btoa("subtitle"), truncated })
  );
  const response = await fetchVidaaRead("https://subs.example/a.srt", {
    headers: { Referer: "https://site.example/" }
  });
  assert.equal(await response.text(), "subtitle");
  assert.equal(calls[0].parameters.headers.referer, "https://site.example/");
  await assert.rejects(fetchVidaaRead("https://subs.example/a", { method: "POST" }), TypeError);
  assert.equal(calls.length, 1);
  truncated = true;
  await assert.rejects(fetchVidaaRead("https://subs.example/a.srt", {}), TypeError);
});

test("TorBox requests from VIDAA go through the local service with the form and auth headers", async (t) => {
  const calls = runtime(t, (request) =>
    Response.json({
      status: 200,
      statusText: "OK",
      headers: { "content-type": "application/json" },
      bodyBase64: btoa(JSON.stringify({ success: true, data: { torrent_id: 7 } }))
    })
  );
  const result = await DebridApi.torboxCreateTorrent("api-key", "magnet:?xt=urn:btih:abc");
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, { success: true, data: { torrent_id: 7 } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "pluginFetch");
  const parameters = calls[0].parameters;
  assert.equal(parameters.url, "https://api.torbox.app/v1/api/torrents/createtorrent");
  assert.equal(parameters.method, "POST");
  assert.equal(parameters.headers.Authorization, "Bearer api-key");
  assert.match(parameters.headers["Content-Type"], /^multipart\/form-data; boundary=/);
  assert.equal(parameters.bodyKind, "base64");
  const decoded = Buffer.from(parameters.bodyBase64, "base64").toString("utf8");
  assert.match(decoded, /name="magnet"/);
  assert.match(decoded, /magnet:\?xt=urn:btih:abc/);
  assert.equal(await fetchViaVidaaDebridProxy("https://example.com/v1/api", {}), null);
  assert.equal(calls.length, 1);
});

test("VIDAA offers the update notice only for an uploaded, verified package", async () => {
  const hash = "ab".repeat(32);
  const release = (assets) => ({ tag_name: "1.9.0", assets });
  const asset = {
    name: "NuvioTV-VIDAA-1.9.0.zip",
    browser_download_url:
      "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/1.9.0/NuvioTV-VIDAA-1.9.0.zip",
    state: "uploaded",
    size: 123456,
    digest: `sha256:${hash}`
  };
  const check = (assets, currentVersion = "1.8.0", tag = "1.9.0") => {
    const response = { ...release(assets), tag_name: tag };
    return getLatestAppUpdate({
      currentVersion,
      platform: "vidaa",
      fetchImpl: async () => ({ ok: true, json: async () => response })
    });
  };
  assert.equal(parseVidaaPackage({ assets: [asset] }, "1.9.0").sha256, hash);
  assert.equal(parseVidaaPackage({ assets: [asset] }, "1.8.0"), null);
  assert.equal(parseVidaaPackage({ assets: [{ ...asset, digest: null }] }, "1.9.0"), null);
  assert.equal(
    parseVidaaPackage(
      { assets: [{ ...asset, browser_download_url: "https://example.com/a.zip" }] },
      "1.9.0"
    ),
    null
  );
  assert.equal(parseVidaaPackage({ assets: [{ ...asset, state: "starter" }] }, "1.9.0"), null);

  assert.equal(await check([]), null);
  assert.equal(await check([{ ...asset, digest: null }]), null);
  const update = await check([asset]);
  assert.equal(update.tag, "1.9.0");
  assert.equal(update.vidaaPackage.url, asset.browser_download_url);
  assert.equal(update.vidaaPackage.sha256, hash);
  assert.equal(update.vidaaPackage.size, 123456);
  assert.equal(await check([asset], "1.9.0"), null);
});

test("an embedded subtitle can be chosen, the page draws it", async (t) => {
  runtime(t, () => assert.fail("no service call is needed"));
  const player = {
    video: {},
    ...createPlayerControllerMethods15(),
    ...createPlayerControllerMethods16()
  };
  assert.equal(player.setWebOsEmbeddedSubtitleTrack(3, 1), true);
  assert.equal(player.selectedWebOsEmbeddedSubtitleTrackIndex, 1);
  assert.equal(await player.setWebOsEmbeddedSubtitleNativeVisibility(false, 1), true);
  assert.equal(player.setWebOsEmbeddedSubtitleTrack(-1), true);
  assert.equal(player.selectedWebOsEmbeddedSubtitleTrackIndex, -1);
});
