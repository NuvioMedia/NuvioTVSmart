import assert from "node:assert/strict";
import test from "node:test";

import { createPlayerScreenMethods05 } from "./playerScreenMethods-05-schedule-post-play-long-press.js";

// Only what Chromium 79 (webOS 6) has: no replaceChildren().
function element(tagName = "DIV") {
  const node = {
    tagName,
    children: [],
    parentElement: null,
    classList: { add() {} },
    addEventListener() {},
    play: () => Promise.resolve(),
    load() {},
    setAttribute() {},
    removeAttribute() {},
    appendChild(child) {
      child.parentElement = node;
      node.children.push(child);
      return child;
    }
  };
  Object.defineProperty(node, "textContent", {
    set() {
      node.children.forEach((child) => (child.parentElement = null));
      node.children = [];
    }
  });
  return node;
}

function setup(t) {
  const original = { document: globalThis.document, window: globalThis.window };
  t.after(() => Object.assign(globalThis, original));
  globalThis.document = { createElement: (name) => element(name.toUpperCase()) };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const mount = element();
  mount.appendChild(element("OLD"));
  const screen = {
    ...createPlayerScreenMethods05(),
    postPlayTrailerGeneration: 0,
    uiRefs: { postPlay: { querySelector: () => mount } }
  };
  return { mount, screen };
}

for (const [name, recommendation, tagName] of [
  ["YouTube", { trailerYtId: "abcdefghijk" }, "IFRAME"],
  ["direct", { trailerVideoUrl: "https://example.com/trailer.mp4" }, "VIDEO"]
]) {
  test(`the ${name} post-play trailer mounts without replaceChildren`, (t) => {
    const { mount, screen } = setup(t);
    screen.startPostPlayTrailer(recommendation);
    assert.deepEqual(
      mount.children.map((child) => child.tagName),
      [tagName]
    );
    assert.equal(screen.postPlayTrailerMedia.node, mount.children[0]);
  });
}

test("a rebuilt post-play screen gets the running trailer back", (t) => {
  const { mount, screen } = setup(t);
  const node = element("IFRAME");
  screen.postPlayTrailerMedia = { node };
  screen.syncPostPlayTrailerMedia();
  assert.deepEqual(mount.children, [node]);
});
