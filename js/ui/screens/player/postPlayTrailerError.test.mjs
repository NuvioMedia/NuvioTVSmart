import assert from "node:assert/strict";
import test from "node:test";

import { createPlayerScreenMethods05 } from "./playerScreenMethods-05-schedule-post-play-long-press.js";

class FakeElement extends EventTarget {
  classList = { add() {} };
  contentWindow = {};
  setAttribute() {}
  appendChild(child) {
    this.child = child;
  }
}

function startTrailer(t, recommendation) {
  const original = { document: globalThis.document, window: globalThis.window };
  t.after(() => Object.assign(globalThis, original));
  globalThis.document = { createElement: () => new FakeElement() };
  globalThis.window = new EventTarget();
  const mount = new FakeElement();
  let ended = 0;
  const screen = {
    ...createPlayerScreenMethods05(),
    postPlayTrailerGeneration: 0,
    uiRefs: { postPlay: { querySelector: () => mount } },
    postPlayRecommendationController: { onTrailerEnded: () => (ended += 1) }
  };
  screen.startPostPlayTrailer(recommendation);
  const fail = recommendation.trailerYtId
    ? () =>
        window.dispatchEvent(
          Object.assign(new Event("message"), {
            source: mount.child.contentWindow,
            data: { source: "nuvio-youtube-proxy", type: "error", code: 150 }
          })
        )
    : () => mount.child.dispatchEvent(new Event("error"));
  return { screen, fail, ended: () => ended };
}

for (const [name, recommendation] of [
  ["YouTube", { trailerYtId: "abcdefghijk" }],
  ["direct", { trailerVideoUrl: "https://example.com/trailer.mp4" }]
]) {
  test(`a ${name} post-play trailer that fails ends like one that is over`, (t) => {
    const { fail, ended } = startTrailer(t, recommendation);
    fail();
    assert.equal(ended(), 1);
  });

  test(`a late error of a ${name} post-play trailer that was left is ignored`, (t) => {
    const { screen, fail, ended } = startTrailer(t, recommendation);
    screen.postPlayTrailerGeneration += 1;
    fail();
    assert.equal(ended(), 0);
  });
}
