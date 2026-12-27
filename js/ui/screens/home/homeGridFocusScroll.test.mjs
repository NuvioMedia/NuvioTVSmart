import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

function load(file, factory) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8")
    .replace(/^import .*;\r?\n/gm, "")
    .replace("export function", "function");
  return vm.runInNewContext(`${source}\n${factory}()`, { internals: {} });
}

const VIEWPORT = 1080;

// Three 356px posters per section, 433px apart: the section is taller than the screen.
function setup() {
  const main = {
    scrollTop: 0,
    clientHeight: VIEWPORT,
    getBoundingClientRect: () => ({ top: 0, bottom: VIEWPORT })
  };
  const rectAt = (top, height) => () => ({
    top: top - main.scrollTop,
    bottom: top + height - main.scrollTop
  });
  const section = { getBoundingClientRect: rectAt(460, 1359) };
  const cardInRow = (row) => {
    const top = 536 + row * 433;
    return {
      section,
      querySelector: () => ({ getBoundingClientRect: rectAt(top, 356) }),
      getBoundingClientRect: rectAt(top, 410)
    };
  };
  const screen = {
    ...load(
      "./homeScreenMethods-17-end-modern-vertical-fast-scroll.js",
      "createHomeScreenMethods17"
    ),
    layoutMode: "grid",
    container: { querySelector: () => main, contains: () => true },
    isPerformanceConstrained: () => false,
    getMainFocusAnchor: (node) => node.section,
    getHomeViewport: () => main,
    getRowFocusInset: () => 24,
    getScrollDuration: () => 0,
    animateScroll: (container, _axis, value) => {
      container.scrollTop = Math.max(0, Math.round(value));
    }
  };
  return { main, screen, cardInRow };
}

test("Left and Right on a Grid row never scroll the page vertically", () => {
  const { main, screen, cardInRow } = setup();
  screen.ensureMainVerticalVisibility(cardInRow(0), "down");
  const settled = main.scrollTop;
  for (const direction of ["right", "right", "left", "right"]) {
    screen.ensureMainVerticalVisibility(cardInRow(0), direction);
    assert.equal(main.scrollTop, settled);
  }
});

test("Up and Down in the Grid scroll one row and keep the poster at 42% like Android", () => {
  const { main, screen, cardInRow } = setup();
  const positions = [0, 1, 2, 1, 0].map((row) => {
    screen.ensureMainVerticalVisibility(cardInRow(row), "down");
    const poster = cardInRow(row).querySelector().getBoundingClientRect();
    assert.ok(Math.abs((poster.top + poster.bottom) / 2 - VIEWPORT * 0.42) <= 1);
    return main.scrollTop;
  });
  assert.deepEqual(positions, [260, 693, 1126, 693, 260]);
});

test("Classic keeps the focused card under its title like Android, and the hero at the top", () => {
  const { main, screen, cardInRow } = setup();
  screen.layoutMode = "classic";
  screen.ensureMainVerticalVisibility(cardInRow(1), "down");
  assert.equal(cardInRow(1).getBoundingClientRect().top, 170);
  const settled = main.scrollTop;
  screen.ensureMainVerticalVisibility(cardInRow(1), "right");
  assert.equal(main.scrollTop, settled);
  const heroTop = -settled;
  const hero = { getBoundingClientRect: () => ({ top: heroTop, bottom: heroTop + 800 }) };
  screen.ensureMainVerticalVisibility(hero, "up");
  assert.equal(main.scrollTop, 0);
});

test("hovering a visible Grid card does not scroll to the end of its section", () => {
  const { main, screen, cardInRow } = setup();
  const { revealPointerHoveredRow } = load(
    "./homeScreenMethods-19-handle-home-dpad.js",
    "createHomeScreenMethods19"
  );
  main.scrollTop = 260;
  revealPointerHoveredRow.call(screen, cardInRow(0));
  assert.equal(main.scrollTop, 260);
});
