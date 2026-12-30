import assert from "node:assert/strict";
import { test } from "node:test";
import { XboxBridge } from "./xboxBridge.js";
import { installXboxVideoElement } from "./xboxVideoElement.js";
import { clearXboxNativeFetchOriginsForTests, installXboxFetch } from "./xboxFetch.js";

function installMockWebView(t) {
  const posted = [];
  const listeners = [];
  const classes = new Set();
  globalThis.chrome = {
    webview: {
      postMessage: (msg) => posted.push(msg),
      addEventListener: (name, fn) => {
        if (name === "message") listeners.push(fn);
      },
      removeEventListener: (name, fn) => {
        const idx = listeners.indexOf(fn);
        if (idx >= 0) listeners.splice(idx, 1);
      }
    }
  };
  globalThis.document = {
    documentElement: {
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c)
      }
    }
  };
  XboxBridge.resetForTests();
  XboxBridge.attach();

  t.after(() => {
    XboxBridge.resetForTests();
    clearXboxNativeFetchOriginsForTests();
    delete globalThis.chrome;
    delete globalThis.document;
  });

  const emitNative = (data) => {
    listeners.forEach((fn) => fn({ data }));
  };
  return { posted, classes, emitNative };
}

test("xboxVideoElement drives LibVLC pause, seek, resume, audio tracks, and subtitle tracks", async (t) => {
  const { posted, classes, emitNative } = installMockWebView(t);
  const video = new EventTarget();
  const events = [];
  for (const name of [
    "loadstart",
    "loadedmetadata",
    "playing",
    "pause",
    "seeking",
    "seeked",
    "ended",
    "error"
  ]) {
    video.addEventListener(name, () => events.push(name));
  }

  const cleanup = installXboxVideoElement(video);
  t.after(cleanup);

  video.loadNativeSource("https://debrid.example/movie.mkv", "video/x-matroska", {
    Authorization: "Bearer token"
  });
  const openMsg = posted.find((m) => m.type === "player.open");
  assert.ok(openMsg);
  assert.equal(openMsg.url, "https://debrid.example/movie.mkv");
  assert.equal(openMsg.headers.Authorization, "Bearer token");
  assert.equal(classes.has("xbox-native-video"), true);

  const playPromise = video.play();
  emitNative({ type: "player.duration", id: openMsg.id, duration: 7200 });
  emitNative({ type: "player.video", id: openMsg.id, width: 1920, height: 1080 });
  emitNative({ type: "player.ready", id: openMsg.id });
  await playPromise;

  assert.equal(video.duration, 7200);
  assert.equal(video.videoWidth, 1920);
  assert.equal(video.videoHeight, 1080);
  assert.equal(video.paused, false);

  // Resume / seek
  video.currentTime = 120;
  assert.equal(video.seeking, true);
  assert.equal(posted.at(-1).type, "player.seek");
  assert.equal(posted.at(-1).time, 120);
  emitNative({ type: "player.time", id: openMsg.id, time: 120.5, duration: 7200 });
  assert.equal(video.seeking, false);
  assert.ok(events.includes("seeked"));

  // Pause
  video.pause();
  assert.equal(video.paused, true);
  assert.equal(posted.at(-1).type, "player.pause");
  assert.equal(posted.at(-1).paused, true);

  // Tracks (audio + embedded subtitles)
  emitNative({
    type: "player.tracks",
    id: openMsg.id,
    audio: [
      { id: 1, name: "English", lang: "en", codec: "eac3", selected: true },
      { id: 2, name: "Italian", lang: "it", codec: "ac3", selected: false }
    ],
    subtitles: [
      { id: 10, name: "Italian", lang: "it", selected: false },
      { id: 11, name: "English", lang: "en", selected: false }
    ]
  });

  assert.equal(video.audioTracks.length, 2);
  video.audioTracks[1].enabled = true;
  assert.equal(video.audioTracks[0].enabled, false);
  assert.equal(posted.at(-1).type, "player.audioTrack");
  assert.equal(posted.at(-1).trackId, 2);

  assert.equal(video.textTracks.length, 2);
  video.textTracks[0].mode = "showing";
  assert.equal(posted.at(-1).type, "player.subtitleTrack");
  assert.equal(posted.at(-1).trackId, 10);

  video.textTracks[0].mode = "disabled";
  assert.equal(posted.at(-1).type, "player.subtitleTrack");
  assert.equal(posted.at(-1).trackId, -1);

  // Stop & cleanup transparency
  video.removeAttribute("src");
  assert.equal(posted.at(-1).type, "player.stop");
  assert.equal(classes.has("xbox-native-video"), false);
});

test("xboxFetch bypasses CORS via net.fetch and caches blocked origins", async (t) => {
  const { posted, emitNative } = installMockWebView(t);
  let browserCalls = 0;
  const fakeScope = {
    chrome: globalThis.chrome,
    location: { origin: "https://app.nuvio.local" },
    fetch: async (input) => {
      browserCalls += 1;
      const url = String(input);
      if (url.startsWith("https://app.nuvio.local/")) {
        return new Response("local-ok", { status: 200 });
      }
      throw new TypeError("CORS blocked");
    }
  };

  installXboxFetch(fakeScope);

  // Same-origin goes directly to browser fetch
  const localResp = await fakeScope.fetch("https://app.nuvio.local/res/i18n/en.json");
  assert.equal(await localResp.text(), "local-ok");
  assert.equal(browserCalls, 1);

  // External GET falls back to net.fetch and remembers origin
  const getPromise = fakeScope.fetch("https://api.real-debrid.com/rest/1.0/user");
  await new Promise((r) => setTimeout(r, 5));
  const req1 = posted.find((m) => m.type === "net.fetch");
  assert.ok(req1);
  emitNative({
    type: "response",
    requestId: req1.requestId,
    result: {
      status: 200,
      url: req1.url,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from('{"ok":true}', "utf8").toString("base64")
    }
  });
  const debridResp = await getPromise;
  assert.deepEqual(await debridResp.json(), { ok: true });
  assert.equal(browserCalls, 2);

  // Second GET to same blocked origin skips browser fetch directly
  const getPromise2 = fakeScope.fetch("https://api.real-debrid.com/rest/1.0/torrents");
  const req2 = posted.at(-1);
  assert.equal(req2.type, "net.fetch");
  emitNative({
    type: "response",
    requestId: req2.requestId,
    result: {
      status: 200,
      url: req2.url,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from("[]", "utf8").toString("base64")
    }
  });
  assert.deepEqual(await (await getPromise2).json(), []);
  assert.equal(browserCalls, 2);

  // POST always goes directly through net.fetch so writes never execute twice
  const postPromise = fakeScope.fetch("https://api.torbox.app/v1/api/torrents/createtorrent", {
    method: "POST",
    body: new URLSearchParams({ magnet: "magnet:?xt=urn:btih:123" })
  });
  const req3 = posted.at(-1);
  assert.equal(req3.method, "POST");
  assert.equal(req3.headers["content-type"], "application/x-www-form-urlencoded;charset=UTF-8");
  emitNative({
    type: "response",
    requestId: req3.requestId,
    result: {
      status: 200,
      url: req3.url,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from('{"success":true}', "utf8").toString("base64")
    }
  });
  assert.deepEqual(await (await postPromise).json(), { success: true });
  assert.equal(browserCalls, 2);
});
