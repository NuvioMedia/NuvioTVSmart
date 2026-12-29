import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// The Home methods reach the whole app through homeScreenContext, so the real
// Back, trailer and poster flow code is evaluated against stubs.
const source = (
  await Promise.all(
    [
      "./homeScreenMethods-12-sync-collection-hero-media.js",
      "./homeScreenMethods-14-activate-focused-poster-flow.js",
      "./homeScreenMethods-28-on-key-down.js"
    ].map((file) => readFile(new URL(file, import.meta.url), "utf8"))
  )
)
  .map((moduleSource) => moduleSource.replace(/^import [^;]+;$/gm, "").replace(/^export /gm, ""))
  .join("\n");

const FULLSCREEN_LAYER = ".home-modern-fullscreen-backdrop .home-hero-trailer-layer.is-active";

function buildScreen({ fullscreen = true } = {}) {
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    performance,
    getTrailerMountGraceMs: () => 0,
    internals: {
      firstNonEmpty: (...values) => values.find(Boolean) || "",
      isCollectionFolderItem: (item) => Boolean(item?.heroVideoUrl),
      normalizeCollectionFolderItem: (item) => item,
      applyTrailerAudioPreferences: (trailer) => trailer,
      getTvRuntimePerformanceProfile: () => ({})
    }
  });
  context.globalThis = context;
  vm.runInContext(
    `${source}\nglobalThis.api = Object.assign(createHomeScreenMethods12(), createHomeScreenMethods14(), createHomeScreenMethods28());`,
    context
  );

  const layer = { active: true, querySelector: () => null };
  const calls = { collapse: 0, expand: 0, sidebar: 0, mounts: 0 };
  const screen = Object.assign(Object.create(context.api), {
    layoutMode: "modern",
    layoutPrefs: {},
    calls,
    layer,
    heroTrailerPlaybackState: { key: "movie:tt1", source: { kind: "youtube" } },
    homeTrailerHandoff: { itemKey: "movie:tt1" },
    container: {
      querySelector(selector) {
        if (selector === FULLSCREEN_LAYER) return fullscreen && layer.active ? layer : null;
        if (selector === ".home-hero-trailer-layer") return layer;
        return selector === ".home-modern-hero-media" ? { classList: { toggle() {} } } : null;
      }
    },
    scheduleTrailerLayerCleanup(target) {
      target.active = false;
    },
    mountTrailerLayer() {
      calls.mounts += 1;
      layer.active = true;
    },
    collapseFocusedPoster() {
      calls.collapse += 1;
      layer.active = false;
    },
    expandFocusedPoster() {
      calls.expand += 1;
    },
    focusRowStart: () => false,
    openSidebar() {
      calls.sidebar += 1;
    },
    isExpandablePosterNode: () => true,
    isCollectionFolderNode: () => false,
    getFocusedPosterFlowConfig: () => ({
      shouldExpand: true,
      shouldPreviewTrailer: true,
      trailerTarget: "hero_media"
    }),
    getFocusedPosterTrailerDelayMs: () => 0,
    getNodeHeroSource: () => null,
    prefetchFocusedPosterTrailer: async () => ({ kind: "youtube" })
  });
  return screen;
}

const card = (itemId) => ({
  classList: { contains: () => true },
  dataset: { itemId, itemType: "movie" }
});

test("Back closes a fullscreen trailer and leaves the card and sidebar alone", () => {
  const screen = buildScreen();

  assert.equal(screen.consumeBackRequest(), true);
  assert.equal(screen.layer.active, false);
  assert.deepEqual(screen.calls, { collapse: 0, expand: 0, sidebar: 0, mounts: 0 });
  assert.equal(screen.homeTrailerHandoff, null);

  assert.equal(screen.consumeBackRequest(), true);
  assert.equal(screen.calls.sidebar, 1, "the next Back opens the sidebar as before");
});

test("a windowed hero trailer keeps the previous Back behavior", () => {
  const screen = buildScreen({ fullscreen: false });

  screen.consumeBackRequest();

  assert.equal(screen.calls.collapse, 1);
  assert.equal(screen.calls.sidebar, 1);
});

test("a Home refresh does not restart the closed trailer, another card plays its own", async () => {
  const screen = buildScreen();
  screen.consumeBackRequest();

  await screen.activateFocusedPosterFlow(card("tt1"));
  assert.equal(screen.calls.expand, 1);
  assert.equal(screen.calls.mounts, 0);

  await screen.activateFocusedPosterFlow(card("tt2"));
  assert.equal(screen.calls.mounts, 1);
});

test("Back also closes a collection folder video until focus moves", () => {
  const screen = buildScreen();
  const folder = { collectionId: "c", folderId: "f", heroVideoUrl: "https://example.com/a.mp4" };
  screen.syncCollectionHeroMedia(folder);
  assert.equal(screen.calls.mounts, 1);

  assert.equal(screen.consumeBackRequest(), true);
  assert.equal(screen.calls.sidebar, 0);
  screen.syncCollectionHeroMedia(folder);
  assert.equal(screen.calls.mounts, 1);

  screen.endedHeroTrailerKey = ""; // focusNode clears it on every focus move
  screen.syncCollectionHeroMedia(folder);
  assert.equal(screen.calls.mounts, 2);
});
