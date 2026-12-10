import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const moduleSource = stripModule(
  await readFile(
    new URL("./homeScreenMethods-09-toggle-continue-watching-watched.js", import.meta.url),
    "utf8"
  )
);

function createHarness(overrides = {}) {
  const router = { currentScreen: null };
  const calls = {
    destroyDialog: 0,
    unlockFocus: 0,
    restorePosterFocus: 0,
    render: 0,
    prune: [],
    mark: [],
    unmark: [],
    saveProgress: [],
    removeProgress: [],
    toggleLibrary: [],
    dismissedNextUp: [],
    refreshCw: 0
  };

  const context = vm.createContext({
    console,
    Date,
    internals: {
      Router: {
        getCurrentScreen: () => router.currentScreen
      },
      watchProgressRepository: {
        saveProgress: async (payload) => {
          calls.saveProgress.push(payload);
          return overrides.saveProgress ? overrides.saveProgress(payload) : true;
        },
        removeProgress: async (contentId, videoId) => {
          calls.removeProgress.push({ contentId, videoId });
          return overrides.removeProgress ? overrides.removeProgress(contentId, videoId) : true;
        }
      },
      CloudLibraryPlaybackProgressStore: {
        removeForContinueWatching: () => {}
      },
      watchedItemsRepository: {
        mark: async (payload) => {
          calls.mark.push(payload);
          return overrides.mark ? overrides.mark(payload) : true;
        },
        unmark: async (id, opts) => {
          calls.unmark.push({ id, opts });
          return overrides.unmark ? overrides.unmark(id, opts) : true;
        },
        isWatched: async () => false,
        getAll: async () => (overrides.getAll ? overrides.getAll() : [])
      },
      watchedItemsShareIdentity: (left, right) => {
        const leftId = String(left?.contentId || left?.id || "");
        const rightId = String(right?.contentId || right?.id || "");
        return Boolean(leftId && rightId && leftId === rightId);
      },
      watchedSeriesReconciliationService: {
        markSeriesWatched: async () => true,
        unmarkSeriesWatched: async () => true
      },
      savedLibraryRepository: {
        toggle: async (payload) => {
          calls.toggleLibrary.push(payload);
          return overrides.toggleLibrary ? overrides.toggleLibrary(payload) : true;
        }
      },
      ContinueWatchingPreferences: {
        addDismissedNextUpKey: (key) => {
          calls.dismissedNextUp.push(key);
        }
      },
      buildWatchedTitleIdSet: (items = []) =>
        new Set(items.map((entry) => String(entry?.contentId || entry?.id || "")).filter(Boolean)),
      isTitleItemWatched: (item, set) =>
        Boolean(set?.has?.(String(item?.id || item?.contentId || ""))),
      isSeriesTypeForContinueWatching: (type) =>
        ["series", "tv", "anime"].includes(String(type || "").toLowerCase()),
      normalizeContinueWatchingItem: (item) =>
        item ? { ...item, contentId: item.contentId || item.id } : null,
      isCloudContinueWatchingItem: () => false
    }
  });
  context.globalThis = context;
  vm.runInContext(`${moduleSource}\nglobalThis.api = createHomeScreenMethods09();`, context);

  const screen = Object.assign(Object.create(context.api), {
    homeLoadToken: 1,
    folderLoadToken: undefined,
    container: {},
    homeHoldFocusLocked: true,
    posterHoldMenu: null,
    continueWatchingMenu: null,
    pendingPosterHoldFocus: null,
    pendingContinueWatchingFocusIndex: null,
    pendingContinueWatchingFocusRowKey: null,
    holdMenuScrollState: { mainScrollTop: 120 },
    watchedItems: [],
    watchedTitleIds: new Set(),
    allProgress: [],
    continueWatching: [],
    continueWatchingDisplay: [],
    nextUpProgressCandidates: [],
    olderNextUpItems: [],
    heroItem: { id: "hero-initial" },
    refreshHomeContinueWatchingAfterSync() {
      calls.refreshCw += 1;
      return Promise.resolve(true);
    },
    isContinueWatchingItemWatched(item) {
      return this.watchedTitleIds.has(String(item?.contentId || ""));
    },
    getPosterHoldMenuItem() {
      return this.posterHoldMenu?.item || null;
    },
    getPosterHoldMenuOptions() {
      return [
        { action: "details", label: "Details" },
        { action: "toggleLibrary", label: "Library" },
        { action: "toggleWatched", label: "Mark as watched" }
      ];
    },
    getContinueWatchingMenuItem() {
      return this.continueWatchingMenu?.item || null;
    },
    getContinueWatchingMenuOptions() {
      return [
        { action: "resume", label: "Resume" },
        { action: "markWatched", label: "Mark as watched" },
        { action: "remove", label: "Remove" }
      ];
    },
    destroyHomeHoldDialog() {
      calls.destroyDialog += 1;
    },
    unlockHomeHoldFocus() {
      calls.unlockFocus += 1;
      this.homeHoldFocusLocked = false;
    },
    restorePosterHoldMenuFocus() {
      calls.restorePosterFocus += 1;
      this.unlockHomeHoldFocus();
      this.pendingPosterHoldFocus = null;
    },
    pruneContinueWatchingItem(item) {
      calls.prune.push(item);
      const id = String(item?.contentId || "");
      this.continueWatchingDisplay = this.continueWatchingDisplay.filter(
        (entry) => entry.contentId !== id
      );
      this.continueWatching = this.continueWatching.filter((entry) => entry.contentId !== id);
      this.allProgress = this.allProgress.filter((entry) => entry.contentId !== id);
      this.nextUpProgressCandidates = this.nextUpProgressCandidates.filter(
        (entry) => entry.contentId !== id
      );
      this.olderNextUpItems = this.olderNextUpItems.filter((entry) => entry.contentId !== id);
      this.heroItem = { id: "hero-recomputed-by-prune" };
    },
    render() {
      calls.render += 1;
      this.pendingContinueWatchingFocusIndex = null;
      this.pendingContinueWatchingFocusRowKey = null;
    }
  });
  router.currentScreen = screen;
  return { screen, router, calls };
}

