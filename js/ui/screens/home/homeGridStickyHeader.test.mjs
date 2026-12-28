import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = (
  await readFile(
    new URL("./homeScreenMethods-24-schedule-home-lazy-image-hydration.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?;$/gm, "")
  .replace(/^export /gm, "");

test("Grid sticky header keeps one scroll listener and only writes a changed title (#2639)", () => {
  const context = vm.createContext({ internals: {}, scaleUiPx: (value) => value });
  vm.runInContext(`${source}\nglobalThis.api = createHomeScreenMethods24();`, context);

  const listeners = new Set();
  const main = {
    scrollTop: 0,
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener)
  };
  let title = "";
  let titleWrites = 0;
  const sticky = {
    get textContent() {
      return title;
    },
    set textContent(value) {
      title = value;
      titleWrites += 1;
    },
    classList: { toggle() {} }
  };
  const sections = [
    { offsetTop: 0, dataset: { sectionTitle: "Popular" } },
    { offsetTop: 1000, dataset: { sectionTitle: "New" } }
  ];
  const screen = Object.assign(Object.create(context.api), {
    container: {
      querySelector: (selector) =>
        ({ ".home-main": main, "#homeGridSticky": sticky })[selector] || null,
      querySelectorAll: () => sections
    }
  });
  const scrollTo = (top) => {
    main.scrollTop = top;
    listeners.forEach((listener) => listener());
  };

  // A route return that repaints runs the setup in render() and again in mount().
  screen.setupGridStickyHeader(false);
  screen.setupGridStickyHeader(false);
  assert.equal(listeners.size, 1);

  scrollTo(100);
  scrollTo(200);
  assert.equal(title, "Popular");
  assert.equal(titleWrites, 1);
  scrollTo(1000);
  assert.equal(title, "New");
  assert.equal(titleWrites, 2);

  screen.teardownGridStickyHeader();
  assert.equal(listeners.size, 0);
});
