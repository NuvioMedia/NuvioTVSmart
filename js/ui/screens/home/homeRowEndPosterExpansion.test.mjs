import assert from "node:assert/strict";
import test from "node:test";
import { createHomeScreenMethods13 } from "./homeScreenMethods-13-mount-trailer-layer.js";

const PAGE_WIDTH = 1920;
const ROW_END = 104;
const COLLAPSED = 214;
const EXPANDED = 577;

/** A Modern Home row scrolled to its end; the row is only as long as its cards are wide at the moment. */
function rowWithFocusedCard(t, { cardsBehind = 0, constrained = false } = {}) {
  const originals = [globalThis.HTMLElement, globalThis.requestAnimationFrame];
  t.after(() => ([globalThis.HTMLElement, globalThis.requestAnimationFrame] = originals));
  globalThis.HTMLElement = class {};
  globalThis.requestAnimationFrame = (callback) => callback();

  const left = 3000;
  const classes = new Set(["home-poster-card", "focused"]);
  const styles = [];
  const card = Object.assign(new HTMLElement(), {
    isConnected: true,
    width: COLLAPSED,
    style: { setProperty: (name, value) => styles.push(`${name}: ${value}`) },
    classList: {
      contains: (name) => classes.has(name),
      add: (name) => classes.add(name),
      remove: (...names) => names.forEach((name) => classes.delete(name))
    },
    closest: () => track,
    querySelector: () => null,
    getBoundingClientRect: () => ({ left: left - track.scrollLeft })
  });
  const track = {
    clientWidth: PAGE_WIDTH,
    get scrollWidth() {
      return left + card.width + cardsBehind * COLLAPSED + ROW_END;
    },
    getBoundingClientRect: () => ({ left: 0 })
  };
  track.scrollLeft = left + COLLAPSED + ROW_END - PAGE_WIDTH;

  const scrolls = [];
  const screen = {
    ...createHomeScreenMethods13(),
    layoutMode: "modern",
    container: { querySelector: () => ({}), querySelectorAll: () => [] },
    isExpandablePosterNode: () => true,
    isPerformanceConstrained: () => constrained,
    hydrateFocusedPosterAssets() {},
    scheduleTrailerLayerCleanup() {},
    setHeroTrailerActive() {},
    getCachedModernPortraitPosterMetrics: () => ({ expandedWidth: EXPANDED }),
    getTrackViewportMetrics: () => ({ safeRightPadding: ROW_END }),
    getScrollDuration: () => 0,
    animateScroll(container, _axis, value) {
      scrolls.push(value);
      container.scrollLeft = Math.min(value, container.scrollWidth - container.clientWidth);
    }
  };
  const finishTransition = (width) => {
    card.width = width;
    card.ontransitionend?.({ target: {}, propertyName: "opacity" });
    card.ontransitionend?.({ target: card, propertyName: "max-width" });
  };
  const rightEdge = () => card.getBoundingClientRect().left + card.width;
  return { screen, card, scrolls, styles, finishTransition, rightEdge };
}

test("the last card of a row is wholly visible after it has expanded", (t) => {
  const { screen, card, finishTransition, rightEdge } = rowWithFocusedCard(t);
  screen.expandFocusedPoster(card);
  finishTransition(EXPANDED);
  assert.equal(rightEdge(), PAGE_WIDTH - ROW_END);
});

test("a card with enough row behind it is revealed once, while it grows", (t) => {
  const { screen, card, scrolls, finishTransition } = rowWithFocusedCard(t, { cardsBehind: 5 });
  screen.expandFocusedPoster(card);
  assert.equal(scrolls.length, 1);
  finishTransition(EXPANDED);
  assert.equal(scrolls.length, 1);
});

test("the row does not follow a card that was closed before it had grown", (t) => {
  const { screen, card, scrolls, finishTransition } = rowWithFocusedCard(t);
  screen.expandFocusedPoster(card);
  screen.collapseFocusedPoster(card, { instant: true });
  finishTransition(COLLAPSED);
  assert.equal(scrolls.length, 1);
});

test("closing the last card keeps its transition so the row does not jump back", (t) => {
  for (const [options, expected] of [
    [{}, []],
    [{ cardsBehind: 5 }, ["transition: none"]],
    [{ constrained: true }, ["transition: none"]]
  ]) {
    const { screen, card, styles } = rowWithFocusedCard(t, options);
    screen.expandFocusedPoster(card);
    screen.collapseFocusedPoster(card, { instant: true });
    assert.deepEqual(styles, expected);
  }
});