test("poster hold toggleWatched unlocks focus and updates watched badge before network write settles", async () => {
  const markDeferred = deferred();
  const { screen, calls } = createHarness({
    mark: () => markDeferred.promise
  });

  screen.posterHoldMenu = {
    item: { id: "tt100", type: "movie", name: "Whalefall" },
    rowIndex: 1,
    index: 2,
    rowKey: "row-movies",
    optionIndex: 2,
    isWatched: false
  };

  const pending = screen.activatePosterHoldMenuOption();

  // Synchronously unlocked BEFORE mark() resolves
  assert.equal(calls.destroyDialog, 1);
  assert.equal(screen.posterHoldMenu, null);
  assert.equal(screen.homeHoldFocusLocked, false);
  assert.equal(calls.restorePosterFocus, 1);
  assert.equal(screen.pendingPosterHoldFocus, null);
  assert.equal(screen.watchedTitleIds.has("tt100"), true);
  assert.equal(calls.render, 1);

  // Simulate user moving focus to another tile while network write is still in flight
  screen.pendingPosterHoldFocus = null;
  markDeferred.resolve(true);
  assert.equal(await pending, true);

  // Late completion must not restore old pendingPosterHoldFocus
  assert.equal(screen.pendingPosterHoldFocus, null);
  assert.equal(screen.homeHoldFocusLocked, false);
  assert.equal(calls.render, 2);
});

