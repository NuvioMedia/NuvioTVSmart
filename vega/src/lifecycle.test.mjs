import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

// Use the real session queue with a single decoder and no device dependencies.
const stubs = {
  "nuvio-engine-vega": "export const NuvioEngine = { resumePoint: () => 0 };",
  "@amazon-devices/react-native-w3cmedia": `
    export class VideoPlayer {
      paused = true; readyState = 3; currentTime = 0; duration = 1800;
      initialize() {}
      listeners = {};
      addEventListener(name, listener) { this.listeners[name] = listener; }
      emit(name) { this.listeners[name]?.(); }
      play() { this.paused = false; }
      pause() { this.paused = true; }
      surfaceHandle = "1";
      clearSurfaceHandle() { this.surfaceHandle = null; }
      deinitialize() { this.disposed = true; this.heldSurface = this.surfaceHandle; }
    }`,
  "./shaka": "export const getShaka = () => globalThis.__shakaFake;",
  "./videoCapabilities":
    "export class UnsupportedVideoCodec extends Error {}; export const missingHevcDecoder = () => false;",
  "./fileSource": `
    export class FileSource {
      constructor(video) {
        this.video = video;
        this.width = 1280;
        this.height = 720;
        this.canZoom = true;
        this.cropped = null;
        this.canMeasure = true;
        this.levels = [{ timeMs: 500, rms: 0.25 }];
        this.calls = [];
      }
      begin() { this.begun = true; }
      async open(audio, start, zoom = 100) {
        await globalThis.__opening?.();
        const time = start();
        this.calls.push(["open", audio, time, zoom]);
        this.cropped = zoom > 100 ? { codedWidth: 1112, codedHeight: 628 } : null;
        this.video.currentTime = time;
        return audio;
      }
      close() { this.calls.push(["close"]); }
      measure(...args) { this.calls.push(["measure", ...args]); }
      takeLevels() { const value = this.levels; this.levels = []; return value.length ? value : undefined; }
      canPlayAudio() { return true; }
      async selectAudio(index, time) {
        this.calls.push(["audio", index, time]);
        return !this.refusesAudio;
      }
      describeAudio() { return []; }
      seek(time) { this.calls.push(["seek", time]); this.video.currentTime = time; }
    }`
};
const { outputFiles } = await build({
  entryPoints: [new URL("nativePlayer.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "esm",
  plugins: [
    {
      name: "device",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(stubs, path) ? { path, namespace: "device" } : null
        );
        builder.onLoad({ filter: /.*/, namespace: "device" }, ({ path }) => ({
          contents: stubs[path]
        }));
      }
    }
  ]
});
const { NativePlayer } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

test("background releases the decoder and restores only the active source", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const player = new NativePlayer(
    () => {},
    () => {},
    () => {}
  );
  const open = (session) =>
    player.handle({ op: "open", session, url: "https://example.test/movie.mkv", rate: 1 });
  open(1);
  await player.queue;
  const first = player.session.video;
  first.currentTime = 86;
  player.session.audio = 2;
  player.session.play();
  player.suspend();
  player.suspend();
  await player.queue;
  assert.equal(first.disposed, true);
  assert.equal(first.heldSurface, null);
  player.resume();
  await player.queue;
  assert.equal(player.session.video.currentTime, 86);
  assert.equal(player.session.audio, 2);
  assert.equal(player.session.video.paused, false);
  player.session.pause();
  player.suspend();
  player.resume();
  await player.queue;
  assert.equal(player.session.video.paused, true);
  player.suspend();
  open(2);
  await player.queue;
  assert.equal(player.session.video, null);
  player.resume();
  await player.queue;
  assert.equal(player.session.video.currentTime, 0);
  player.suspend();
  player.handle({ op: "close", session: 2 });
  player.resume();
  await player.queue;
  assert.equal(player.session, null);
});

