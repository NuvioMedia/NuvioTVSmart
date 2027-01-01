import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

async function loadModuleFactory(relPath, factoryName, internals = {}) {
  const raw = await readFile(new URL(relPath, import.meta.url), "utf8");
  const stripped = raw
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    internals,
    Promise,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON
  });
  context.globalThis = context;
  vm.runInContext(`${stripped}\nglobalThis.__factory = ${factoryName};`, context);
  return context.__factory();
}

test("restartTrailerAutoplayTimer consumes trailerHandoff even when trailerAutoplay is false", async () => {
  const playCalls = [];
  const api = await loadModuleFactory(
    "./metaDetailsScreenMethods-17-capture-detail-focus.js",
    "createMetaDetailsScreenMethods17",
    {
      PlayerSettingsStore: { get: () => ({ trailerAutoplay: false, trailerDelaySeconds: 7 }) },
      buildYoutubeEmbedUrl: (id) => `https://youtube.example/embed/${id}`
    }
  );

  const screen = Object.assign(Object.create(api), {
    isTrailerPlaying: false,
    params: {},
    pendingEpisodeSelection: false,
    pendingMovieSelection: false,
    shouldSuppressTrailerAutoplay: () => false,
    trailerSource: {
      kind: "youtube",
      ytId: "addon-id",
      embedUrl: "https://youtube.example/embed/addon-id"
    },
    trailerHandoff: {
      ytId: "tmdb-id",
      url: "https://cdn.example/trailer.mp4",
      currentTime: 18.5,
      muted: false
    },
    playTrailer(opts) {
      playCalls.push(opts);
    }
  });

  screen.restartTrailerAutoplayTimer();

  assert.equal(playCalls.length, 1);
  assert.deepEqual(
    { ...playCalls[0] },
    {
      muted: false,
      restart: true,
      initiatedByUser: false,
      preserveSource: true,
      startAtSeconds: 18.5
    }
  );
  assert.equal(screen.trailerHandoff, null);
  assert.equal(screen.trailerSource.kind, "video");
  assert.equal(screen.trailerSource.url, "https://cdn.example/trailer.mp4");
  assert.equal(screen.trailerAutoplayTimer, undefined);
});

test("restartTrailerAutoplayTimer does not schedule idle autoplay without handoff when trailerAutoplay is false", async () => {
  const playCalls = [];
  const api = await loadModuleFactory(
    "./metaDetailsScreenMethods-17-capture-detail-focus.js",
    "createMetaDetailsScreenMethods17",
    {
      PlayerSettingsStore: { get: () => ({ trailerAutoplay: false, trailerDelaySeconds: 7 }) },
      buildYoutubeEmbedUrl: (id) => `https://youtube.example/embed/${id}`
    }
  );

  const screen = Object.assign(Object.create(api), {
    isTrailerPlaying: false,
    params: {},
    pendingEpisodeSelection: false,
    pendingMovieSelection: false,
    shouldSuppressTrailerAutoplay: () => false,
    trailerSource: {
      kind: "youtube",
      ytId: "tmdb-id",
      embedUrl: "https://youtube.example/embed/tmdb-id"
    },
    trailerHandoff: null,
    playTrailer(opts) {
      playCalls.push(opts);
    }
  });

  screen.restartTrailerAutoplayTimer();

  assert.equal(playCalls.length, 0);
  assert.equal(screen.trailerAutoplayTimer, undefined);
});

test("restartTrailerAutoplayTimer adopts YouTube-only handoff even when addon ytId differs", async () => {
  const playCalls = [];
  const api = await loadModuleFactory(
    "./metaDetailsScreenMethods-17-capture-detail-focus.js",
    "createMetaDetailsScreenMethods17",
    {
      PlayerSettingsStore: { get: () => ({ trailerAutoplay: false, trailerDelaySeconds: 7 }) },
      buildYoutubeEmbedUrl: (id) => `https://youtube.example/embed/${id}`
    }
  );

  const screen = Object.assign(Object.create(api), {
    isTrailerPlaying: false,
    params: {},
    pendingEpisodeSelection: false,
    pendingMovieSelection: false,
    shouldSuppressTrailerAutoplay: () => false,
    trailerSource: {
      kind: "youtube",
      ytId: "addon-yt",
      embedUrl: "https://youtube.example/embed/addon-yt"
    },
    trailerHandoff: {
      ytId: "tmdb-yt",
      currentTime: 12,
      muted: true
    },
    playTrailer(opts) {
      playCalls.push(opts);
    }
  });

  screen.restartTrailerAutoplayTimer();

  assert.equal(playCalls.length, 1);
  assert.equal(playCalls[0].muted, true);
  assert.equal(playCalls[0].startAtSeconds, 12);
  assert.equal(screen.trailerSource.kind, "youtube");
  assert.equal(screen.trailerSource.ytId, "tmdb-yt");
  assert.equal(screen.trailerSource.embedUrl, "https://youtube.example/embed/tmdb-yt");
});