test("poster hold toggleWatched rolls back only the failed item without re-locking focus", async () => {
  const markDeferred = deferred();
  const { screen } = createHarness({
    mark: () => markDeferred.promise
  });

  screen.posterHoldMenu = {
    item: { id: "tt100", type: "movie", name: "Movie A" },
    rowIndex: 0,
    index: 0,
    rowKey: "row-1",
    optionIndex: 2,
    isWatched: false
  };

  const pending = screen.activatePosterHoldMenuOption();
  assert.equal(screen.watchedTitleIds.has("tt100"), true);
  assert.equal(screen.homeHoldFocusLocked, false);

  // Another item is marked while the first request is in flight
  screen.watchedItems.push({ contentId: "tt200", contentType: "movie", title: "Movie B" });
  screen.watchedTitleIds.add("tt200");

  markDeferred.resolve(false);
  assert.equal(await pending, false);

  assert.equal(screen.watchedTitleIds.has("tt100"), false);
  assert.equal(screen.watchedTitleIds.has("tt200"), true);
  assert.equal(screen.homeHoldFocusLocked, false);
});

test("poster hold toggleWatched restores pruned older Next Up seeds when the write fails", async () => {
  const markDeferred = deferred();
  const { screen } = createHarness({
    mark: () => markDeferred.promise
  });

  const nextUpSeed = { contentId: "tt400", type: "series", title: "Older Next Up" };
  screen.continueWatchingDisplay = [{ contentId: "tt400", type: "series", title: "Older Next Up" }];
  screen.olderNextUpItems = [nextUpSeed];
  screen.posterHoldMenu = {
    item: { id: "tt400", type: "series", name: "Older Next Up" },
    rowIndex: 0,
    index: 0,
    rowKey: "row-1",
    optionIndex: 2,
    isWatched: false
  };

  const pending = screen.activatePosterHoldMenuOption();
  assert.equal(screen.continueWatchingDisplay.length, 0);
  assert.equal(screen.olderNextUpItems.length, 0);

  markDeferred.resolve(false);
  assert.equal(await pending, false);

  assert.equal(screen.continueWatchingDisplay.map((entry) => entry.contentId).join(","), "tt400");
  assert.equal(screen.olderNextUpItems.map((entry) => entry.contentId).join(","), "tt400");
});

test("poster hold toggleLibrary unlocks focus before repository toggle resolves", async () => {
  const toggleDeferred = deferred();
  const { screen, calls } = createHarness({
    toggleLibrary: () => toggleDeferred.promise
  });

  screen.posterHoldMenu = {
    item: { id: "tt300", type: "movie", name: "Library Film" },
    rowIndex: 0,
    index: 1,
    rowKey: "row-1",
    optionIndex: 1,
    isSaved: false
  };

  const pending = screen.activatePosterHoldMenuOption();

  assert.equal(screen.posterHoldMenu, null);
  assert.equal(screen.homeHoldFocusLocked, false);
  assert.equal(calls.restorePosterFocus, 1);

  toggleDeferred.resolve(true);
  assert.equal(await pending, true);
  assert.equal(calls.render, 1);
});

test("continue watching markWatched unlocks focus and prunes immediately without clobbering hero on late completion", async () => {
  const markDeferred = deferred();
  const { screen, calls } = createHarness({
    mark: () => markDeferred.promise,
    getAll: () => [{ contentId: "tt500", contentType: "movie", title: "CW Film" }]
  });

  const cwItem = { contentId: "tt500", type: "movie", title: "CW Film" };
  screen.allProgress = [cwItem];
  screen.continueWatching = [cwItem];
  screen.continueWatchingDisplay = [cwItem];
  screen.continueWatchingMenu = {
    contentId: "tt500",
    index: 0,
    rowKey: "continue_watching",
    optionIndex: 1,
    item: cwItem
  };

  const pending = screen.activateContinueWatchingMenuOption();

  assert.equal(calls.destroyDialog, 1);
  assert.equal(screen.continueWatchingMenu, null);
  assert.equal(screen.homeHoldFocusLocked, false);
  assert.equal(screen.continueWatchingDisplay.length, 0);
  assert.equal(calls.prune.length, 1);
  assert.equal(calls.render, 1);

  // User moves to another tile and updates hero while mark() is still pending
  screen.heroItem = { id: "hero-user-moved-to" };

  markDeferred.resolve(true);
  assert.equal(await pending, true);

  // pruneContinueWatchingItem must NOT run a second time and overwrite heroItem
  assert.equal(calls.prune.length, 1);
  assert.equal(screen.heroItem.id, "hero-user-moved-to");
  assert.equal(screen.homeHoldFocusLocked, false);
});

