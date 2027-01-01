import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

const { Environment } = await import("../../../platform/environment.js");
const { Router } = await import("../../navigation/routerState.js");
const { createStreamScreenMethods09 } = await import("./streamScreenMethods-09-render.js");

Router.getCurrent = () => "stream";

const streams = Array.from({ length: 30 }, (_, index) => ({
  name: `Source ${index}`,
  behaviorHints: { videoSize: (index + 1) * 1024 ** 3 }
}));

function createScreen(row) {
  const placeholders = streams.map((_, index) => ({
    dataset: { streamBadgeRow: String(index), badgesHydrated: "false" },
    classList: { remove() {} },
    innerHTML: "",
    closest: () => null,
    querySelectorAll: () => []
  }));
  const screen = Object.assign(createStreamScreenMethods09(), {
    container: { querySelector: () => ({}), querySelectorAll: () => placeholders },
    focusState: { zone: "card", row },
    getFilteredStreams: () => streams,
    requestStreamVirtualMeasure() {}
  });
  const shown = () =>
    placeholders.flatMap((placeholder, index) => (placeholder.innerHTML ? [index] : []));
  return { screen, placeholders, shown };
}

const range = (start, end) => Array.from({ length: end - start + 1 }, (_, index) => start + index);

test("a Tizen TV renders the badges near the focused card and adds the rest on the way", (t) => {
  t.mock.method(Environment, "isTizen", () => true);
  const { screen, placeholders, shown } = createScreen(0);

  screen.hydrateVisibleStreamBadges();
  assert.deepEqual(shown(), range(0, 6));
  assert.match(placeholders[3].innerHTML, /4(?:\.0+)? GB/, "a card shows the badges of its stream");

  screen.focusState.row = 1;
  screen.hydrateVisibleStreamBadges();
  assert.deepEqual(shown(), range(0, 7), "the next card is ready before focus gets there");

  screen.focusState.row = 20;
  screen.hydrateVisibleStreamBadges();
  assert.deepEqual(shown(), [...range(0, 7), ...range(14, 26)], "visited cards keep their badges");
});

test("other capable TVs keep rendering the badges with the card", (t) => {
  t.mock.method(Environment, "isTizen", () => false);
  const { screen, shown } = createScreen(0);
  screen.hydrateVisibleStreamBadges();
  assert.deepEqual(shown(), []);
});