test("a seek asked while the file opens is applied and answered once it can play", async (t) => {
  const sent = [];
  const player = new NativePlayer(
    (_session, message) => sent.push(message),
    () => {},
    () => {}
  );
  t.after(() => player.close());
  player.handle({ op: "open", session: 1, url: "https://example.test/movie.mkv", rate: 1 });
  await player.queue;
  const { session } = player;
  const { video, file } = session;
  const seeked = () => sent.filter(({ event }) => event === "seeked").map(({ time }) => time);
  const canPlay = () => {
    video.readyState = 3;
    video.emit("canplay");
  };

  video.readyState = 0;
  player.handle({ op: "seek", session: 1, time: 600 });
  await player.queue;
  assert.equal(session.resumeAt, 600);
  canPlay();
  assert.deepEqual(file.calls.at(-1), ["seek", 600]);
  assert.equal(session.resumeAt, null);
  video.emit("seeked");
  assert.deepEqual(seeked(), [600]);

  // Already there, so the player has no seek of its own to report.
  video.readyState = 0;
  player.handle({ op: "seek", session: 1, time: 600 });
  await player.queue;
  const calls = file.calls.length;
  canPlay();
  assert.equal(file.calls.length, calls);
  assert.deepEqual(seeked(), [600, 600]);
});

test("zoom reopens a local file with cropped headers and sampling survives zoom and resume", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const sent = [];
  const scaling = [];
  const player = new NativePlayer(
    (_session, message) => sent.push(message),
    () => {},
    (mode) => scaling.push(mode)
  );
  player.handle({
    op: "open",
    session: 3,
    url: "https://example.test/movie.mkv",
    sampling: true,
    rate: 1
  });
  await player.queue;
  const first = player.session.file;
  assert.deepEqual(first.calls[0], ["open", -1, 0, 100]);
  assert.deepEqual(first.calls[1], ["measure", true, 0]);
  player.session.report("timeupdate");
  assert.equal(sent.at(-1).state.canMeasureAudio, true);

  player.session.video.currentTime = 42;
  player.handle({ op: "aspect", mode: "SLIGHT_ZOOM", session: 3 });
  await player.queue;
  const zoomed = player.session.file;
  assert.notEqual(zoomed, first);
  assert.ok(first.calls.some(([op]) => op === "close"));
  assert.deepEqual(zoomed.calls[0], ["open", -1, 42, 115]);
  assert.deepEqual(scaling.at(-1), "ORIGINAL");
  player.session.report("timeupdate");
  assert.equal(sent.at(-1).state.width, 1280);
  assert.equal(sent.at(-1).state.height, 720);
  assert.deepEqual(sent.at(-1).audioLevels, [{ timeMs: 500, rms: 0.25 }]);

  player.handle({ op: "meter", enable: false, session: 3 });
  assert.deepEqual(zoomed.calls.at(-1), ["measure", false]);

  player.suspend();
  player.resume();
  await player.queue;
  assert.equal(player.session.zoom, 115);
  assert.equal(player.session.sampling, false);
  const resumed = player.session.file;
  assert.deepEqual(resumed.calls[0], ["open", -1, 42, 115]);

  // Non-h264/hevc sources still fall back to the native scaling modes.
  resumed.canZoom = false;
  resumed.cropped = null;
  player.handle({ op: "aspect", mode: "CINEMA_ZOOM", session: 3 });
  await player.queue;
  assert.equal(player.session.file, resumed);
  assert.equal(scaling.at(-1), "CINEMA_ZOOM");
  player.handle({ op: "close", session: 3 });
  await player.queue;
});

