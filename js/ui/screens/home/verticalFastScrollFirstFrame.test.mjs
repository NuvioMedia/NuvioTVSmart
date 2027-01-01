import assert from "node:assert/strict";
import test from "node:test";
import { createHomeScreenMethods17 } from "./homeScreenMethods-17-end-modern-vertical-fast-scroll.js";
import { createDiscoverScreenMethods04 } from "../search/discoverScreenMethods-04-restore-focused-card.js";

const START = 1000;
const MAX_SCROLL_TOP = 2000;

const screens = {
  Home: (scroller, landings) => {
    const screen = {
      ...createHomeScreenMethods17(),
      layoutMode: "modern",
      container: { querySelector: () => scroller },
      shouldUseImmediateFocusScroll: () => false,
      cancelModernCameraFollow() {},
      cancelScrollAnimation() {},
      scheduleHomeLazyImageHydration() {},
      landModernVerticalFastScroll: (direction) => landings.push(direction)
    };
    return {
      start: (direction) => screen.startModernVerticalFastScroll(direction),
      end: () => screen.endModernVerticalFastScroll({ land: false })
    };
  },
  Discover: (scroller, landings) => {
    const screen = {
      ...createDiscoverScreenMethods04(),
      container: { querySelector: () => ({ dataset: { navCol: "0" } }) },
      getContentScroller: () => scroller,
      shouldUseImmediateFocusScroll: () => false,
      landDiscoverVerticalFastScroll: (direction) => landings.push(direction)
    };
    return {
      start: (direction) => screen.startDiscoverVerticalFastScroll(direction),
      end: () => screen.endDiscoverVerticalFastScroll({ land: false })
    };
  }
};

for (const [name, createScreen] of Object.entries(screens)) {
  for (const direction of [1, -1]) {
    // Includes leaving the opposite edge, where a zero step still sits on that edge.
    for (const scrollTop of [500, direction > 0 ? 0 : MAX_SCROLL_TOP]) {
      for (const offset of [-8, 0, 0.01, 8]) {
        test(`${name} keeps scrolling ${direction > 0 ? "down" : "up"} from ${scrollTop} when the first frame is at ${offset} ms`, (t) => {
          let frame = null;
          const originalRaf = globalThis.requestAnimationFrame;
          const originalCancelRaf = globalThis.cancelAnimationFrame;
          globalThis.requestAnimationFrame = (callback) => {
            frame = callback;
            return 1;
          };
          globalThis.cancelAnimationFrame = () => {
            frame = null;
          };
          t.mock.method(performance, "now", () => START);
          const scroller = {
            isConnected: true,
            clientHeight: 500,
            scrollHeight: MAX_SCROLL_TOP + 500,
            scrollTop
          };
          const landings = [];
          const screen = createScreen(scroller, landings);
          const runFrame = (timestamp) => {
            const callback = frame;
            frame = null;
            callback(timestamp);
          };
          try {
            assert.equal(screen.start(direction), true);
            runFrame(START + offset);
            assert.deepEqual(landings, []);
            assert.ok(frame, "the next frame must be scheduled");

            runFrame(START + 16);
            assert.ok(
              (scroller.scrollTop - scrollTop) * direction > 0,
              "the viewport must move once time advances"
            );

            for (let time = START + 32; frame && time < START + 2000; time += 16) {
              runFrame(time);
            }
            assert.equal(scroller.scrollTop, direction > 0 ? MAX_SCROLL_TOP : 0);
            assert.deepEqual(landings, [direction], "the edge must land exactly once");
          } finally {
            screen.end();
            globalThis.requestAnimationFrame = originalRaf;
            globalThis.cancelAnimationFrame = originalCancelRaf;
          }
        });
      }
    }
  }
}