test("playNextTrailerCandidate falls through ranked candidates without retrying one twice", async () => {
  const playCalls = [];
  const api = await loadModuleFactory(
    "./metaDetailsScreenMethods-19-toggle-active-trailer-playback.js",
    "createMetaDetailsScreenMethods19",
    {
      PlayerSettingsStore: {
        get: () => ({ trailerSubtitles: true, subtitleStyle: { preferredLanguage: "it" } })
      },
      buildYoutubeEmbedUrl: (id) => `https://youtube.example/embed/${id}`,
      resolveTrailerItems: () => [{ ytId: "first" }, { ytId: "second" }, { ytId: "third" }]
    }
  );
  const screen = Object.assign(Object.create(api), {
    trailerSource: {
      kind: "youtube",
      ytId: "first",
      candidates: ["second", "third"]
    },
    trailerMuted: true,
    trailerPlaybackMode: "manual",
    playTrailer(options) {
      playCalls.push(options);
    }
  });

  assert.equal(screen.playNextTrailerCandidate(), true);
  assert.equal(screen.trailerSource.ytId, "second");
  assert.deepEqual(Array.from(screen.trailerSource.candidates), ["third"]);
  assert.deepEqual(Array.from(screen.trailerSource.tried), ["first"]);
  assert.deepEqual(
    { ...playCalls[0] },
    {
      muted: true,
      restart: true,
      initiatedByUser: true,
      preserveSource: true,
      preserveFocusRestore: true
    }
  );

  // Exhausted queue plus a metadata pool that only has ids already tried.
  screen.trailerSource = {
    kind: "youtube",
    ytId: "third",
    candidates: [],
    tried: ["first", "second"]
  };
  assert.equal(screen.playNextTrailerCandidate(), false);
  assert.equal(playCalls.length, 1);

  // A shared trailer opened straight from the rail has no queue: the detail
  // metadata still provides the next ranked id.
  screen.trailerSource = { kind: "youtube", ytId: "first", candidates: [] };
  assert.equal(screen.playNextTrailerCandidate(), true);
  assert.equal(screen.trailerSource.ytId, "second");
  assert.equal(playCalls.length, 2);
});

test("refreshTrailerSource restarts autoplay timer even when DOM markup does not change", async () => {
  const api = await loadModuleFactory(
    "./metaDetailsScreenMethods-06-enrich-meta.js",
    "createMetaDetailsScreenMethods06",
    {}
  );
  let restarted = 0;
  const screen = Object.assign(Object.create(api), {
    detailLoadToken: 1,
    isTrailerPlaying: false,
    trailerAutoplayTimer: null,
    trailerSource: { kind: "youtube", ytId: "addon-yt" },
    meta: { id: "tt123" },
    async resolvePreferredTrailerSource() {
      return { kind: "youtube", ytId: "tmdb-yt" };
    },
    updateRenderedDetailSections() {
      // Simulate early return when rendered HTML did not change.
    },
    restartTrailerAutoplayTimer() {
      restarted += 1;
    }
  });

  await screen.refreshTrailerSource(screen.meta, 1);

  assert.equal(screen.trailerSource.ytId, "tmdb-yt");
  assert.equal(restarted, 1);
});