test("the surface zoom keeps the decoder and paused position for every codec", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const calls = [];
  const modes = [];
  const player = new NativePlayer(
    () => {},
    () => {},
    (mode) => modes.push(mode),
    (zoom) => {
      calls.push(zoom);
      return true;
    }
  );
  player.handle({ op: "open", session: 8, url: "https://example.test/a.mkv", rate: 1 });
  await player.queue;
  const { video, file } = player.session;
  video.currentTime = 27;
  for (const canZoom of [true, false]) {
    file.canZoom = canZoom;
    for (const mode of ["SLIGHT_ZOOM", "CINEMA_ZOOM", "STRETCH", "ORIGINAL"]) {
      player.handle({ op: "aspect", session: 8, mode });
      await player.queue;
      assert.equal(player.session.video, video);
      assert.equal(player.session.file, file);
      assert.equal(video.paused, true);
      assert.equal(video.currentTime, 27);
    }
    assert.deepEqual(modes.slice(-4), ["ORIGINAL", "ORIGINAL", "STRETCH", "ORIGINAL"]);
  }
  assert.deepEqual(calls, [115, 133, 100, 115, 133, 100]);
  player.close();
  await player.queue;
});

test("zoom waits for a mounted surface, survives resume and ignores stale views", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let ready = false;
  const calls = [];
  const player = new NativePlayer(
    () => {},
    () => {},
    () => {},
    (zoom) => {
      if (!ready) return undefined;
      calls.push(zoom);
      return true;
    }
  );
  player.handle({ op: "open", session: 9, url: "https://example.test/b.mp4", rate: 1 });
  player.handle({ op: "aspect", session: 9, mode: "CINEMA_ZOOM" });
  await player.queue;
  assert.equal(player.session.zoom, 100);
  const old = player.session.video;
  ready = true;
  player.surfaceReady(old);
  await player.queue;
  player.suspend();
  player.resume();
  await player.queue;
  player.surfaceReady(old);
  player.surfaceReady(player.session.video);
  await player.queue;
  assert.deepEqual(calls, [133, 100, 133]);
  player.close();
  await player.queue;
  assert.deepEqual(calls, [133, 100, 133, 100]);
});

test("adaptive playback never needs file metadata and a rejected viewport restores before fill", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const calls = [];
  const modes = [];
  const player = new NativePlayer(
    () => {},
    () => {},
    (mode) => modes.push(mode),
    (zoom) => {
      calls.push(zoom);
      return zoom !== 133;
    }
  );
  player.handle({ op: "open", session: 10, url: "https://example.test/clip.mp4", rate: 1 });
  await player.queue;
  const session = player.session;
  session.file = null;
  session.adaptive = { destroy: async () => {} };
  session.play();
  for (const mode of ["SLIGHT_ZOOM", "CINEMA_ZOOM", "ORIGINAL"]) {
    player.handle({ op: "aspect", session: 10, mode });
    await player.queue;
  }
  assert.deepEqual(calls, [115, 133, 100]);
  assert.deepEqual(modes.slice(-3), ["ORIGINAL", "CINEMA_ZOOM", "ORIGINAL"]);
  assert.equal(session.video.paused, false);
  assert.equal(session.file, null);
  player.close();
  await player.queue;
});