test("continue watching markWatched restores snapshot on failure without locking focus", async () => {
  const markDeferred = deferred();
  const { screen } = createHarness({
    mark: () => markDeferred.promise
  });

  const cwItem = { contentId: "tt501", type: "movie", title: "CW Fail" };
  screen.allProgress = [cwItem];
  screen.continueWatching = [cwItem];
  screen.continueWatchingDisplay = [cwItem];
  screen.continueWatchingMenu = {
    contentId: "tt501",
    index: 0,
    rowKey: "continue_watching",
    optionIndex: 1,
    item: cwItem
  };

  const pending = screen.activateContinueWatchingMenuOption();
  assert.equal(screen.continueWatchingDisplay.length, 0);
  assert.equal(screen.homeHoldFocusLocked, false);

  markDeferred.resolve(false);
  assert.equal(await pending, false);

  assert.equal(screen.continueWatchingDisplay.length, 1);
  assert.equal(screen.continueWatchingDisplay[0].contentId, "tt501");
  assert.equal(screen.homeHoldFocusLocked, false);
});

test("continue watching remove unlocks focus before removeProgress resolves", async () => {
  const removeDeferred = deferred();
  const { screen, calls } = createHarness({
    removeProgress: () => removeDeferred.promise
  });

  const cwItem = { contentId: "tt600", type: "movie", title: "Remove Me" };
  screen.continueWatchingDisplay = [cwItem];
  screen.continueWatchingMenu = {
    contentId: "tt600",
    index: 0,
    rowKey: "continue_watching",
    optionIndex: 2,
    item: cwItem
  };

  const pending = screen.activateContinueWatchingMenuOption();

  assert.equal(screen.continueWatchingMenu, null);
  assert.equal(screen.homeHoldFocusLocked, false);
  assert.equal(screen.continueWatchingDisplay.length, 0);
  assert.equal(calls.prune.length, 1);

  removeDeferred.resolve(true);
  assert.equal(await pending, true);
  assert.equal(calls.prune.length, 1);
  assert.deepEqual(calls.dismissedNextUp, []);
});

test("continue watching remove on in-progress series clears progress and refreshes Next Up in-place (Android parity)", async () => {
  const { screen, calls } = createHarness();

  const cwSeries = {
    contentId: "tt8174330",
    type: "series",
    season: 2,
    episode: 3,
    isNextUp: false,
    title: "Kruk"
  };
  screen.continueWatchingDisplay = [cwSeries];
  screen.continueWatchingMenu = {
    contentId: "tt8174330",
    index: 0,
    rowKey: "continue_watching",
    optionIndex: 2,
    item: cwSeries
  };

  assert.equal(await screen.activateContinueWatchingMenuOption(), true);
  assert.deepEqual(calls.dismissedNextUp, []);
  assert.equal(calls.removeProgress.length, 1);
  assert.equal(calls.removeProgress[0].contentId, "tt8174330");
  assert.equal(calls.refreshCw, 1);
});

test("continue watching remove on Next Up series permanently dismisses contentId without calling removeProgress", async () => {
  const { screen, calls } = createHarness();

  const cwNextUp = {
    contentId: "tt8174330",
    type: "series",
    season: 3,
    episode: 1,
    isNextUp: true,
    title: "Kruk"
  };
  screen.continueWatchingDisplay = [cwNextUp];
  screen.continueWatchingMenu = {
    contentId: "tt8174330",
    index: 0,
    rowKey: "continue_watching",
    optionIndex: 2,
    item: cwNextUp
  };

  assert.equal(await screen.activateContinueWatchingMenuOption(), true);
  assert.deepEqual(calls.dismissedNextUp, ["tt8174330"]);
  assert.equal(calls.removeProgress.length, 0);
  assert.equal(calls.refreshCw, 0);
});

