import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

async function loadMethods(number, name, internals) {
  const source = (
    await readFile(new URL(`./homeScreenMethods-${number}-${name}.js`, import.meta.url), "utf8")
  )
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");
  const context = vm.createContext({
    internals,
    console,
    setTimeout: (callback) => callback(),
    clearTimeout() {},
    document: { getElementById: () => internals.container },
    nextShuffleVisit: () => 1
  });
  vm.runInContext(`${source}\nthis.api = createHomeScreenMethods${number}();`, context);
  return { api: context.api, source };
}

// Returns from Settings with a preserved Home: the restored card restarts its poster flow while
// the settings refresh is still waiting for the route-return settle delay (issue #2453).
async function returnFromSettings(before, after) {
  const container = {
    childNodes: [{}],
    classList: { remove() {} },
    style: { removeProperty() {} }
  };
  const noop = () => {};
  const internals = {
    container,
    HOME_PERF_DEBUG: false,
    LayoutPreferences: { get: () => ({ ...after }) },
    CollectionsStore: { get: () => [] },
    ProfileManager: { getActiveProfileId: () => "1" },
    Platform: { isTv: () => true },
    ScreenUtils: { show: noop, setInitialFocus: noop },
    watchProgressRepository: { getContinueWatchingSourceKey: () => "local" },
    getRenderedHomeCatalogRowKeys: () => [],
    getHomeCatalogRowKeys: () => [],
    sameStringArray: () => true,
    setModernSidebarPillIconOnly: noop,
    setModernSidebarExpanded: noop,
    setLegacySidebarExpanded: noop,
    homePerfNow: () => 0,
    logHomePerf: noop
  };
  const mount = await loadMethods("20", "mount", internals);
  const flow = await loadMethods("15", "schedule-focused-poster-flow", internals);
  const activate = await loadMethods("14", "activate-focused-poster-flow", internals);
  const config = await loadMethods("12", "sync-collection-hero-media", internals);
  const stubs = Object.fromEntries(
    [...mount.source.matchAll(/this\.(\w+)\(/g)].map(([, name]) => [name, noop])
  );
  const node = { isConnected: true, classList: { contains: (name) => name === "focused" } };
  let expanded = 0;
  const screen = Object.assign(
    Object.create({ ...config.api, ...activate.api, ...flow.api, ...stubs, ...mount.api }),
    {
      layoutMode: "modern",
      renderedLayoutMode: "modern",
      layoutPrefs: before,
      hasLoadedOnce: true,
      homeDomPreserved: true,
      loadedProfileId: "1",
      loadedWatchProgressSourceKey: "local",
      rows: [{}],
      sortAndFilterRows: (rows) => rows,
      refreshHomeAfterRouteReturn: async () => {},
      restoreFocusState() {
        this.scheduleFocusedPosterFlow(node);
        return true;
      },
      isCollectionFolderNode: () => false,
      isExpandablePosterNode: () => true,
      isPerformanceConstrained: () => false,
      shouldSuppressAutomaticTrailerPlayback: () => false,
      getFocusedPosterFlowKey: () => "movie:tt1",
      getCurrentFocusedNode: () => node,
      promotePosterCardAssets: noop,
      collapseFocusedPoster: noop,
      expandFocusedPoster: () => expanded++
    }
  );
  await screen.mount({}, { previousRoute: "settings" });
  return { expanded, layoutPrefs: screen.layoutPrefs };
}

const on = {
  modernSidebar: false,
  modernLandscapePostersEnabled: false,
  focusedPosterBackdropExpandEnabled: true,
  focusedPosterBackdropExpandDelaySeconds: 0
};

test("a poster restored after turning expansion off stays collapsed", async () => {
  const off = { ...on, focusedPosterBackdropExpandEnabled: false };
  assert.equal((await returnFromSettings(on, off)).expanded, 0);
  assert.equal((await returnFromSettings(off, on)).expanded, 1);
});

test("a poster restored after switching to landscape cards stays collapsed", async () => {
  const landscape = { ...on, modernLandscapePostersEnabled: true };
  assert.equal((await returnFromSettings(on, landscape)).expanded, 0);
});

test("preferences painted in the preserved Home wait for the refresh", async () => {
  const { expanded, layoutPrefs } = await returnFromSettings(on, { ...on, modernSidebar: true });
  assert.equal(expanded, 1);
  assert.equal(layoutPrefs.modernSidebar, false);
});