test("adaptive HLS and DASH zoom only moves the viewport, keeping Shaka, variants and ABR untouched", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const events = [];
  class FakePlayer {
    constructor() {
      events.push("new");
    }
    addEventListener() {}
    getNetworkingEngine() {
      events.push("network");
      return { registerRequestFilter() {} };
    }
    configure(config) {
      events.push("configure");
      this.config = config;
    }
    async attach(video) {
      events.push("attach");
      this.video = video;
    }
    async load(url, _startTime, mimeType) {
      events.push("load");
      this.url = url;
      this.mimeType = mimeType;
    }
    getAudioTracks() {
      events.push("tracks");
      return [{ label: "Italiano", language: "it", codecs: "mp4a.40.2", active: true }];
    }
    selectAudioTrack() {
      events.push("selectAudio");
    }
    selectVariantTrack() {
      events.push("selectVariant");
    }
    async destroy() {
      events.push("destroy");
    }
  }
  const previous = globalThis.__shakaFake;
  globalThis.__shakaFake = {
    Player: FakePlayer,
    util: { Error: { Severity: { CRITICAL: 2 } } }
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.__shakaFake;
    else globalThis.__shakaFake = previous;
  });

  const viewport = [];
  const modes = [];
  const player = new NativePlayer(
    () => {},
    () => {},
    (mode) => modes.push(mode),
    (zoom) => {
      viewport.push(zoom);
      return true;
    }
  );
  let sessionId = 20;
  for (const url of [
    "https://example.test/live/master.m3u8",
    "https://example.test/live/manifest.mpd"
  ]) {
    events.length = 0;
    const id = sessionId++;
    player.handle({ op: "open", session: id, url, rate: 1 });
    await player.queue;
    const session = player.session;
    const adaptive = session.adaptive;
    assert.ok(adaptive instanceof FakePlayer);
    assert.deepEqual(events, ["new", "configure", "attach", "load"]);
    const before = events.length;

    for (const mode of ["SLIGHT_ZOOM", "CINEMA_ZOOM", "ORIGINAL"]) {
      player.handle({ op: "aspect", session: id, mode });
      await player.queue;
    }
    // No new configuration, load, track/variant selection or player instance.
    assert.equal(events.length, before, "zoom must not touch Shaka player state");
    assert.equal(session.adaptive, adaptive);
    assert.equal(session.file, null);
    assert.deepEqual(modes.slice(-3), ["ORIGINAL", "ORIGINAL", "ORIGINAL"]);
    player.handle({ op: "close", session: id });
    await player.queue;
  }
  assert.deepEqual(viewport, [115, 133, 100, 115, 133, 100]);
});

test("an HLS playlist embedded in the URL opens in Shaka, other schemes stay closed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const loaded = [];
  globalThis.__shakaFake = {
    Player: class {
      addEventListener() {}
      configure() {}
      async attach() {}
      async load(url) {
        loaded.push(url);
      }
      getAudioTracks() {
        return [];
      }
      async destroy() {}
    }
  };
  t.after(() => delete globalThis.__shakaFake);
  const player = new NativePlayer(
    () => {},
    () => {},
    () => {}
  );
  const url = "data:application/vnd.apple.mpegurl;base64,I0VYVE0zVQ==";
  const mimeType = "application/vnd.apple.mpegurl";
  player.handle({ op: "open", session: 1, url, mimeType, rate: 1 });
  await player.queue;
  assert.deepEqual(loaded, [url]);
  for (const rejected of ["file:///data/movie.m3u8", "data:video/mp4;base64,AAAA"]) {
    player.handle({ op: "open", session: 2, url: rejected, mimeType, rate: 1 });
    await player.queue;
    assert.equal(player.session, null);
  }
  assert.equal(loaded.length, 1);
});

test("the add-on audio delay moves only the separate track in its language", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const track = (language) => {
    const stream = { language, segmentIndex: null, moved: [] };
    stream.createSegmentIndex = async () => {
      stream.segmentIndex ||= { offset: (seconds) => stream.moved.push(seconds) };
    };
    return stream;
  };
  const italian = track("it");
  await italian.createSegmentIndex();
  const english = track("en");
  globalThis.__shakaFake = {
    Player: class extends EventTarget {
      configure() {}
      async attach() {}
      async load() {
        this.dispatchEvent(new Event("manifestparsed"));
        for (const stream of [italian, italian, english]) await stream.createSegmentIndex();
      }
      getManifest() {
        return { variants: [{ audio: italian }, { audio: italian }, { audio: english }, {}] };
      }
      getAudioTracks() {
        return [];
      }
      async destroy() {}
    }
  };
  t.after(() => delete globalThis.__shakaFake);
  const player = new NativePlayer(
    () => {},
    () => {},
    () => {}
  );
  player.handle({
    op: "open",
    session: 1,
    url: "https://example.test/master.m3u8",
    audioDelay: { delayMs: -1500, language: "it" },
    rate: 1
  });
  await player.queue;
  assert.deepEqual(italian.moved, [-1.5]);
  assert.deepEqual(english.moved, []);
});

