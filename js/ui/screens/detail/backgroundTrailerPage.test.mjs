import assert from "node:assert/strict";
import test from "node:test";

const { createMetaDetailsScreenMethods07 } =
  await import("./metaDetailsScreenMethods-07-merge-stream-items.js");
const { createMetaDetailsScreenMethods19 } =
  await import("./metaDetailsScreenMethods-19-toggle-active-trailer-playback.js");
const { createMetaDetailsScreenMethods20 } =
  await import("./metaDetailsScreenMethods-20-stop-trailer-playback.js");
const { createMetaDetailsScreenMethods21 } =
  await import("./metaDetailsScreenMethods-21-consume-back-request.js");

function classList(initial = "") {
  const names = new Set(initial.split(" ").filter(Boolean));
  return {
    names,
    add: (...list) => list.forEach((name) => names.add(name)),
    remove: (...list) => list.forEach((name) => names.delete(name)),
    toggle: (name, on) => (on ? names.add(name) : names.delete(name))
  };
}

function createScreen(mode) {
  const shell = { classList: classList("series-detail-shell") };
  const video = {
    paused: false,
    pause: () => (video.paused = true),
    play: () => void (video.paused = false)
  };
  const screen = Object.assign(
    Object.create({
      ...createMetaDetailsScreenMethods07(),
      ...createMetaDetailsScreenMethods19(),
      ...createMetaDetailsScreenMethods20(),
      ...createMetaDetailsScreenMethods21()
    }),
    {
      isTrailerPlaying: true,
      trailerPlaybackMode: mode,
      trailerVisualReady: true,
      trailerSource: { kind: "video", url: "https://cdn.example/trailer.mp4" },
      trailerUiRefs: { video },
      container: {
        querySelector: (selector) => (selector === ".series-detail-shell" ? shell : null)
      },
      stopTrailerProgressTimer() {},
      stopTrailerControlsTimer() {},
      stopTrailerProxyLoadingTimer() {},
      detachTrailerMediaListeners() {},
      destroyYoutubeTrailerPlayer() {},
      navigateBackFromDetail: () => false
    }
  );
  shell.classList.add(...screen.getTrailerShellStateClasses().trim().split(" "));
  return { screen, video, names: shell.classList.names };
}

test("only a full-screen trailer marks the page as covered", () => {
  assert.equal(createScreen("background").names.has("detail-trailer-active"), false);
  assert.equal(createScreen("background").names.has("detail-trailer-background"), true);
  assert.equal(createScreen("autoplay").names.has("detail-trailer-active"), true);
  assert.equal(createScreen("manual").names.has("detail-trailer-active"), true);
});

test("a paused background trailer flags the page and stopping it clears every trailer class", () => {
  const { screen, video, names } = createScreen("background");
  screen.setBackgroundTrailerPaused(true);
  assert.equal(video.paused, true);
  assert.equal(names.has("detail-trailer-paused"), true);
  screen.setBackgroundTrailerPaused(false);
  assert.equal(video.paused, false);
  assert.equal(names.has("detail-trailer-paused"), false);
  screen.setBackgroundTrailerPaused(true);
  screen.stopTrailerPlayback({ restartAutoplay: false });
  assert.deepEqual([...names], ["series-detail-shell"]);
});

test("Back leaves the page from a background trailer and closes a full-screen one", () => {
  const background = createScreen("background").screen;
  assert.equal(background.consumeBackRequest(), false);
  const autoplay = createScreen("autoplay").screen;
  autoplay.restartTrailerAutoplayTimer = () => {};
  assert.equal(autoplay.consumeBackRequest(), true);
  assert.equal(autoplay.isTrailerPlaying, false);
});

test("only a background trailer loses its black bars, also when handed off from full screen", async (t) => {
  const { screen } = createScreen("manual");
  const saved = { Image: globalThis.Image, document: globalThis.document };
  t.after(() => Object.assign(globalThis, saved));
  globalThis.Image = class {
    set src(url) {
      queueMicrotask(() => this.onload(url));
    }
  };
  // Scope picture: 15 black rows above and below.
  const data = new Uint8ClampedArray(64 * 120 * 4).fill(200, 15 * 64 * 4, 105 * 64 * 4);
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({ drawImage() {}, getImageData: () => ({ data }) })
    })
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  const media = { style: {} };
  screen.trailerSource = { kind: "youtube", ytId: "scopeTrailer" };
  screen.trailerUiRefs = { media, video: null };

  screen.cropBackgroundTrailerLetterbox();
  await settle();
  assert.equal(media.style.transform, undefined);

  screen.trailerPlaybackMode = "background";
  screen.cropBackgroundTrailerLetterbox();
  screen.trailerPlaybackMode = "manual";
  await settle();
  assert.equal(media.style.transform, undefined, "back to full screen before the answer");

  screen.trailerPlaybackMode = "background";
  screen.cropBackgroundTrailerLetterbox();
  await settle();
  assert.equal(media.style.transform, "scale(1.3699)");
});