test("continue watching markWatched on series refreshes Continue Watching in-place (fresh and rewatch), while movie does not", async () => {
  const { screen, calls } = createHarness();

  const cwSeries = {
    contentId: "tt8174330",
    type: "series",
    season: 2,
    episode: 6,
    isNextUp: true,
    title: "Kruk"
  };
  screen.continueWatchingDisplay = [cwSeries];
  screen.continueWatchingMenu = {
    contentId: "tt8174330",
    index: 0,
    rowKey: "continue_watching",
    optionIndex: 1,
    item: cwSeries
  };

  assert.equal(await screen.activateContinueWatchingMenuOption(), true);
  assert.equal(calls.refreshCw, 1);

  // Rewatch (already watched) series also refreshes Next Up in-place
  screen.watchedTitleIds.add("tt8174330");
  screen.continueWatchingDisplay = [cwSeries];
  screen.continueWatchingMenu = {
    contentId: "tt8174330",
    index: 0,
    rowKey: "continue_watching",
    optionIndex: 1,
    item: cwSeries
  };
  assert.equal(await screen.activateContinueWatchingMenuOption(), true);
  assert.equal(calls.refreshCw, 2);

  // Movie markWatched does not trigger series Next Up refresh
  const cwMovie = { contentId: "tt28535715", type: "movie", title: "Whalefall" };
  screen.continueWatchingDisplay = [cwMovie];
  screen.continueWatchingMenu = {
    contentId: "tt28535715",
    index: 0,
    rowKey: "continue_watching",
    optionIndex: 1,
    item: cwMovie
  };
  assert.equal(await screen.activateContinueWatchingMenuOption(), true);
  assert.equal(calls.refreshCw, 2);
});

test("pruneContinueWatchingItem in homeScreenMethods-08 also prunes olderNextUpItems", async () => {
  const methods08Source = await readFile(
    new URL("./homeScreenMethods-08-open-hold-menu-for-node.js", import.meta.url),
    "utf8"
  );
  assert.match(
    methods08Source,
    /this\.olderNextUpItems\s*=\s*Array\.isArray\(this\.olderNextUpItems\)/
  );
});

test("continue watching markWatched still saves completed 100/100 progress when item was already watched (rewatch)", async () => {
  const { screen, calls } = createHarness();

  const cwMovie = { contentId: "tt28535715", type: "movie", title: "Whalefall" };
  screen.watchedTitleIds.add("tt28535715");
  screen.continueWatchingDisplay = [cwMovie];
  screen.continueWatchingMenu = {
    contentId: "tt28535715",
    index: 0,
    rowKey: "continue_watching",
    optionIndex: 1,
    item: cwMovie
  };

  assert.equal(await screen.activateContinueWatchingMenuOption(), true);
  assert.equal(calls.saveProgress.length, 1);
  assert.equal(calls.saveProgress[0].contentId, "tt28535715");
  assert.equal(calls.saveProgress[0].positionMs, 100);
  assert.equal(calls.saveProgress[0].durationMs, 100);
});

test("suppresses late render when FolderDetailScreen unmounts or route changes", async () => {
  const markDeferred = deferred();
  const { screen, router, calls } = createHarness({
    mark: () => markDeferred.promise
  });

  const folderScreen = Object.assign(Object.create(screen), {
    folderLoadToken: 1,
    container: {},
    posterHoldMenu: {
      item: { id: "tt700", type: "movie", name: "Folder Film" },
      rowIndex: 0,
      index: 0,
      rowKey: "folder-row",
      optionIndex: 2,
      isWatched: false
    }
  });
  router.currentScreen = folderScreen;

  const pending = folderScreen.activatePosterHoldMenuOption();
  assert.equal(calls.render, 1);

  folderScreen.folderLoadToken += 1;
  markDeferred.resolve(true);
  assert.equal(await pending, true);
  assert.equal(calls.render, 1);
});
