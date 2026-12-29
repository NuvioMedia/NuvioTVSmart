import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlayerControllerMethods15 } from "../core/player/playerControllerMethods-15-set-playback-rate.js";
import { createPlayerControllerMethods16 } from "../core/player/playerControllerMethods-16-set-web-os-embedded-subtitle-track.js";
import { getLatestAppUpdate } from "../core/update/appUpdateService.js";
import { fetchVidaaRead, hasVidaaRuntime, VidaaPlaybackProxy } from "./vidaa/companion.js";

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

test("no update is offered while releases carry no VIDAA package", async () => {
  const update = await getLatestAppUpdate({
    currentVersion: "1.0.0",
    platform: "vidaa",
    fetchImpl: () => assert.fail("the release was requested")
  });
  assert.equal(update, null);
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