test("an audio change keeps the file open, and the same track changes nothing", async (t) => {
  const player = new NativePlayer(
    () => {},
    () => {},
    () => {}
  );
  t.after(() => player.close());
  player.handle({ op: "open", session: 1, url: "https://example.test/movie.mkv", rate: 1 });
  player.session.audio = 0;
  await player.queue;
  const { session } = player;
  const { file } = session;
  const select = async (index) => {
    player.handle({ op: "audio", session: 1, index });
    await player.queue;
  };
  session.video.currentTime = 40;
  const opened = file.calls.length;
  await select(0);
  assert.equal(file.calls.length, opened);
  await select(1);
  assert.deepEqual(file.calls.slice(opened), [["audio", 1, 40]]);
  assert.equal(session.file, file);
  assert.equal(session.audio, 1);

  // The device cannot change the type of the audio: open the file again.
  file.refusesAudio = true;
  await select(2);
  assert.notEqual(session.file, file);
  assert.deepEqual(session.file.calls[0].slice(0, 3), ["open", 2, 40]);
});

test("a decoder that fails before the first frame is reported at once", async (t) => {
  const sent = [];
  const player = new NativePlayer(
    (_session, message) => sent.push(message),
    () => {},
    () => {}
  );
  t.after(() => player.close());
  player.handle({ op: "open", session: 1, url: "https://example.test/movie.mkv", rate: 1 });
  await player.queue;
  const { session } = player;
  const errors = () => sent.filter(({ event }) => event === "error").map(({ message }) => message);
  session.video.error = { message: "decode" };
  // While the file opens, the URL can still be tried.
  session.opening = true;
  session.video.emit("error");
  assert.deepEqual(errors(), []);
  session.opening = false;
  session.video.emit("error");
  session.file.tooWide = true;
  session.video.emit("error");
  assert.equal(errors()[0], "decode");
  assert.match(errors()[1], /Choose a 1080p source/);
});

test("a position asked while the file opens is where it starts", async (t) => {
  let ready;
  globalThis.__opening = () => new Promise((resolve) => (ready = resolve));
  t.after(() => delete globalThis.__opening);
  const sent = [];
  const player = new NativePlayer(
    (_session, message) => sent.push(message),
    () => {},
    () => {}
  );
  t.after(() => player.close());
  player.handle({ op: "open", session: 1, url: "https://example.test/movie.mkv", rate: 1 });
  while (!ready) await new Promise((resolve) => setTimeout(resolve, 1));
  player.handle({ op: "seek", session: 1, time: 109.3 });
  ready();
  await player.queue;
  const { session } = player;
  assert.deepEqual(session.file.calls, [["open", -1, 109.3, 100]]);
  session.video.emit("canplay");
  // No second jump, and the page gets its answer.
  assert.equal(session.file.calls.length, 1);
  assert.deepEqual(
    sent.filter(({ event }) => event === "seeked").map(({ time }) => time),
    [109.3]
  );
  player.handle({ op: "seek", session: 1, time: 300 });
  await player.queue;
  assert.deepEqual(session.file.calls.at(-1), ["seek", 300]);
});

test("a file starts to download while the player is prepared, a playlist does not", async (t) => {
  const player = new NativePlayer(
    () => {},
    () => {},
    () => {}
  );
  t.after(() => player.close());
  player.handle({ op: "open", session: 1, url: "https://example.test/movie.mkv", rate: 1 });
  await player.queue;
  const { file } = player.session;
  assert.equal(file.begun, true);
  assert.equal(file.calls.length, 1);
  player.handle({ op: "audio", session: 1, index: 1 });
  file.refusesAudio = true;
  await player.queue;
  assert.notEqual(player.session.file, file);
});
