import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { PlayerController } = await import("../../../core/player/playerController.js");
const { createPlayerVideoEventHandlers } = await import("./playerVideoEventHandlers.js");

class FakeVideo extends EventTarget {
  source = null;
  querySelector() {
    return this.source;
  }
  querySelectorAll() {
    return this.source ? [this.source] : [];
  }
  appendChild(source) {
    this.source = source;
    source.parentNode = this;
    source.remove = () => {
      this.source = null;
      source.parentNode = null;
    };
  }
  removeAttribute() {}
  load() {}
}
globalThis.document = { createElement: () => new EventTarget() };

function createPlayer(t) {
  const video = new FakeVideo();
  t.mock.method(PlayerController, "getAlternativePlaybackEngine", () => null);
  PlayerController.video = video;
  PlayerController.playbackTeardownPendingToken = 0;
  const errors = [];
  const player = {
    playerRouteActive: true,
    isStartupErrorVisible: () => errors.length > 0,
    getPlaybackEventErrorDetail: () => "",
    getStreamCandidateByUrl: () => null,
    getCurrentStreamCandidate: () => null,
    isCurrentSourceLikelyMkv: () => false,
    getStartupErrorMessage: () => "",
    markPlaybackSourceFailed() {},
    clearPlaybackStallGuard() {},
    releaseStartupAudioGate() {},
    showStartupError: (_message, { playbackUrl }) => errors.push(playbackUrl)
  };
  const { onError } = createPlayerVideoEventHandlers.call(player, video, () => false);
  video.addEventListener("error", onError);
  const load = (url) => {
    player.activePlaybackUrl = url;
    PlayerController.applyNativeSource(url, "video/mp4");
    return video.source;
  };
  return { player, errors, load };
}
const fail = (source) => source.dispatchEvent(new Event("error"));

test("a link the browser cannot open shows the error screen, once", (t) => {
  const { errors, load } = createPlayer(t);
  const source = load("https://example.test/dead.mp4");
  assert.deepEqual(errors, []);
  fail(source);
  fail(source);
  assert.deepEqual(errors, ["https://example.test/dead.mp4"]);
});

test("a late error of the previous link does not count for the next one", (t) => {
  const { player, errors, load } = createPlayer(t);
  const previous = load("https://example.test/dead.mp4");

  player.activePlaybackUrl = "https://example.test/next.mp4";
  player.hdrAwaitingStreamStart = "pending-bootstrap";
  fail(previous);
  player.hdrAwaitingStreamStart = "starting";
  PlayerController.playbackTeardownPendingToken = 1;
  fail(previous);
  PlayerController.playbackTeardownPendingToken = 0;
  const next = load("https://example.test/next.mp4");
  fail(previous);
  assert.deepEqual(errors, []);

  fail(next);
  assert.deepEqual(errors, ["https://example.test/next.mp4"]);
});
