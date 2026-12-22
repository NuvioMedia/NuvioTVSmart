import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { Platform } = await import("../../platform/index.js");
const { PlayerController } = await import("./playerController.js");
const { WebOsPlaybackProxy, buildWebOsPlaybackProxyUrl } =
  await import("../../platform/webos/webosPlaybackProxy.js");
const { TizenPlaybackProxy } = await import("../../platform/tizen/tizenPlaybackProxy.js");
const { decodeInlineHlsPlaylist, isInlineHlsUrl, normalizeInlineHlsUrl } =
  await import("./inlineHlsPlaylist.js");
const { createPlayerScreenMethods06 } =
  await import("../../ui/screens/player/playerScreenMethods-06-handle-post-play-key.js");

const PLAYLIST = [
  "#EXTM3U",
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Città",URI="https://audio.example/it.m3u8?token=1&b=2"',
  '#EXT-X-STREAM-INF:BANDWIDTH=900000,AUDIO="a"',
  "https://video.example/4k.m3u8?token=x%2Fy"
].join("\n");
const inline = (meta = "application/vnd.apple.mpegurl") =>
  `data:${meta};base64,${Buffer.from(PLAYLIST).toString("base64")}`;
const HEADERS = { Referer: "https://embed.example/?a=1&d=2" };

const originals = {
  isTizen: Platform.isTizen,
  isWebOS: Platform.isWebOS,
  webos: WebOsPlaybackProxy.resolve,
  tizen: TizenPlaybackProxy.resolve
};
afterEach(() => {
  Platform.isTizen = originals.isTizen;
  Platform.isWebOS = originals.isWebOS;
  WebOsPlaybackProxy.resolve = originals.webos;
  TizenPlaybackProxy.resolve = originals.tizen;
});

function createController(played) {
  const controller = Object.create(PlayerController);
  return Object.assign(controller, {
    video: {
      canPlayType: () => "probably",
      pause() {},
      removeAttribute() {},
      load() {},
      querySelectorAll: () => [],
      addEventListener() {},
      dispatchEvent() {}
    },
    flushCurrentProgress: async () => {},
    startWebOsPlaybackKeepAlive() {},
    startWebOsServiceKeepAlive() {},
    stopWebOsServiceKeepAlive() {},
    stopWebOsPlaybackKeepAlive() {},
    syncPlaybackKeepAwake() {},
    clearWebOsTrackSelections() {},
    ensureAdaptiveLibrariesForSource: async () => {},
    canUseAvPlay: () => Platform.isTizen(),
    canUseHlsJs: () => true,
    teardownAdaptiveInstances() {},
    teardownAvPlay() {},
    resetNativeMediaState() {},
    startProgressSaving() {},
    playWithAvPlay: () => assert.fail("AVPlay cannot open an inline playlist"),
    applyNativeSource: () => assert.fail("the native player cannot open an inline playlist"),
    playWithHlsJs(url) {
      played.push(url);
      return true;
    }
  });
}

test("inline HLS: detected and decoded like Android TV", () => {
  assert.equal(decodeInlineHlsPlaylist(inline()), PLAYLIST);
  assert.equal(
    decodeInlineHlsPlaylist(inline("application/octet-stream;name=stream.m3u8-inline")),
    PLAYLIST
  );
  assert.equal(decodeInlineHlsPlaylist(inline().replace(/=+$/, "%3D")), PLAYLIST);
  assert.equal(
    decodeInlineHlsPlaylist(`data:application/x-mpegurl,%EF%BB%BF${encodeURIComponent(PLAYLIST)}`),
    PLAYLIST
  );
  assert.equal(decodeInlineHlsPlaylist("data:application/x-mpegurl;base64,AAAA%ZZ"), null);
  // DualSync's form: hierarchical URL, bare CR after the header and a "#.m3u8" hint.
  const dualSync = PLAYLIST.replace("#EXTM3U\n", "#EXTM3U\r");
  const url = `data://application/m3u8/;base64,${Buffer.from(dualSync).toString("base64")}#.m3u8`;
  assert.equal(decodeInlineHlsPlaylist(url), dualSync);
  assert.equal(decodeInlineHlsPlaylist(normalizeInlineHlsUrl(url)), PLAYLIST);
  assert.equal(isInlineHlsUrl("data:image/png;base64,iVBOR"), false);
  assert.equal(isInlineHlsUrl("https://cdn.example/a.m3u8?x=data:mpegurl,"), false);
});

test("inline HLS: a release filename does not hide the playlist type", () => {
  const type = createPlayerScreenMethods06().resolvePlaybackMediaSourceType({
    url: inline(),
    behaviorHints: { filename: "Movie.2160p.mkv" }
  });
  assert.equal(type, "application/vnd.apple.mpegurl");
});

for (const platform of ["webOS", "Tizen"]) {
  const proxy = platform === "webOS" ? WebOsPlaybackProxy : TizenPlaybackProxy;

  test(`inline HLS: ${platform} plays it with hls.js and proxies every entry`, async () => {
    Platform.isWebOS = () => platform === "webOS";
    Platform.isTizen = () => platform === "Tizen";
    const base = "http://127.0.0.1:2710";
    proxy.resolve = async (url, headers) => ({
      status: "success",
      proxied: true,
      baseUrl: base,
      headerNames: Object.keys(headers),
      url: buildWebOsPlaybackProxyUrl(base, url, headers)
    });
    const played = [];
    const controller = createController(played);
    await controller.play(inline(), { requestHeaders: HEADERS });

    const lines = decodeInlineHlsPlaylist(played[0]).split("\n");
    assert.equal(
      lines[1].match(/URI="([^"]+)"/)[1],
      buildWebOsPlaybackProxyUrl(base, "https://audio.example/it.m3u8?token=1&b=2", HEADERS)
    );
    assert.equal(
      lines[3],
      buildWebOsPlaybackProxyUrl(base, "https://video.example/4k.m3u8?token=x%2Fy", HEADERS)
    );
    assert.match(lines[1], /NAME="Città"/);
    assert.equal(controller.getAlternativePlaybackEngine(inline()), null);
  });

  test(`inline HLS: ${platform} plays it directly when no headers are declared`, async () => {
    Platform.isWebOS = () => platform === "webOS";
    Platform.isTizen = () => platform === "Tizen";
    const played = [];
    await createController(played).play(inline(), {});
    assert.deepEqual(played, [normalizeInlineHlsUrl(inline())]);
  });
}

test("inline HLS: Tizen reports an unavailable proxy instead of falling back to AVPlay", async () => {
  Platform.isWebOS = () => false;
  Platform.isTizen = () => true;
  TizenPlaybackProxy.resolve = async (url) => ({ status: "unavailable", proxied: false, url });
  await assert.rejects(
    createController([]).play(inline(), { requestHeaders: { "User-Agent": "x" } }),
    /proxy unavailable/
  );
});
