import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

async function loadMethods(file, factory) {
  const source = (await readFile(new URL(file, import.meta.url), "utf8"))
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");
  const context = vm.createContext({ internals: {}, console, setTimeout: (fn) => fn() });
  vm.runInContext(`${source}\nthis.api = ${factory}();`, context);
  return context.api;
}

async function buildScreen(layoutMode) {
  const api14 = await loadMethods(
    "./homeScreenMethods-14-activate-focused-poster-flow.js",
    "createHomeScreenMethods14"
  );
  const api15 = await loadMethods(
    "./homeScreenMethods-15-schedule-focused-poster-flow.js",
    "createHomeScreenMethods15"
  );
  const calls = { expanded: 0, collapsed: 0, hydrated: 0 };
  const node = {
    isConnected: true,
    classList: { contains: (name) => name === "focused" || name === "home-poster-card" }
  };
  const screen = Object.assign(Object.create({ ...api14, ...api15 }), {
    layoutMode,
    isCollectionFolderNode: () => true,
    isExpandablePosterNode: () => true,
    shouldPreserveCollectionHeroMedia: () => false,
    hydrateCollectionFocusGif: () => calls.hydrated++,
    clearFocusedPosterFlowState: () => {},
    cancelFocusedPosterFlow: () => {},
    getCurrentFocusedNode: () => node,
    getFocusedPosterFlowKey: () => "collection_folder:test",
    getFocusedPosterFlowConfig: () => ({
      shouldExpand: true,
      shouldPreviewTrailer: false,
      trailerTarget: "expanded_card"
    }),
    isPerformanceConstrained: () => false,
    promotePosterCardAssets: () => {},
    expandFocusedPoster: () => calls.expanded++,
    collapseFocusedPoster: () => calls.collapsed++,
    mountedTrailerLayer: null
  });
  return { screen, node, calls };
}

test("Modern collection folders expand like Android ContentCard", async () => {
  const { screen, node, calls } = await buildScreen("modern");
  screen.scheduleFocusedPosterFlow(node);
  assert.equal(calls.expanded, 1);
  assert.equal(calls.hydrated, 1);
  assert.equal(calls.collapsed, 0);
});

test("Classic collection folders keep the backdrop and focus GIF instead of expanding", async () => {
  const { screen, node, calls } = await buildScreen("classic");
  screen.scheduleFocusedPosterFlow(node);
  assert.equal(calls.expanded, 0);
  assert.equal(calls.collapsed, 1);
  assert.equal(calls.hydrated, 1);

  await screen.activateFocusedPosterFlow(node);
  assert.equal(calls.expanded, 0);
  assert.equal(calls.hydrated, 2);
});

test("Grid never expands collection folders", async () => {
  const { screen, node, calls } = await buildScreen("grid");
  screen.scheduleFocusedPosterFlow(node);
  assert.equal(calls.expanded, 0);
});
