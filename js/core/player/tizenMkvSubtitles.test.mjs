import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = { innerWidth: 1920, innerHeight: 1080, webapis: {} };
globalThis.document = {
  documentElement: { clientWidth: 1920, clientHeight: 1080 },
  getElementById: () => null
};

const { Platform } = await import("../../platform/index.js");
const { TizenCapabilities } = await import("../../platform/tizen/tizenCapabilities.js");
const { TizenEngineFsService } = await import("../../platform/tizen/tizenEngineFsService.js");
const { localMediaTracksRepository } =
  await import("../../data/repository/localMediaTracksRepository.js");
const { PlayerController } = await import("./playerController.js");

const url = "https://media.example.org/movie.mkv";
const path = "/mkv/" + "a".repeat(36);
const tracks = Array.from({ length: 46 }, (_, i) => ({
  type: "subtitle",
  id: i + 12,
  codec: "S_TEXT/UTF8"
}));

function player(
  t,
  { version = 4, header = tracks, menu = tracks, status = 200, onOpen, openDelay = 0 } = {}
) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  t.mock.method(Platform, "isTizen", () => true);
  t.mock.method(TizenCapabilities, "get", () => ({
    tizenMajorVersion: version,
    engineFsServicePackaged: true
  }));
  t.mock.method(TizenEngineFsService, "ensureStarted", async () => ({ status: "success" }));
  t.mock.method(localMediaTracksRepository, "prefetchedTizenTracks", () => header);
  t.mock.method(localMediaTracksRepository, "getTracks", async () => menu);
  t.mock.method(globalThis, "fetch", async () => ({ status: 206, url, headers: new Headers() }));
  const requests = [],
    opens = [],
    events = [];
  const previous = globalThis.XMLHttpRequest;
  t.after(() => {
    globalThis.XMLHttpRequest = previous;
  });
  globalThis.XMLHttpRequest = class {
    open(method, endpoint) {
      this.route = new URL(endpoint).pathname;
    }
    setRequestHeader() {}
    abort() {
      this.aborted = true;
      this.onabort();
    }
    send(body) {
      requests.push([this.route, body && JSON.parse(body)]);
      if (this.route === "/mkv/open") onOpen?.();
      if (this.aborted) return;
      const reply = () => {
        this.status = status;
        this.responseText = JSON.stringify({ path });
        this.onload();
      };
      if (!openDelay || this.route !== "/mkv/open") return reply();
      if (openDelay < this.timeout) setTimeout(reply, openDelay);
      else setTimeout(() => this.ontimeout(), this.timeout);
    }
  };
  const avplay = {
    open(source) {
      opens.push({ source });
    },
    setListener(listener) {
      if (opens.length && listener.onerror) opens.at(-1).listener = listener;
    },
    prepareAsync(ready, fail) {
      Object.assign(opens.at(-1), { ready, fail });
    },
    getState: () => "IDLE",
    stop() {},
    close() {}
  };
  const controller = Object.assign(Object.create(PlayerController), {
    video: { querySelectorAll: () => [], pause() {}, removeAttribute() {}, load() {} },
    canUseAvPlay: () => true,
    getAvPlay: () => avplay,
    choosePlaybackEngine: () => "tizen-avplay",
    getPlatformAvplayEngineName: () => "tizen-avplay",
    flushCurrentProgress() {},
    startProgressSaving() {},
    syncPlaybackKeepAwake() {},
    emitVideoEvent(name) {
      events.push(name);
    }
  });
  return { controller, requests, opens, events };
}

test("Tizen 4 keeps the source identity, renews a paused MKV session and releases it on teardown", async (t) => {
  const menu = tracks.map(({ id }) => ({ id, type: "text", codec: "TEXT/UTF8" }));
  const { controller, requests, opens } = player(t, { menu });
  await controller.play(url);
  assert.deepEqual(requests, [["/mkv/open", { url, trackNumbers: tracks.map((t) => t.id) }]]);
  assert.ok(opens[0].source.endsWith(path + "/stream.mkv"));
  assert.equal(controller.currentPlaybackUrl, url);
  t.mock.timers.tick(60000);
  controller.teardownAvPlay();
  controller.teardownAvPlay();
  t.mock.timers.tick(60000);
  assert.deepEqual(
    requests.slice(1).map((r) => r[0]),
    [path + "/alive", path + "/stop"]
  );
});

