import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = (
  await readFile(
    new URL("./streamScreenMethods-06-apply-addon-filter-dom-state.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?;$/gm, "")
  .replace(/^export /gm, "");
const context = vm.createContext({
  internals: {},
  focusWithoutScroll() {},
  startStreamBadgeMarquee() {},
  stopStreamBadgeMarquee() {}
});
vm.runInContext(`${source}\nglobalThis.api = createStreamScreenMethods06();`, context);

function createScreen() {
  const page = {};
  const track = { offsetLeft: 680, clientWidth: 1048, scrollLeft: 0 };
  const chips = [
    [686, 74],
    [772, 110],
    [894, 232],
    [1138, 236],
    [1386, 364],
    [1762, 217],
    [1991, 83]
  ].map(([offsetLeft, offsetWidth]) => {
    const chip = {
      offsetLeft,
      offsetWidth,
      offsetParent: page,
      classList: { add() {}, remove() {} }
    };
    chip.closest = (selector) =>
      ({ ".stream-route-chip": chip, ".stream-route-chip-track": track })[selector] || null;
    return chip;
  });
  const screen = Object.assign(Object.create(context.api), { selected: chips[1] });
  screen.container = {
    contains: () => true,
    querySelector: (selector) =>
      selector === ".stream-route-chip.selected" ? screen.selected : null
  };
  const isVisible = (chip) => {
    const left = chip.offsetLeft - track.offsetLeft - track.scrollLeft;
    return left >= 0 && left + chip.offsetWidth <= track.clientWidth;
  };
  return { screen, track, chips, isVisible };
}

test("the chip row follows the source selected from a stream card", () => {
  const { screen, track, chips, isVisible } = createScreen();
  const card = { classList: { add() {}, remove() {} }, closest: () => null };
  for (const chip of [...chips.slice(1), ...chips.slice(1).reverse()]) {
    screen.selected = chip;
    screen.focusElement(card);
    assert.equal(isVisible(chip), true, `chip at ${chip.offsetLeft}`);
  }
  assert.equal(track.scrollLeft < 100, true);
});

test("every focused chip stays visible in both directions", () => {
  const { screen, chips, isVisible } = createScreen();
  for (const chip of [...chips, ...chips.slice().reverse()]) {
    screen.focusElement(chip);
    assert.equal(isVisible(chip), true, `chip at ${chip.offsetLeft}`);
  }
});
