import assert from "node:assert/strict";
import test from "node:test";

const { attachTrailerVideoSource, detachTrailerVideoSource, resolveTrailerManifestKind } =
  await import("../js/core/media/trailerVideoSource.js");

function makeVideo() {
  return {
    isConnected: true,
    src: "",
    played: 0,
    loadCalls: 0,
    errors: 0,
    dispatchEvent(event) {
      if (event.type === "error") {
        this.errors += 1;
      }
    },
    setAttribute(name, value) {
      if (name === "src") {
        this.src = String(value);
      }
    },
    load() {
      this.loadCalls += 1;
    },
    play() {
      this.played += 1;
      return Promise.resolve();
    }
  };
}

function installHlsStub() {
  const instances = [];
  class FakeHls {
    static isSupported() {
      return true;
    }
    static Events = {
      ERROR: "hlsError",
      MANIFEST_PARSED: "hlsManifestParsed",
      MEDIA_ATTACHED: "hlsMediaAttached"
    };
    constructor(config) {
      this.config = config;
      this.handlers = new Map();
      this.sources = [];
      this.destroyed = false;
      instances.push(this);
    }
    on(event, handler) {
      this.handlers.set(event, handler);
    }
    attachMedia(video) {
      this.video = video;
      this.handlers.get(FakeHls.Events.MEDIA_ATTACHED)?.();
    }
    loadSource(url) {
      this.sources.push(url);
    }
    trigger(event, payload) {
      this.handlers.get(event)?.(event, payload);
    }
    destroy() {
      this.destroyed = true;
    }
  }
  globalThis.Hls = FakeHls;
  return instances;
}

function installDashStub() {
  const players = [];
  function MediaPlayer() {
    return {
      create() {
        const player = {
          initialized: null,
          destroyed: false,
          initialize(video, url, autoplay) {
            this.initialized = { video, url, autoplay };
          },
          destroy() {
            this.destroyed = true;
          }
        };
        players.push(player);
        return player;
      }
    };
  }
  globalThis.dashjs = { MediaPlayer };
  return players;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("manifest detection reads the URL path, not the query", () => {
  assert.equal(resolveTrailerManifestKind("https://cdn.example/master.m3u8?token=1"), "hls");
  assert.equal(resolveTrailerManifestKind("https://cdn.example/live.MPD#t=0"), "dash");
  assert.equal(resolveTrailerManifestKind("https://cdn.example/trailer.mp4?x=.m3u8"), "");
  assert.equal(resolveTrailerManifestKind(""), "");
});

test("progressive MP4 keeps the plain video source", async () => {
  const video = makeVideo();
  attachTrailerVideoSource(video, "https://cdn.example/trailer.mp4");
  assert.equal(video.src, "https://cdn.example/trailer.mp4");
  assert.equal(video.loadCalls, 1);
  detachTrailerVideoSource(video);
});

test("HLS URLs attach hls.js and destroy it on teardown", async () => {
  const instances = installHlsStub();
  try {
    const video = makeVideo();
    attachTrailerVideoSource(video, "https://cdn.example/master.m3u8?token=1");
    await flush();
    assert.equal(instances.length, 1);
    const hls = instances[0];
    assert.equal(hls.sources[0], "https://cdn.example/master.m3u8?token=1");
    hls.trigger("hlsManifestParsed");
    assert.ok(video.played > 0, "manifest playback starts on the element");
    detachTrailerVideoSource(video);
    assert.equal(hls.destroyed, true);
  } finally {
    delete globalThis.Hls;
  }
});

test("DASH URLs attach dashjs and destroy it on teardown", async () => {
  const players = installDashStub();
  try {
    const video = makeVideo();
    attachTrailerVideoSource(video, "https://cdn.example/manifest.mpd");
    await flush();
    assert.equal(players.length, 1);
    assert.deepEqual(players[0].initialized, {
      video,
      url: "https://cdn.example/manifest.mpd",
      autoplay: true
    });
    detachTrailerVideoSource(video);
    assert.equal(players[0].destroyed, true);
  } finally {
    delete globalThis.dashjs;
  }
});

test("an HLS trailer that cannot be played reaches the video as one error", async () => {
  const instances = installHlsStub();
  try {
    const video = makeVideo();
    attachTrailerVideoSource(video, "https://cdn.example/master.m3u8");
    await flush();
    instances[0].trigger("hlsError", { fatal: false });
    assert.equal(video.errors, 0);
    instances[0].trigger("hlsError", { fatal: true });
    instances[0].trigger("hlsError", { fatal: true });
    assert.equal(video.errors, 1);
    assert.equal(instances[0].destroyed, true);
  } finally {
    delete globalThis.Hls;
  }
});

test("a trailer that was torn down reports no late error", async () => {
  const instances = installHlsStub();
  try {
    const video = makeVideo();
    attachTrailerVideoSource(video, "https://cdn.example/master.m3u8");
    await flush();
    attachTrailerVideoSource(video, "https://cdn.example/trailer.mp4");
    instances[0].trigger("hlsError", { fatal: true });
    assert.equal(video.errors, 0);
  } finally {
    delete globalThis.Hls;
  }
});

test("teardown before the libraries finish never attaches a player", async () => {
  const instances = installHlsStub();
  try {
    const video = makeVideo();
    attachTrailerVideoSource(video, "https://cdn.example/master.m3u8");
    detachTrailerVideoSource(video);
    await flush();
    assert.equal(instances.length, 0);
  } finally {
    delete globalThis.Hls;
  }
});