for (const delay of [4000, 8000]) {
  test(`cold MKV service startup after ${delay} ms opens AVPlay once`, async (t) => {
    const { controller, opens } = player(t);
    TizenEngineFsService.ensureStarted.mock.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ status: "success" }), delay))
    );
    const starting = controller.play(url);
    await new Promise(setImmediate);
    t.mock.timers.tick(4000);
    await new Promise(setImmediate);
    if (delay > 6500) {
      assert.equal(opens.length, 0);
      t.mock.timers.tick(2500);
    }
    await starting;
    assert.equal(opens.length, 1);
    assert.equal(opens[0].source === url, delay > 6500);
    t.mock.timers.tick(1500);
    await new Promise(setImmediate);
    assert.equal(opens.length, 1);
    controller.teardownAvPlay();
  });
}

for (const [openDelay, status] of [
  [9237, 200],
  [10014, 504],
  [60000, 200]
]) {
  test(`a MKV service answering HTTP ${status} after ${openDelay} ms opens AVPlay once`, async (t) => {
    const { controller, opens } = player(t, { status, openDelay });
    const starting = controller.play(url);
    await new Promise(setImmediate);
    t.mock.timers.tick(9000);
    await new Promise(setImmediate);
    assert.equal(opens.length, 0);
    t.mock.timers.tick(3000);
    await starting;
    assert.equal(opens.length, 1);
    assert.equal(opens[0].source === url, openDelay > 10000);
    controller.teardownAvPlay();
  });
}

for (const status of [200, 404]) {
  test(`resume waits for the MKV decision and is available at AVPlay open (HTTP ${status})`, async (t) => {
    const states = [];
    const { controller, opens } = player(t, {
      status,
      onOpen() {
        states.push(Boolean(controller.playbackTeardownPendingToken));
      }
    });
    const avplay = controller.getAvPlay();
    const open = avplay.open;
    avplay.open = (source) => {
      states.push(Boolean(controller.playbackTeardownPendingToken));
      open(source);
    };
    await controller.play(url);
    assert.deepEqual(states, [true, false]);
    assert.equal(opens.length, 1);
    assert.equal(opens[0].source === url, status === 404);
    controller.teardownAvPlay();
  });
}

test("a local prepare failure retries the direct URL once and ignores late local callbacks", async (t) => {
  const { controller, requests, opens, events } = player(t);
  await controller.play(url);
  const local = opens[0];
  local.fail("unsupported");
  local.listener.onerror("late");
  local.listener.oncurrentplaytime(45200);
  local.ready();
  assert.equal(controller.avplayCurrentTimeMs, 0);
  assert.equal(controller.avplayPreparedHandled, false);
  assert.equal(opens.length, 2);
  assert.equal(opens[1].source, url);
  assert.equal(requests.at(-1)[0], path + "/stop");
  assert.ok(!events.includes("error"));
  opens[1].fail("failed");
  assert.equal(events.at(-1), "error");
  assert.equal(opens.length, 2);
});

test("teardown cancels an open in flight before another source starts", async (t) => {
  const { controller, requests, opens } = player(t, {
    onOpen() {
      controller.playRequestToken++;
      controller.teardownAvPlay();
    }
  });
  await controller.play(url);
  assert.equal(opens.length, 0);
  assert.equal(controller.tizenMkvOpenRequest, null);
  assert.equal(requests.length, 1);
});

test("switching sources before open completes closes the stale session without starting AVPlay", async (t) => {
  const { controller, requests, opens } = player(t, {
    onOpen: () => controller.playRequestToken++
  });
  await controller.play(url);
  assert.equal(opens.length, 0);
  assert.equal(requests.at(-1)[0], path + "/stop");
});

for (const [name, settings, options = {}] of [
  ["a later Tizen version", { version: 6 }],
  ["live playback", {}, { itemType: "live" }],
  ["an unprobed source", { header: null }],
  ["a different track order", { menu: tracks.slice().reverse() }],
  ["DTS conversion", { header: [...tracks, { type: "audio", id: 2, codec: "A_DTS" }] }],
  ["an ordinary MKV", { header: tracks.slice(0, 4) }],
  ["mixed subtitles", { header: [...tracks, { type: "subtitle", id: 62, codec: "S_HDMV/PGS" }] }],
  ["a truncated menu", { menu: tracks.slice(0, 21) }],
  ["custom headers", {}, { requestHeaders: { "User-Agent": "test" } }],
  ["a forced engine", {}, { forceEngine: "tizen-avplay" }],
  ["a service without the route", { status: 404 }]
])
  test("direct AVPlay is preserved for " + name, async (t) => {
    const { controller, opens, requests } = player(t, settings);
    await controller.play(url, options);
    assert.deepEqual(
      opens.map((o) => o.source),
      [url]
    );
    assert.equal(requests.length, settings.status === 404 ? 1 : 0);
  });
