import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// The Home methods reach the whole app through homeScreenContext, so the real
// Back and row focus code is evaluated against stubs.
const source = (
  await Promise.all(
    ["./homeScreenMethods-18-focus-node.js", "./homeScreenMethods-28-on-key-down.js"].map((file) =>
      readFile(new URL(file, import.meta.url), "utf8")
    )
  )
)
  .map((moduleSource) => moduleSource.replace(/^import [^;]+;$/gm, "").replace(/^export /gm, ""))
  .join("\n");

function buildScreen({ col, trackClass = "home-track", trailer = false }) {
  const context = vm.createContext({ console, internals: {} });
  context.globalThis = context;
  vm.runInContext(
    `${source}\nglobalThis.api = Object.assign(createHomeScreenMethods18(), createHomeScreenMethods28());`,
    context
  );
  const track = { scrollLeft: 4000 };
  const row = Array.from({ length: 30 }, (_, index) => ({
    dataset: { navRow: "1", navCol: String(index) },
    closest: (selector) => (selector === `.${trackClass}` ? track : null)
  }));
  return Object.assign(Object.create(context.api), {
    layoutMode: "classic",
    track,
    row,
    focused: row[col],
    sidebarOpened: 0,
    navModel: { rows: [[], row] },
    container: { querySelector: () => null },
    getCurrentFocusedNode() {
      return this.focused;
    },
    stopFullscreenHeroTrailer: () => trailer,
    cancelScrollAnimation() {},
    focusNode(current, target) {
      this.focused = target;
      return true;
    },
    openSidebar() {
      this.sidebarOpened += 1;
    }
  });
}

test("Back past the first card returns to it, the next Back opens the sidebar", () => {
  const screen = buildScreen({ col: 20 });

  assert.equal(screen.consumeBackRequest(), true);
  assert.equal(screen.focused, screen.row[0]);
  assert.equal(screen.track.scrollLeft, 0);
  assert.equal(screen.sidebarOpened, 0);

  assert.equal(screen.consumeBackRequest(), true);
  assert.equal(screen.sidebarOpened, 1);
});

test("Back on a grid poster opens the sidebar", () => {
  const screen = buildScreen({ col: 3, trackClass: "home-grid-track" });

  screen.consumeBackRequest();

  assert.equal(screen.focused, screen.row[3]);
  assert.equal(screen.sidebarOpened, 1);
});

test("Back closes a fullscreen trailer before leaving the card", () => {
  const screen = buildScreen({ col: 3, trailer: true });

  screen.consumeBackRequest();

  assert.equal(screen.focused, screen.row[3]);
  assert.equal(screen.sidebarOpened, 0);
});
