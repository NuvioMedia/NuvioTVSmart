import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const stripImportsAndExports = (source) =>
  source
    .replace(/^import [\s\S]*?";$/gm, "")
    .replace(/^import [^;]+;$/gm, "")
    .replace(/^export /gm, "");

const [source04, source10, source14, source18, policySource] = await Promise.all([
  readFile(new URL("./homeScreenMethods-04-get-hero-focus-delay.js", import.meta.url), "utf8").then(
    stripImportsAndExports
  ),
  readFile(
    new URL("./homeScreenMethods-10-schedule-modern-hero-update.js", import.meta.url),
    "utf8"
  ).then(stripImportsAndExports),
  readFile(
    new URL("./homeScreenMethods-14-activate-focused-poster-flow.js", import.meta.url),
    "utf8"
  ).then(stripImportsAndExports),
  readFile(new URL("./homeScreenMethods-18-focus-node.js", import.meta.url), "utf8").then(
    stripImportsAndExports
  ),
  readFile(new URL("../../../platform/tvPerformancePolicy.js", import.meta.url), "utf8").then(
    stripImportsAndExports
  )
]);

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map();
  const rafs = new Map();
  return {
    timers,
    rafs,
    setTimeout(callback, delay = 0) {
      const id = nextId++;
      timers.set(id, { id, callback, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    requestAnimationFrame(callback) {
      const id = nextId++;
      rafs.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) {
      rafs.delete(id);
    },
    flushTimers() {
      const entries = Array.from(timers.values());
      timers.clear();
      entries.forEach((entry) => entry.callback());
    },
    flushRafs() {
      const entries = Array.from(rafs.values());
      rafs.clear();
      entries.forEach((callback) => callback());
    }
  };
}

function createHeroHarness({
  profile = { isTvRuntime: true, isPerformanceConstrained: false, isLegacyTvRuntime: false },
  heroDelayMs = 120,
  hydrationScrollActive = false,
  verticalScrollActive = false,
  trackHorizontalScrollActive = false,
  lastHomeInputAt = 0,
  initialNow = 10000
} = {}) {
  const scheduler = createFakeTimers();
  const calls = {
    preloads: [],
    applies: [],
    enriches: [],
    metadata: [],
    adjacents: []
  };
  let scrollHydrationActive = hydrationScrollActive;
  let scrollVerticalActive = verticalScrollActive;
  let trackScrollActive = trackHorizontalScrollActive;
  let nowMs = initialNow;

  const context = vm.createContext({
    console,
    Date: { now: () => nowMs },
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    requestAnimationFrame: scheduler.requestAnimationFrame,
    cancelAnimationFrame: scheduler.cancelAnimationFrame,
    internals: {
      MODERN_HOME_CONSTANTS: {
        heroFocusDelayMs: heroDelayMs,
        heroRapidNavThresholdMs: 130,
        heroRapidSettleMs: heroDelayMs,
        verticalScrollSettlePollMs: 60
      },
      shouldEnrichModernHero: (hero) => Boolean(hero?.needsEnrich),
      preloadHeroAssets: (hero) => {
        calls.preloads.push(hero.id);
        return Promise.resolve();
      },
      buildHeroIdentity: (hero) => (hero ? `${hero.type || "movie"}:${hero.id || ""}` : "")
    },
    getTvRuntimePerformanceProfile: () => profile
  });
  context.globalThis = context;
  vm.runInContext(
    `${policySource}\n${source04}\n${source10}\nglobalThis.api = { ...createHomeScreenMethods04(), ...createHomeScreenMethods10() };`,
    context
  );

  // Real classList semantics: add() and remove() always write the attribute,
  // toggle(name, force) only when the state changes.
  const heroClasses = new Set();
  const heroClassWrites = [];
  const write = (name, present) => {
    if (present) heroClasses.add(name);
    else heroClasses.delete(name);
    heroClassWrites.push(present);
  };
  const heroNode = {
    classList: {
      add: (name) => write(name, true),
      remove: (name) => write(name, false),
      toggle(name, force) {
        if (heroClasses.has(name) !== force) write(name, force);
      }
    }
  };
  const trackNode = { id: "track-1" };
  const card = {
    isConnected: true,
    closest: (selector) => (selector === ".home-track, .home-grid-track" ? trackNode : null),
    hero: {
      id: "tt100",
      type: "movie",
      name: "Next Hero",
      poster: "poster.jpg",
      background: "background.jpg",
      needsEnrich: true
    },
    classList: { contains: (name) => name === "focused" }
  };

  const screen = Object.assign(Object.create(context.api), {
    layoutMode: "modern",
    lastHomeInputAt,
    heroCandidates: [card.hero],
    heroItem: { id: "tt001", type: "movie", name: "Prev Hero" },
    container: {
      querySelector: (selector) => (selector === ".home-modern-hero-card" ? heroNode : null)
    },
    isLegacyTvRuntime: () => Boolean(profile.isLegacyTvRuntime),
    isModernVerticalScrollActive: () => scrollVerticalActive,
    isModernHydrationScrollActive: () => scrollHydrationActive,
    isScrollAnimationActive: (container, axis) =>
      container === trackNode && axis === "x" && trackScrollActive,
    getCurrentFocusedNode: () => card,
    getNodeHeroSource: (node) => node?.hero || null,
    syncCollectionHeroMedia() {},
    applyHeroToDom() {
      calls.applies.push({
        id: this.heroItem?.id,
        enriching: this.heroItem?.heroMetaEnriching
      });
    },
    enrichCurrentHeroAsync(hero, focusToken, options) {
      calls.enriches.push({ id: hero.id, focusToken, options });
      options.loadMetadata(hero);
      return Promise.resolve();
    },
    fetchHeroMetadata(hero, itemType, options) {
      calls.metadata.push({ id: hero.id, itemType, focused: options.focused });
      return Promise.resolve([null, null]);
    },
    preloadAdjacentHero(node) {
      calls.adjacents.push(node);
      return Promise.resolve();
    }
  });

  return {
    screen,
    card,
    calls,
    scheduler,
    heroClassWrites,
    setNow(next) {
      nowMs = next;
    },
    advanceNow(deltaMs) {
      nowMs += deltaMs;
    },
    setHydrationScrollActive(next) {
      scrollHydrationActive = next;
    },
    setVerticalScrollActive(next) {
      scrollVerticalActive = next;
    },
    setTrackHorizontalScrollActive(next) {
      trackScrollActive = next;
    }
  };
}

test("full modern TV mode defers hero commit and preload until horizontal camera scroll settles", () => {
  const harness = createHeroHarness({
    profile: { isTvRuntime: true, isPerformanceConstrained: false, isLegacyTvRuntime: false },
    hydrationScrollActive: true,
    verticalScrollActive: false
  });

  harness.screen.scheduleModernHeroUpdate(harness.card, { deferUntilVerticalSettle: false });
  // Initial delay timer + preload timer fire while horizontal spring scroll is active.
  harness.scheduler.flushTimers();
  harness.scheduler.flushRafs();
  assert.equal(harness.calls.preloads.length, 0, "preload waits for horizontal camera settle");
  assert.equal(
    harness.calls.applies.length,
    0,
    "applyHeroToDom waits for horizontal camera settle"
  );
  assert.equal(harness.calls.enriches.length, 0, "enrichment waits for camera settle");
  assert.equal(harness.calls.metadata.length, 0, "the request waits for camera settle");

  // Still polling on next tick while scroll remains active.
  harness.scheduler.flushTimers();
  harness.scheduler.flushRafs();
  assert.equal(harness.calls.applies.length, 0);

  // Camera scroll settles -> preload + hero commit proceed on the next poll + rAF.
  harness.setHydrationScrollActive(false);
  harness.scheduler.flushTimers();
  harness.scheduler.flushRafs();
  assert.deepEqual(
    harness.calls.preloads,
    [],
    "the raw catalog artwork is not preloaded while enrichment is pending"
  );
  assert.deepEqual(harness.calls.applies, [{ id: "tt100", enriching: true }]);
  assert.equal(
    harness.calls.enriches.length,
    1,
    "enrichment follows the commit with no second wait"
  );
  assert.equal(harness.screen.heroEnrichDwellTimer || null, null);
  assert.equal(harness.calls.enriches[0].id, "tt100");
  assert.deepEqual(harness.calls.metadata, [{ id: "tt100", itemType: "movie", focused: true }]);
  harness.scheduler.flushTimers();
  assert.deepEqual(
    harness.calls.adjacents,
    [harness.card],
    "the neighbour follows the settled title"
  );
});

for (const isLegacyTvRuntime of [true, false]) {
  test(`constrained TV commits the hero after the row slide, legacy ${isLegacyTvRuntime} (#2633)`, () => {
    const harness = createHeroHarness({
      profile: { isTvRuntime: true, isPerformanceConstrained: true, isLegacyTvRuntime },
      trackHorizontalScrollActive: true
    });

    harness.screen.scheduleModernHeroUpdate(harness.card);
    for (let poll = 0; poll < 3; poll += 1) {
      harness.scheduler.flushTimers();
      harness.scheduler.flushRafs();
    }
    assert.equal(harness.calls.applies.length, 0, "the hero waits while the row slides");

    harness.setTrackHorizontalScrollActive(false);
    harness.scheduler.flushTimers();
    harness.scheduler.flushRafs();
    assert.deepEqual(harness.calls.applies, [{ id: "tt100", enriching: true }]);
  });
}

test("full TV requests the details while the focus settles, once per title (#2501)", () => {
  const harness = createHeroHarness({ heroDelayMs: 450 });
  const firePreload = () => {
    const { heroBackdropPreloadTimer: id } = harness.screen;
    const { callback, delay } = harness.scheduler.timers.get(id);
    harness.scheduler.timers.delete(id);
    callback();
    return delay;
  };

  harness.screen.scheduleModernHeroUpdate(harness.card);
  assert.equal(firePreload(), 370);
  assert.equal(harness.calls.metadata.length, 1, "requested before the hero commit");
  assert.equal(harness.calls.applies.length, 0);
  harness.scheduler.flushTimers();
  harness.scheduler.flushRafs();
  assert.equal(harness.calls.enriches.length, 1);
  assert.equal(harness.calls.metadata.length, 1, "the enrichment reuses the early request");

  const constrained = createHeroHarness({
    profile: { isTvRuntime: true, isPerformanceConstrained: true, isLegacyTvRuntime: false }
  });
  constrained.screen.scheduleModernHeroUpdate(constrained.card);
  constrained.scheduler.flushTimers();
  constrained.scheduler.flushRafs();
  assert.equal(constrained.calls.metadata.length, 0, "constrained TVs wait for the dwell");
});

test("the hero copy is hidden once per run of rapid presses, not on every press (#2961)", () => {
  const harness = createHeroHarness();
  const press = (at) => {
    harness.setNow(at);
    harness.screen.scheduleModernHeroUpdate(harness.card);
  };
  [10000, 10050, 10100, 10150].forEach(press);
  assert.deepEqual(harness.heroClassWrites, [true]);
  [10400, 10800].forEach(press);
  assert.deepEqual(harness.heroClassWrites, [true, false], "a slower press shows it again");
  press(10850);
  harness.screen.cancelPendingHeroFocus();
  assert.deepEqual(harness.heroClassWrites, [true, false, true, false]);
});

test("cancelling pending hero focus on TV aborts the enrichment dwell", () => {
  const harness = createHeroHarness({
    profile: { isTvRuntime: true, isPerformanceConstrained: true, isLegacyTvRuntime: false },
    hydrationScrollActive: false
  });

  harness.screen.scheduleModernHeroUpdate(harness.card);
  harness.scheduler.flushTimers();
  harness.scheduler.flushRafs();
  assert.equal(harness.calls.applies.length, 1);
  assert.equal(harness.calls.enriches.length, 0);
  assert.ok(harness.screen.heroEnrichDwellTimer);

  harness.screen.cancelPendingHeroFocus();
  assert.equal(harness.screen.heroEnrichDwellTimer, null);
  harness.scheduler.flushTimers();
  assert.equal(harness.calls.enriches.length, 0, "cancelled focus never fires enrichment fetches");
  assert.equal(harness.calls.adjacents.length, 0, "cancelled focus never preloads a neighbour");
});

test("non-TV horizontal scheduleModernHeroUpdate keeps immediate commit and enrichment timing", () => {
  const harness = createHeroHarness({
    profile: { isTvRuntime: false, isPerformanceConstrained: false, isLegacyTvRuntime: false },
    hydrationScrollActive: true,
    verticalScrollActive: false
  });

  harness.screen.scheduleModernHeroUpdate(harness.card, { deferUntilVerticalSettle: false });
  harness.scheduler.flushTimers();
  harness.scheduler.flushRafs();
  assert.deepEqual(harness.calls.applies, [{ id: "tt100", enriching: true }]);
  assert.equal(harness.calls.enriches.length, 1, "non-TV enrichment fires immediately on commit");
  assert.equal(harness.screen.heroEnrichDwellTimer || null, null);
});

test("legacy TV keeps its short preload and commit timing", () => {
  const harness = createHeroHarness({
    profile: { isTvRuntime: true, isPerformanceConstrained: false, isLegacyTvRuntime: true },
    heroDelayMs: 150,
    lastHomeInputAt: 10000
  });

  harness.screen.scheduleModernHeroUpdate(harness.card);
  const preloadTimer = Array.from(harness.scheduler.timers.values()).find(
    (entry) => entry.id === harness.screen.heroBackdropPreloadTimer
  );
  const commitTimer = Array.from(harness.scheduler.timers.values()).find(
    (entry) => entry.id === harness.screen.heroFocusDelayTimer
  );
  assert.equal(preloadTimer?.delay, 70, "legacy preload stays ahead of the hero commit");
  assert.equal(commitTimer?.delay, 150);

  harness.scheduler.flushTimers();
  harness.scheduler.flushRafs();
  assert.deepEqual(
    harness.calls.preloads,
    [],
    "legacy TV also waits for the enriched hero instead of preloading catalog artwork"
  );
  assert.deepEqual(harness.calls.applies, [{ id: "tt100", enriching: true }]);
});

test("constrained TV keeps heroMetaEnriching true and waits constrained dwell before enrichment", () => {
  const harness = createHeroHarness({
    profile: { isTvRuntime: true, isPerformanceConstrained: true, isLegacyTvRuntime: false },
    hydrationScrollActive: false
  });

  harness.screen.scheduleModernHeroUpdate(harness.card);
  harness.advanceNow(150);
  harness.scheduler.flushTimers();
  harness.scheduler.flushRafs();
  assert.deepEqual(harness.calls.applies, [{ id: "tt100", enriching: true }]);
  assert.equal(harness.calls.enriches.length, 0);
  const enrichTimer = Array.from(harness.scheduler.timers.values()).find(
    (entry) => entry.id === harness.screen.heroEnrichDwellTimer
  );
  assert.equal(enrichTimer?.delay, 350, "the time spent settling counts towards the 500 ms rest");
});

test("card artwork never stands in for the hero backdrop while enrichment is pending (#1999)", () => {
  for (const isPerformanceConstrained of [true, false]) {
    for (const artwork of [
      { poster: "poster.jpg", background: "poster.jpg" },
      { poster: "poster.jpg", landscapePoster: "wide.jpg", background: "wide.jpg" },
      { poster: "", landscapePoster: "", background: "" }
    ]) {
      const harness = createHeroHarness({
        profile: { isTvRuntime: true, isPerformanceConstrained, isLegacyTvRuntime: false }
      });
      Object.assign(harness.card.hero, artwork);
      harness.screen.scheduleModernHeroUpdate(harness.card);
      harness.scheduler.flushTimers();
      harness.scheduler.flushRafs();
      assert.deepEqual(harness.calls.applies, [{ id: "tt100", enriching: true }]);
      harness.scheduler.flushTimers();
      assert.equal(harness.calls.enriches.length, 1);
    }
  }
});

test("modern hero description bounds wait for camera scroll before measuring", () => {
  const scheduler = createFakeTimers();
  class HTMLElement {}
  let computedStyleReads = 0;
  let rectReads = 0;
  let scrollActive = true;

  const context = vm.createContext({
    HTMLElement,
    document: {
      body: { classList: { contains: () => false } },
      documentElement: { classList: { contains: () => false } }
    },
    getComputedStyle: (node) => {
      computedStyleReads += 1;
      return (
        node.computedStyle || {
          lineHeight: "28px",
          fontSize: "20px",
          rowGap: "10px",
          display: "block"
        }
      );
    },
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    requestAnimationFrame: scheduler.requestAnimationFrame,
    cancelAnimationFrame: scheduler.cancelAnimationFrame,
    registerHomeDomNodes: () => {},
    getTrailerMountGraceMs: () => 0,
    internals: {
      MODERN_HOME_CONSTANTS: { verticalScrollSettlePollMs: 60 },
      applyTrailerAudioPreferences: (v) => v,
      getTvRuntimePerformanceProfile: () => ({ isTvRuntime: true, isPerformanceConstrained: false })
    }
  });
  context.globalThis = context;
  vm.runInContext(`${source14}\nglobalThis.api = createHomeScreenMethods14();`, context);

  const titleSibling = new HTMLElement();
  titleSibling.className = "home-hero-brand";
  titleSibling.textContent = "Movie Title";
  titleSibling.getBoundingClientRect = () => {
    rectReads += 1;
    return { height: 60 };
  };

  const description = new HTMLElement();
  description.className = "home-hero-description";
  description.textContent = "A long synopsis";
  description.style = { maxHeight: "", webkitLineClamp: "" };
  description.classList = { contains: () => false };

  const copy = new HTMLElement();
  copy.className = "home-modern-hero-copy";
  copy.clientWidth = 800;
  copy.clientHeight = 200;
  copy.children = [titleSibling, description];
  description.closest = (selector) => (selector === ".home-modern-hero-copy" ? copy : null);

  const heroNode = new HTMLElement();
  heroNode.classList = { contains: (name) => name === "home-hero-card" };
  heroNode.querySelector = (selector) =>
    selector === ".home-hero-description" ? description : null;

  const container = new HTMLElement();
  container.classList = { contains: () => false };
  container.querySelectorAll = (selector) => (selector === ".home-hero-card" ? [heroNode] : []);

  const screen = Object.assign(Object.create(context.api), {
    container,
    layoutMode: "modern",
    isPerformanceConstrained: () => false,
    isModernHydrationScrollActive: () => scrollActive
  });

  // 1. Camera scroll active: no rAF bounds measurement, only a settle poll.
  screen.scheduleHomeTruncationUpdate();
  assert.equal(scheduler.rafs.size, 0, "must defer rAF while camera scroll is active");
  assert.equal(scheduler.timers.size, 1, "settle poll timer armed during scroll");
  assert.equal(computedStyleReads, 0);
  assert.equal(rectReads, 0);

  scheduler.flushTimers();
  assert.equal(scheduler.rafs.size, 0, "continues waiting while scroll stays active");

  // 2. Camera scroll settles: measure once and apply the four-line clamp.
  scrollActive = false;
  scheduler.flushTimers();
  assert.equal(scheduler.rafs.size, 1, "schedules rAF once camera scroll settles");
  scheduler.flushRafs();
  assert.ok(computedStyleReads > 0);
  assert.ok(rectReads > 0);
  assert.equal(description.style.webkitLineClamp, "4");

  // 3. A newer hero copy replaces the pending measurement with fresh content.
  description.textContent = "A different synopsis";
  const prevComputedReads = computedStyleReads;
  const prevRectReads = rectReads;
  screen.scheduleHomeTruncationUpdate();
  scheduler.flushRafs();
  assert.ok(computedStyleReads > prevComputedReads);
  assert.ok(rectReads > prevRectReads);
});

test("focusNode skips redundant vertical visibility check on same-row horizontal moves and aligns camera settle flags", () => {
  const context = vm.createContext({
    internals: {
      HOME_PERF_DEBUG: false,
      homePerfNow: () => 0,
      logHomePerf: () => {},
      groupNodesByOffsetTop: () => []
    }
  });
  context.globalThis = context;
  vm.runInContext(`${source18}\nglobalThis.api = createHomeScreenMethods18();`, context);

  const rowSection = { id: "row-1" };
  const makeCard = (id, anchor) => {
    const classes = new Set();
    return {
      id,
      anchor,
      dataset: { navZone: "main" },
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        contains: (name) => classes.has(name)
      }
    };
  };
  const cardA = makeCard("a", rowSection);
  const cardB = makeCard("b", rowSection);
  const cardOtherRow = makeCard("c", { id: "row-2" });
  const sidebarNode = {
    id: "side",
    anchor: null,
    dataset: { navZone: "sidebar" },
    classList: { add() {}, remove() {}, contains: () => false }
  };
  sidebarNode.anchor = sidebarNode;

  let constrained = false;
  let legacyTv = false;
  const calls = {
    vertical: [],
    horizontal: [],
    heroUpdates: [],
    posterFlows: [],
    movingRowPasses: 0,
    retries: [],
    hydrationOptions: []
  };

  const screen = Object.assign(Object.create(context.api), {
    layoutMode: "modern",
    scheduleMovingRowArtwork() {
      calls.movingRowPasses += 1;
    },
    retryFailedHomeArtwork(node) {
      calls.retries.push(node.id);
    },
    refreshPendingHomeTrailerCleanup() {},
    getExpandedPosterScrollAdjustments: () => ({ horizontal: 0, vertical: 0 }),
    focusWithoutAutoScroll() {},
    setCurrentFocusedNode() {},
    isPerformanceConstrained: () => constrained,
    isLegacyTvRuntime: () => legacyTv,
    shouldUseImmediateFocusScroll: () => constrained,
    scheduleHomeLazyImageHydration(target, options) {
      calls.hydrationOptions.push({ id: target.id, ...options });
    },
    isCollectionFolderNode: () => false,
    setSidebarExpanded() {},
    isSidebarNode: (node) => node?.dataset?.navZone === "sidebar",
    isMainNode: (node) => node?.dataset?.navZone === "main",
    rememberMainRowFocus() {},
    shouldDeferContinueWatchingFocusEffects: () => false,
    scheduleModernCameraFollow: () => false,
    getMainFocusAnchor: (node) => node?.anchor || null,
    ensureTrackHorizontalVisibility(target, direction) {
      calls.horizontal.push({ id: target.id, direction });
    },
    ensureMainVerticalVisibility(target, direction) {
      calls.vertical.push({ id: target.id, direction });
    },
    scheduleModernTrackPaginationForFocus() {},
    ensureContinueWatchingRenderAhead() {},
    scheduleModernHeroUpdate(target, options) {
      calls.heroUpdates.push({ id: target.id, options });
    },
    scheduleFocusedPosterFlow(target, options) {
      calls.posterFlows.push({ id: target.id, options });
    }
  });

  // Same-row horizontal move in full modern mode skips vertical visibility & defers hero/poster flow.
  screen.focusNode(cardA, cardB, "right");
  assert.equal(calls.horizontal.length, 1);
  assert.equal(
    calls.vertical.length,
    0,
    "same-row horizontal move skips ensureMainVerticalVisibility"
  );
  assert.equal(calls.heroUpdates.at(-1).id, "b");
  assert.equal(calls.heroUpdates.at(-1).options.deferUntilVerticalSettle, true);
  assert.equal(calls.posterFlows.at(-1).id, "b");
  assert.equal(calls.posterFlows.at(-1).options.deferUntilVerticalSettle, true);

  assert.equal(calls.retries.at(-1), "b", "focusing a failed card requeues its artwork");
  assert.equal(
    calls.hydrationOptions.at(-1).viewportChanged,
    false,
    "a same-row horizontal move keeps the focused-row pass"
  );

  // Entering main from sidebar still aligns vertical visibility.
  screen.focusNode(sidebarNode, cardA, "right");
  assert.equal(
    calls.vertical.length,
    1,
    "sidebar -> main entry keeps ensureMainVerticalVisibility"
  );
  assert.equal(
    calls.hydrationOptions.at(-1).viewportChanged,
    false,
    "sidebar focus does not request a Home viewport scan"
  );

  // Vertical move keeps ensureMainVerticalVisibility and deferUntilVerticalSettle: true.
  screen.focusNode(cardA, cardOtherRow, "down");
  assert.equal(calls.vertical.length, 2);
  assert.equal(calls.heroUpdates.at(-1).id, "c");
  assert.equal(calls.heroUpdates.at(-1).options.deferUntilVerticalSettle, true);
  assert.equal(
    calls.hydrationOptions.at(-1).viewportChanged,
    true,
    "a vertical move must rescan the rows the camera reveals after settling"
  );

  // Only a horizontal press that restarts a pending settle wait loads the moving row.
  assert.equal(calls.movingRowPasses, 0, "isolated presses keep the settled pass only");
  screen.homeLazyImageHydrationSettleTimer = 1;
  screen.focusNode(cardA, cardOtherRow, "down");
  assert.equal(calls.movingRowPasses, 0);
  screen.focusNode(cardA, cardB, "right");
  assert.equal(calls.movingRowPasses, 1);

  // Constrained TV horizontal move keeps deferUntilVerticalSettle: false.
  constrained = true;
  screen.focusNode(cardA, cardB, "right");
  assert.equal(calls.heroUpdates.at(-1).id, "b");
  assert.equal(calls.heroUpdates.at(-1).options.deferUntilVerticalSettle, false);
  assert.equal(calls.posterFlows.at(-1).id, "b");
  assert.equal(calls.posterFlows.at(-1).options.deferUntilVerticalSettle, false);
  assert.equal(calls.movingRowPasses, 1, "constrained TVs already load on every press");
});

test("TV browsing cadence stretches hero delay, pushes preloadDelay past 370ms, and honors track scroll + input quiet", () => {
  const harness = createHeroHarness({
    profile: { isTvRuntime: true, isPerformanceConstrained: false, isLegacyTvRuntime: false },
    heroDelayMs: 450,
    hydrationScrollActive: false,
    trackHorizontalScrollActive: true,
    lastHomeInputAt: 10000,
    initialNow: 10000
  });

  // First key: keeps 450ms focus delay and schedules preload at 370ms (outside 350ms frame-pace window).
  harness.screen.scheduleModernHeroUpdate(harness.card);
  const firstPreloadTimer = Array.from(harness.scheduler.timers.values()).find(
    (entry) => entry.id === harness.screen.heroBackdropPreloadTimer
  );
  const firstCommitTimer = Array.from(harness.scheduler.timers.values()).find(
    (entry) => entry.id === harness.screen.heroFocusDelayTimer
  );
  assert.equal(firstPreloadTimer?.delay, 370);
  assert.equal(firstCommitTimer?.delay, 450);

  // Follow-up browsing key within 1400ms uses 520ms delay and 440ms preloadDelay (440 > 370ms quiet, 520 + 400ms fade < 1000ms).
  harness.advanceNow(900);
  harness.screen.lastHomeInputAt = 10900;
  harness.screen.scheduleModernHeroUpdate(harness.card);
  const browsePreloadTimer = Array.from(harness.scheduler.timers.values()).find(
    (entry) => entry.id === harness.screen.heroBackdropPreloadTimer
  );
  const browseCommitTimer = Array.from(harness.scheduler.timers.values()).find(
    (entry) => entry.id === harness.screen.heroFocusDelayTimer
  );
  assert.equal(browsePreloadTimer?.delay, 440);
  assert.equal(browseCommitTimer?.delay, 520);

  // Even after input quiet passes, active horizontal track scroll keeps hero preload/commit deferred.
  harness.advanceNow(400);
  harness.scheduler.flushTimers();
  harness.scheduler.flushRafs();
  assert.equal(harness.calls.preloads.length, 0);
  assert.equal(harness.calls.applies.length, 0);

  harness.setTrackHorizontalScrollActive(false);
  harness.scheduler.flushTimers();
  harness.scheduler.flushRafs();
  assert.deepEqual(harness.calls.preloads, []);
  assert.deepEqual(harness.calls.applies, [{ id: "tt100", enriching: true }]);
});

test("focusNode defers collection GIF hydration into 380ms timer on bounded TV and rAF on desktop", () => {
  const scheduler = createFakeTimers();
  const context = vm.createContext({
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    requestAnimationFrame: scheduler.requestAnimationFrame,
    cancelAnimationFrame: scheduler.cancelAnimationFrame,
    internals: {
      HOME_PERF_DEBUG: false,
      homePerfNow: () => 0,
      logHomePerf: () => {},
      groupNodesByOffsetTop: () => []
    }
  });
  context.globalThis = context;
  vm.runInContext(`${source18}\nglobalThis.api = createHomeScreenMethods18();`, context);

  const rowSection = { id: "row-collection" };
  const makeCard = (id, collectionFolder = false) => {
    const classes = new Set();
    return {
      id,
      anchor: rowSection,
      collectionFolder,
      isConnected: true,
      dataset: { navZone: "main" },
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        contains: (name) => classes.has(name)
      }
    };
  };
  const regularCard = makeCard("regular", false);
  const collectionCardA = makeCard("col-a", true);
  const collectionCardB = makeCard("col-b", true);
  let activeFocus = regularCard;
  let boundedTv = true;
  const gifHydrations = [];
  let posterFlowCalls = 0;

  const screen = Object.assign(Object.create(context.api), {
    layoutMode: "modern",
    refreshPendingHomeTrailerCleanup() {},
    getExpandedPosterScrollAdjustments: () => ({ horizontal: 0, vertical: 0 }),
    focusWithoutAutoScroll() {},
    getCurrentFocusedNode: () => activeFocus,
    setCurrentFocusedNode(node) {
      activeFocus = node;
    },
    isPerformanceConstrained: () => false,
    isLegacyTvRuntime: () => false,
    shouldUseImmediateFocusScroll: () => false,
    shouldUseBoundedHomeImageHydration: () => boundedTv,
    scheduleHomeLazyImageHydration() {},
    isCollectionFolderNode: (node) => Boolean(node?.collectionFolder),
    hydrateCollectionFocusGif(node, active) {
      gifHydrations.push({ id: node.id, active });
    },
    setSidebarExpanded() {},
    isSidebarNode: () => false,
    isMainNode: () => true,
    rememberMainRowFocus() {},
    shouldDeferContinueWatchingFocusEffects: () => false,
    scheduleModernCameraFollow: () => false,
    getMainFocusAnchor: (node) => node?.anchor || null,
    ensureTrackHorizontalVisibility() {},
    ensureMainVerticalVisibility() {},
    scheduleModernTrackPaginationForFocus() {},
    ensureContinueWatchingRenderAhead() {},
    scheduleModernHeroUpdate() {},
    cancelFocusedPosterFlow() {},
    clearFocusedPosterFlowState() {},
    scheduleFocusedPosterFlow() {
      posterFlowCalls += 1;
    }
  });

  // Bounded TV defers collection GIF hydration into a 380ms timer (outside 350ms frame-pace window).
  screen.focusNode(regularCard, collectionCardA, "right");
  assert.equal(gifHydrations.length, 0, "must not hydrate collection GIF synchronously in keydown");
  assert.equal(
    posterFlowCalls,
    0,
    "must not re-enter sync scheduleFocusedPosterFlow for collection targets"
  );
  assert.equal(scheduler.rafs.size, 0);
  assert.equal(scheduler.timers.size, 1);
  assert.equal(Array.from(scheduler.timers.values())[0].delay, 380);

  // Rapid move before 380ms timer fires cancels collectionCardA's pending hydration.
  screen.focusNode(collectionCardA, collectionCardB, "right");
  assert.equal(gifHydrations.length, 0);
  assert.equal(scheduler.timers.size, 1);

  scheduler.flushTimers();
  assert.equal(gifHydrations.length, 1);
  assert.equal(gifHydrations[0].id, "col-b");
  assert.equal(gifHydrations[0].active, true);

  // Desktop / non-bounded mode falls back to rAF deferral (still 0 sync reads on keydown).
  boundedTv = false;
  screen.focusNode(collectionCardB, collectionCardA, "left");
  assert.equal(scheduler.rafs.size, 1);
  scheduler.flushRafs();
  assert.equal(gifHydrations.length, 2);
  assert.equal(gifHydrations[1].id, "col-a");
});

test("focusNode skips track horizontal alignment and origin pagination only when the row can scroll", () => {
  const context = vm.createContext({
    internals: {
      HOME_PERF_DEBUG: false,
      homePerfNow: () => 0,
      logHomePerf: () => {},
      groupNodesByOffsetTop: () => []
    }
  });
  context.globalThis = context;
  vm.runInContext(`${source18}\nglobalThis.api = createHomeScreenMethods18();`, context);

  const trackAtOrigin = { scrollLeft: 0 };
  const scrolledTrack = { scrollLeft: 120 };
  const makeCard = (id, navRow, navCol, track, anchor) => {
    const classes = new Set();
    return {
      id,
      anchor,
      dataset: { navZone: "main", navRow: String(navRow), navCol: String(navCol) },
      closest: (selector) => (selector === ".home-track" ? track : null),
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        contains: (name) => classes.has(name)
      }
    };
  };

  const row1 = { id: "r1" };
  const row2 = { id: "r2" };
  const row3 = { id: "r3" };
  const r1c0 = makeCard("r1c0", 0, 0, trackAtOrigin, row1);
  const r1c1 = makeCard("r1c1", 0, 1, trackAtOrigin, row1);
  const r2c0 = makeCard("r2c0", 1, 0, trackAtOrigin, row2);
  const r2c2 = makeCard("r2c2", 1, 2, trackAtOrigin, row2);
  const r3c0 = makeCard("r3c0", 2, 0, trackAtOrigin, row3);
  const r1c0Scrolled = makeCard("r1c0s", 0, 0, scrolledTrack, row1);

  let horizCalls = 0;
  let paginationCalls = 0;
  const screen = Object.assign(Object.create(context.api), {
    layoutMode: "modern",
    navModel: { rows: [[r1c0, r1c1], [r2c0, r2c2], [r3c0]] },
    refreshPendingHomeTrailerCleanup() {},
    getExpandedPosterScrollAdjustments: () => ({ horizontal: 0, vertical: 0 }),
    focusWithoutAutoScroll() {},
    setCurrentFocusedNode() {},
    isPerformanceConstrained: () => false,
    isLegacyTvRuntime: () => false,
    shouldUseImmediateFocusScroll: () => false,
    scheduleHomeLazyImageHydration() {},
    isCollectionFolderNode: () => false,
    setSidebarExpanded() {},
    isSidebarNode: () => false,
    isMainNode: () => true,
    rememberMainRowFocus() {},
    shouldDeferContinueWatchingFocusEffects: () => false,
    scheduleModernCameraFollow: () => false,
    getMainFocusAnchor: (node) => node?.anchor || null,
    ensureTrackHorizontalVisibility() {
      horizCalls += 1;
    },
    ensureMainVerticalVisibility() {},
    scheduleModernTrackPaginationForFocus() {
      paginationCalls += 1;
    },
    ensureContinueWatchingRenderAhead() {},
    scheduleModernHeroUpdate() {},
    scheduleFocusedPosterFlow() {}
  });

  // 1. Vertical move to navCol=0 with scrollLeft<=1 skips both horizontal align & pagination.
  screen.focusNode(r1c0, r2c0, "down");
  assert.equal(horizCalls, 0);
  assert.equal(paginationCalls, 0);

  // 2. Vertical move to navCol>0 keeps both horizontal align & pagination.
  screen.focusNode(r1c0, r2c2, "down");
  assert.equal(horizCalls, 1);
  assert.equal(paginationCalls, 1);

  // 3. Vertical move to navCol=0 when track.scrollLeft > 1 still aligns horizontally.
  screen.focusNode(r2c0, r1c0Scrolled, "up");
  assert.equal(horizCalls, 2);
  assert.equal(paginationCalls, 1);

  // 4. Horizontal move back to navCol=0 keeps both horizontal align & pagination.
  screen.focusNode(r2c2, r2c0, "left");
  assert.equal(horizCalls, 3);
  assert.equal(paginationCalls, 2);

  // 5. A single-card row cannot paginate by moving right, so the origin fetch stays.
  screen.focusNode(r1c0, r3c0, "down");
  assert.equal(horizCalls, 3, "origin horizontal alignment is still redundant");
  assert.equal(paginationCalls, 3, "single-card rows keep the origin pagination request");
});
