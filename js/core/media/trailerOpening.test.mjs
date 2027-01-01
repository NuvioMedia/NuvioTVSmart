import assert from "node:assert/strict";
import test from "node:test";
import { prepareTrailerOpening, claimTrailerOpening } from "./trailerOpening.js";

function fixture(t) {
  const animation = { cancel() {} };
  const video = {
    animate: () => animation,
    currentTime: 9,
    loop: true,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 1920, height: 1080 }),
    pause() {
      this.paused = true;
    },
    remove() {
      this.removed = true;
    },
    load() {},
    removeAttribute() {}
  };
  const container = {
    querySelector: () => video,
    classList: { contains: () => true },
    getBoundingClientRect: () => ({ top: 40, left: 120, width: 640, height: 360 })
  };
  globalThis.window = {};
  globalThis.document = { body: { appendChild() {} } };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  const opening = prepareTrailerOpening(container, "movie", true);
  opening.begin();
  return { animation, video, opening };
}

test("the matching Details page takes the same running video only once", async (t) => {
  const { animation, video, opening } = fixture(t);
  assert.equal(claimTrailerOpening(opening.id + 1), null);
  const target = claimTrailerOpening(opening.id);
  animation.onfinish();
  await target.ready;
  assert.equal(target.take("movie"), video);
  assert.equal(video.currentTime, 9);
  assert.equal(video.loop, false);
  assert.equal(target.take("movie"), null);
  assert.ok(!video.removed);
});

test("Back during expansion releases video and unblocks deferred rendering", async (t) => {
  const { opening, video } = fixture(t);
  opening.cancel();
  await opening.ready;
  assert.ok(video.paused && video.removed);
  assert.equal(claimTrailerOpening(opening.id), null);
});
