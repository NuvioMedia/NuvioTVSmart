import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window ??= { addEventListener() {}, removeEventListener() {} };

const methods = Object.assign(
  {},
  (
    await import("./metaDetailsScreenMethods-01-get-route-state-key.js")
  ).createMetaDetailsScreenMethods01(),
  (
    await import("./metaDetailsScreenMethods-18-stop-trailer-progress-timer.js")
  ).createMetaDetailsScreenMethods18(),
  (
    await import("./metaDetailsScreenMethods-19-toggle-active-trailer-playback.js")
  ).createMetaDetailsScreenMethods19()
);

const ERROR = "Couldn't load trailer right now.";

/** A title page whose trailer is running, and the messages it shows. */
function playingTrailer({ mode = "manual", source = { kind: "youtube", ytId: "one" } } = {}) {
  const messages = [];
  const frame = { contentWindow: {} };
  const screen = {
    ...methods,
    container: {},
    detailLoadToken: 1,
    meta: { id: "tt1", type: "movie", name: "One" },
    isTrailerPlaying: true,
    trailerPlaybackMode: mode,
    trailerSource: source,
    trailerUiRefs: { frame },
    captureDetailFocus: () => null,
    detachTrailerMediaListeners() {},
    stopTrailerPlayback() {
      this.isTrailerPlaying = false;
    },
    showDetailMessage: (message) => messages.push(message)
  };
  screen.bindTrailerProxyMessaging();
  const receive = (data) =>
    screen.trailerProxyMessageHandler({
      source: frame.contentWindow,
      data: { source: "nuvio-youtube-proxy", ...data }
    });
  return { screen, messages, receive };
}

function failVideo(screen) {
  const handlers = {};
  screen.bindTrailerVideoEvents({
    addEventListener: (name, handler) => (handlers[name] = handler),
    removeEventListener() {},
    requestVideoFrameCallback() {}
  });
  handlers.error();
}

test("a trailer file that cannot be played shows an error, an autoplayed one does not", () => {
  const source = { kind: "video", url: "https://example.com/trailer.mp4" };
  for (const [mode, expected] of [
    ["manual", [ERROR]],
    ["autoplay", []],
    ["background", []]
  ]) {
    const { screen, messages } = playingTrailer({ mode, source });
    failVideo(screen);
    assert.equal(screen.isTrailerPlaying, false);
    assert.deepEqual(messages, expected, mode);
  }
});

test("a refused YouTube trailer shows the error only after the last candidate", () => {
  const { screen, messages, receive } = playingTrailer({
    source: { kind: "youtube", ytId: "one", candidates: ["two"] }
  });
  screen.playTrailer = () => {};
  receive({ type: "error", videoId: "one" });
  assert.equal(screen.trailerSource.ytId, "two");
  assert.deepEqual(messages, []);
  receive({ type: "error", videoId: "two" });
  assert.equal(screen.isTrailerPlaying, false);
  assert.deepEqual(messages, [ERROR]);
});

test("a proxy page that lost control of the player counts as a failure", () => {
  const { screen, messages, receive } = playingTrailer();
  screen.trailerProxyReadyReceived = true;
  receive({ type: "state", videoId: "one", controllable: false });
  assert.deepEqual(messages, [ERROR]);
});

test("the Trailer button shows the error when no trailer is found", async () => {
  const { screen, messages } = playingTrailer({ source: null });
  screen.isTrailerPlaying = false;
  screen.resolvePreferredTrailerSource = async () => null;
  await screen.playTrailer({ initiatedByUser: false });
  assert.deepEqual(messages, []);
  await screen.playTrailer({ initiatedByUser: true });
  assert.deepEqual(messages, [ERROR]);
});

test("a trailer that ends shows nothing", () => {
  const { screen, messages, receive } = playingTrailer();
  receive({ type: "ended", videoId: "one" });
  assert.equal(screen.isTrailerPlaying, false);
  assert.deepEqual(messages, []);
});