test("attachTrailerVideoSource forwards startTime to dash.js initialize and hls.js startPosition", async () => {
  const dashCalls = [];
  const hlsConfigs = [];

  const raw = await readFile(
    new URL("../../../core/media/trailerVideoSource.js", import.meta.url),
    "utf8"
  );
  const stripped = raw.replace(/^import [^;]+;\r?\n/gm, "").replace(/^export /gm, "");

  const context = vm.createContext({
    console,
    URL,
    WeakMap,
    Promise,
    Number,
    String,
    Platform: { isWebOS: () => false },
    loadStreamingLibs: async () => {},
    dashJsEngine: {
      isSupported: () => true,
      createPlayer: () => ({
        initialize: (...args) => dashCalls.push(args),
        destroy: () => {}
      })
    },
    hlsJsEngine: {
      isSupported: () => true,
      getConstructor: () => ({
        Events: { ERROR: "error", MANIFEST_PARSED: "parsed", MEDIA_ATTACHED: "attached" }
      }),
      create: (cfg) => {
        hlsConfigs.push(cfg);
        return { on: () => {}, attachMedia: () => {}, loadSource: () => {}, destroy: () => {} };
      }
    }
  });
  context.globalThis = context;
  vm.runInContext(
    `${stripped}\nglobalThis.attachTrailerVideoSource = attachTrailerVideoSource;`,
    context
  );

  const mockVideo = { isConnected: true, setAttribute: () => {} };
  context.attachTrailerVideoSource(mockVideo, "https://cdn.example/manifest.mpd", {
    startTime: 24.5
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(dashCalls.length, 1);
  assert.equal(dashCalls[0][3], 24.5);

  const mockVideoHls = { isConnected: true, setAttribute: () => {} };
  context.attachTrailerVideoSource(mockVideoHls, "https://cdn.example/master.m3u8", {
    startTime: 19
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(hlsConfigs.length, 1);
  assert.equal(hlsConfigs[0].startPosition, 19);
});

test("bindTrailerVideoEvents defers reveal and unmute until seeked reaches pending handoff timestamp", async () => {
  const api = await loadModuleFactory(
    "./metaDetailsScreenMethods-18-stop-trailer-progress-timer.js",
    "createMetaDetailsScreenMethods18",
    {}
  );
  const listeners = new Map();
  const mockVideo = {
    paused: false,
    isConnected: true,
    seeking: true,
    currentTime: 0,
    muted: true,
    removeAttribute() {},
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(fn);
    }
  };

  let readyCount = 0;
  const screen = Object.assign(Object.create(api), {
    isTrailerPlaying: true,
    trailerPlaybackMode: "autoplay",
    trailerVisualReady: false,
    trailerMuted: false,
    trailerPendingRevealSeekSeconds: 20,
    trailerMediaListeners: [],
    detachTrailerMediaListeners() {},
    markTrailerVisualReady() {
      this.trailerVisualReady = true;
      readyCount += 1;
    },
    updateTrailerOverlay() {}
  });

  screen.bindTrailerVideoEvents(mockVideo);

  // Trigger playing at t=0 while seeking=true -> must defer reveal & unmute.
  for (const fn of listeners.get("playing") || []) fn();
  assert.equal(readyCount, 0);
  assert.equal(mockVideo.muted, true);

  // Complete seek to t=20 -> must reveal & unmute.
  mockVideo.seeking = false;
  mockVideo.currentTime = 20;
  for (const fn of listeners.get("seeked") || []) fn();
  assert.equal(readyCount, 1);
  assert.equal(mockVideo.muted, false);
  assert.equal(screen.trailerPendingRevealSeekSeconds, 0);
});

test("trailer cards localize the generic type and keep the provider name and other types", async () => {
  const source = await readFile(
    new URL("./metaDetailsScreenHelpers-06-build-youtube-embed-url.js", import.meta.url),
    "utf8"
  );
  const body = source.slice(
    source.indexOf("export function resolveTrailerItems"),
    source.indexOf("export function stripTraktSpoilerMarkup")
  );
  const items = vm.runInNewContext(body.replace("export ", "") + "\nresolveTrailerItems()", {
    I18n: { t: () => "Bande-annonce" },
    collectTrailerEntries: () => [
      { type: " TRAILER " },
      { name: "Official", type: "Trailer" },
      { type: "Teaser" }
    ]
  });
  assert.equal(items[0].name, "Bande-annonce");
  assert.equal(items[1].name, "Official");
  assert.equal(items[1].type, "Bande-annonce");
  assert.equal(items[2].name, "Teaser");
});
