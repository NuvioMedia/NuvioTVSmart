import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { Platform } = await import("../js/platform/index.js");
const { WebOsLunaService } = await import("../js/platform/webos/webosLunaService.js");
const { createWebOsDtsAudioMethods } =
  await import("../js/platform/webos/webosDtsAudioTranscoder.js");
const { createPlayerControllerMethods02 } =
  await import("../js/core/player/playerControllerMethods-02-is-likely-direct-file-url.js");
const { createPlayerControllerMethods05 } =
  await import("../js/core/player/playerControllerMethods-05-get-av-play-subtitle-diagnostic-snapshot.js");
Platform.isWebOS = () => true;
Platform.getWebOsMajorVersion = () => 6;
globalThis.Worker = class {
  postMessage() {}
  terminate() {}
};
WebOsLunaService.isAvailable = () => true;
WebOsLunaService.request = async (_service, { method }) => {
  if (method === "ping") return { url: "http://127.0.0.1:1234" };
  if (method === "audioTranscodeCreate")
    return { id: "conversion", path: "/audio-transcode/conversion" };
  return { returnValue: true };
};

test("a conversion fallback never reloads a convert descriptor as a media URL", async () => {
  const originalRequest = WebOsLunaService.request;
  WebOsLunaService.request = async (_service, { method }) => {
    if (method === "ping") return { url: "http://127.0.0.1:1234" };
    if (method === "audioTranscodeCreate")
      return { returnValue: true, trackNumber: 2, trackIndex: 0 };
    return { returnValue: true };
  };
  try {
    const events = [];
    const applied = [];
    const controller = {
      ...createWebOsDtsAudioMethods(),
      video: Object.assign(new EventTarget(), {
        currentTime: 0,
        paused: true,
        muted: false,
        readyState: 0,
        play: () => Promise.resolve(),
        pause() {}
      }),
      currentPlaybackUrl: "http://example.test/source.mkv",
      embeddedAudioTracks: [],
      webOsDtsAudioFailures: new Set(),
      webOsCompatibleAudio: {
        originalUrl: "http://example.test/source.mkv",
        id: "compatible",
        url: "http://127.0.0.1:1234/audio-transcode/compatible/media.mkv"
      },
      webOsDtsAudioState: { id: "old-conversion", cancelled: false },
      isUsingNativePlayback: () => true,
      emitVideoEvent(name, detail) {
        events.push([name, detail]);
      },
      resetNativeMediaState() {},
      applyNativeSource(url) {
        applied.push(url);
      }
    };
    controller.setWebOsAudioTrackWithDtsConversion({}, 0, 0, "embedded", false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(applied, []);
    assert.ok(
      events.some(
        ([name, detail]) =>
          name === "webosaudiotrackselectionchanged" && detail?.status === "failed"
      )
    );
    controller.stopWebOsDtsAudioTranscode({ resetFailures: true });
  } finally {
    WebOsLunaService.request = originalRequest;
  }
});

for (const languages of [["hu", "en", "de"], ["en", "en", "en"], ["en"]]) {
  test(`Luna, HTML and reapply retain the same native selection (${languages.join(",")})`, async () => {
    const tracks = languages.map((language, index) => ({
      id: String(index + 1),
      language,
      enabled: index === 0
    }));
    const sourceIndex = tracks.length === 1 ? 1 : 2;
    const nativeIndex = tracks.length === 1 ? 0 : 1;
    const commands = [];
    const controller = {
      ...createPlayerControllerMethods02(),
      ...createPlayerControllerMethods05(),
      ...createWebOsDtsAudioMethods(),
      video: Object.assign(new EventTarget(), {
        mediaId: "converted-media",
        currentTime: 0,
        paused: false,
        muted: false,
        textTracks: [],
        readyState: 4,
        play: () => Promise.resolve(),
        pause() {}
      }),
      currentPlaybackUrl: "http://example.test/source.mkv",
      nativeAudioTrackListToArray: () => tracks,
      isUsingNativePlayback: () => true,
      emitVideoEvent() {},
      resetNativeMediaState() {},
      applyNativeSource() {
        queueMicrotask(() => this.video.dispatchEvent(new Event("loadedmetadata")));
      },
      requestWebOsMediaCommand(method, parameters) {
        commands.push(parameters.index);
        return Promise.resolve({ returnValue: true });
      }
    };
    controller.setWebOsAudioTrackWithDtsConversion({}, sourceIndex, sourceIndex, "embedded", true);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(controller.selectedWebOsEmbeddedAudioTrackIndex, sourceIndex);
    assert.equal(controller.selectedWebOsAudioTrackIndex, nativeIndex);
    assert.equal(
      tracks.findIndex((track) => track.enabled),
      nativeIndex
    );
    assert.equal(controller.reapplyWebOsNativeTrackSelections(), true);
    assert.deepEqual(commands, [nativeIndex, nativeIndex]);
    assert.equal(
      tracks.findIndex((track) => track.enabled),
      nativeIndex
    );
    assert.equal(controller.reapplyWebOsNativeTrackSelections(), false);
    controller.stopWebOsDtsAudioTranscode();
  });
}

for (const { omitted, sourceIndex, listedIndex } of [
  { omitted: "two DTS tracks", sourceIndex: 2, listedIndex: 0 },
  { omitted: "none", sourceIndex: 1, listedIndex: 1 }
]) {
  test(`the converted track is found where the TV lists it (omitted before it: ${omitted})`, async () => {
    const originalRequest = WebOsLunaService.request;
    WebOsLunaService.request = async (service, request) => ({
      ...(await originalRequest(service, request)),
      ...(request.method === "audioTranscodeCreate" ? { listedIndex, listedCount: 2 } : {})
    });
    const tracks = ["1", "2"].map((id, index) => ({ id, enabled: index !== listedIndex }));
    const commands = [];
    const controller = {
      ...createPlayerControllerMethods02(),
      ...createPlayerControllerMethods05(),
      ...createWebOsDtsAudioMethods(),
      video: Object.assign(new EventTarget(), {
        mediaId: "converted-media",
        currentTime: 0,
        paused: false,
        muted: false,
        textTracks: [],
        readyState: 4,
        play: () => Promise.resolve(),
        pause() {}
      }),
      currentPlaybackUrl: "http://example.test/source.mkv",
      nativeAudioTrackListToArray: () => tracks,
      isUsingNativePlayback: () => true,
      emitVideoEvent() {},
      resetNativeMediaState() {},
      applyNativeSource() {
        queueMicrotask(() => this.video.dispatchEvent(new Event("loadedmetadata")));
      },
      requestWebOsMediaCommand(method, parameters) {
        commands.push(parameters.index);
        return Promise.resolve({ returnValue: true });
      }
    };
    try {
      controller.setWebOsAudioTrackWithDtsConversion(
        {},
        sourceIndex,
        sourceIndex,
        "embedded",
        true
      );
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(commands, [listedIndex]);
      assert.deepEqual(
        tracks.map((track) => track.enabled),
        [listedIndex === 0, listedIndex === 1]
      );
    } finally {
      controller.stopWebOsDtsAudioTranscode();
      WebOsLunaService.request = originalRequest;
    }
  });
}

test("a native track chosen after a conversion is found by position, not by id", async () => {
  const tracks = [
    { id: "1", enabled: true },
    { id: "2", enabled: false }
  ];
  const commands = [];
  const events = [];
  const controller = {
    ...createPlayerControllerMethods02(),
    ...createPlayerControllerMethods05(),
    ...createWebOsDtsAudioMethods(),
    video: Object.assign(new EventTarget(), {
      mediaId: "original-media",
      currentTime: 0,
      paused: false,
      muted: false,
      readyState: 4,
      play: () => Promise.resolve(),
      pause() {}
    }),
    currentPlaybackUrl: "http://example.test/source.mkv",
    nativeAudioTrackListToArray: () => tracks,
    isUsingNativePlayback: () => true,
    emitVideoEvent: (name, detail) => events.push([name, detail?.status]),
    requestWebOsMediaCommand(method, parameters) {
      commands.push(parameters.index);
      return Promise.resolve({ returnValue: true });
    }
  };
  // What a failed conversion leaves behind: no session, original file loaded.
  controller.webOsDtsAudioState = {
    id: "",
    fallingBack: true,
    originalUrl: "http://example.test/source.mkv"
  };
  controller.setWebOsAudioTrackWithDtsConversion({}, 1, 1, "native", false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(commands, [1]);
  assert.deepEqual(
    tracks.map((track) => track.enabled),
    [false, true]
  );
  assert.ok(events.some(([, status]) => status === "confirmed"));
  controller.stopWebOsDtsAudioTranscode();
});
