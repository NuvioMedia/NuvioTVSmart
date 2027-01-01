import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const {
  OlderNextUpSeedCheckStore,
  buildWatchedNextUpEvidence,
  didOlderNextUpSeedProduceCard,
  isOlderNextUpSeedChecked,
  keepsOlderNextUpItem,
  mergeOlderNextUpItems,
  nextUpSeedKey,
  selectOlderNextUpItems,
  withoutAdvancedNextUpCards,
  withoutWatchedNextUpCards
} = await import("./continueWatchingStability.js");

const source = (await readFile(new URL("./homeOlderNextUpPass.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");

const sortForDisplay = (items = []) =>
  [...items].sort(
    (left, right) =>
      Number(right?.sortTimestamp || right?.updatedAt || 0) -
      Number(left?.sortTimestamp || left?.updatedAt || 0)
  );

const signature = (items = []) =>
  (items || []).map((item) => `${item.contentId}:${item.isReleaseAlert ? 1 : 0}`).join("|");

function createPassEnv({
  results = {},
  checks = {},
  limit = 2,
  cutoffMs = 0,
  unresolved = []
} = {}) {
  const calls = [];
  const saves = [];
  const screen = {
    continueWatchingDisplay: [
      { contentId: "in-progress", title: "In progress", updatedAt: 1000, isNextUp: false }
    ],
    olderNextUpItems: [],
    allProgress: [],
    continueWatching: [],
    watchedItems: [],
    layoutPrefs: { showUnairedNextUp: true, continueWatchingSortMode: "default" },
    persisted: 0,
    rendered: 0,
    buildNextUpItems: async ({ nextUpProgressCandidates = [], unresolvedContentIds } = {}) => {
      calls.push(nextUpProgressCandidates.map((seed) => seed.contentId));
      unresolved.forEach((contentId) => unresolvedContentIds.add(contentId));
      return nextUpProgressCandidates.flatMap((seed) => results[seed.contentId] || []);
    },
    persistContinueWatchingSnapshot: () => {
      screen.persisted += 1;
    },
    scheduleContinueWatchingReleaseRefresh: () => {},
    requestBackgroundRender: () => {
      screen.rendered += 1;
    }
  };
  const context = vm.createContext({
    console,
    setTimeout,
    Date,
    ProfileManager: { getActiveProfileId: () => 1 },
    ContinueWatchingPreferences: { getDismissedNextUpKeys: () => [] },
    CW_MAX_NEXT_UP_LOOKUPS: limit,
    CW_MAX_VISIBLE_ITEMS: 50,
    CW_OLDER_NEXT_UP_START_DELAY_MS: 0,
    buildContinueWatchingSignature: signature,
    selectContinueWatchingDisplayItems: (items) => items,
    sortContinueWatchingItemsForDisplay: sortForDisplay,
    OlderNextUpSeedCheckStore: {
      all: () => JSON.parse(JSON.stringify(checks)),
      save: (next) => {
        saves.push(JSON.parse(JSON.stringify(next)));
        Object.keys(checks).forEach((key) => delete checks[key]);
        Object.assign(checks, JSON.parse(JSON.stringify(next)));
      }
    },
    buildWatchedNextUpEvidence,
    didOlderNextUpSeedProduceCard,
    isOlderNextUpSeedChecked,
    keepsOlderNextUpItem,
    mergeOlderNextUpItems,
    nextUpSeedKey,
    selectOlderNextUpItems,
    withoutWatchedNextUpCards
  });
  vm.runInContext(
    `${source}\nglobalThis.startPass = startHomeOlderNextUpPass;\nglobalThis.splitCandidates = splitNextUpCandidates;`,
    context
  );
  return {
    screen,
    calls,
    saves,
    split: (candidates, cutoffMs, maxRecent) =>
      context.splitCandidates(candidates, cutoffMs, maxRecent),
    start: (seeds, options = {}) =>
      context.startPass(screen, {
        seeds,
        olderSeedContentIds: new Set(seeds.map((seed) => seed.contentId)),
        cutoffMs,
        delayMs: 0,
        ...options
      })
  };
}

const seed = (contentId, episode = 1) => ({
  contentId,
  contentType: "series",
  season: 2,
  episode,
  updatedAt: 1000
});
const nextUp = (contentId, { alert = false, sortTimestamp = 1000 } = {}) => ({
  contentId,
  contentType: "series",
  title: contentId,
  poster: "poster.jpg",
  isNextUp: true,
  hasAired: true,
  isReleaseAlert: alert,
  sortTimestamp,
  seedSeason: 2,
  seedEpisode: 1
});

test("seeds outside the recent lookups are resolved in batches and their cards reach the row", async () => {
  const alert = nextUp("alert", { alert: true, sortTimestamp: 5000 });
  const normal = nextUp("normal", { sortTimestamp: 2000 });
  const env = createPassEnv({
    results: { alert: [alert], normal: [normal] },
    checks: { "checked:2:1": { at: Date.now(), card: false } }
  });
  const seeds = [seed("alert"), seed("checked"), seed("normal"), seed("none")];
  await env.start(seeds);

  assert.deepEqual(env.calls, [["alert", "normal"], ["none"]]);
  assert.deepEqual(env.screen.olderNextUpItems.map((item) => item.contentId).sort(), [
    "alert",
    "normal"
  ]);
  assert.deepEqual(
    env.screen.continueWatchingDisplay.map((item) => item.contentId),
    ["alert", "normal", "in-progress"]
  );
  assert.equal(env.screen.persisted, 1);
  assert.equal(env.screen.rendered, 1);
  assert.ok(env.saves.some((checked) => "normal:2:1" in checked));
});

test("the window keeps release alerts and drops the older next-up cards outside it", async () => {
  const cutoffMs = 3000;
  const alert = nextUp("alert", { alert: true, sortTimestamp: 5000 });
  const normal = nextUp("normal", { sortTimestamp: 2000 });
  const env = createPassEnv({
    results: { alert: [alert], normal: [normal] },
    cutoffMs
  });
  await env.start([seed("alert"), seed("normal")]);

  assert.deepEqual(
    env.screen.olderNextUpItems.map((item) => item.contentId),
    ["alert"]
  );
  assert.deepEqual(
    env.screen.continueWatchingDisplay.map((item) => item.contentId),
    ["alert", "in-progress"]
  );
});

test("the recent pass keeps the window's newest seeds and every other seed goes to the background pass", () => {
  const candidates = [
    { contentId: "new", updatedAt: 5000 },
    { contentId: "old-recent", updatedAt: 4000 },
    { contentId: "outside-window", updatedAt: 1000 }
  ];
  const env = createPassEnv({ limit: 1 });

  const all = env.split(candidates, 0, 1);
  assert.deepEqual(
    all.recent.map((entry) => entry.contentId),
    ["new"]
  );
  assert.deepEqual(
    all.older.map((entry) => entry.contentId),
    ["old-recent", "outside-window"]
  );

  const windowed = env.split(candidates, 3000, 1);
  assert.deepEqual(
    windowed.recent.map((entry) => entry.contentId),
    ["new"]
  );
  assert.deepEqual(
    windowed.older.map((entry) => entry.contentId),
    ["old-recent", "outside-window"]
  );
});

test("seeds already checked today are not looked up again", async () => {
  const env = createPassEnv({
    results: { alert: [nextUp("alert", { alert: true })] },
    checks: {
      "alert:2:1": { at: Date.now(), card: false },
      "none:2:1": { at: Date.now(), card: false }
    }
  });
  await env.start([seed("alert"), seed("none")]);
  assert.deepEqual(env.calls, []);
  assert.equal(env.screen.rendered, 0);
});

test("a checked seed is resolved again when its saved card is missing", async () => {
  const env = createPassEnv({
    results: { kept: [nextUp("kept", { alert: true })] },
    checks: {
      "kept:2:1": { at: Date.now(), card: true },
      "lost:2:1": { at: Date.now(), card: true }
    }
  });
  env.screen.olderNextUpItems = [nextUp("kept")];
  await env.start([seed("kept"), seed("lost")]);
  assert.deepEqual(env.calls, [["lost"]]);
});

test("changing the Continue Watching window looks the seeds up again", async () => {
  const env = createPassEnv({
    results: { normal: [nextUp("normal")] },
    checks: {
      "normal:2:1": { at: Date.now(), card: false, windowDays: 60 }
    }
  });
  await env.start([seed("normal")], { windowDays: 0 });
  assert.deepEqual(env.calls, [["normal"]]);
});

test("the pass does nothing without older seeds or once the load is gone", async () => {
  const env = createPassEnv();
  await env.start([]);
  await env.start([seed("alert")], { isCurrent: () => false });
  assert.deepEqual(env.calls, []);
});

test("a card survives only while its series still has a seed and was not dismissed", () => {
  const items = [
    nextUp("kept"),
    nextUp("no-seed"),
    nextUp("dismissed"),
    { contentId: "raw", isNextUp: false }
  ];
  const selected = selectOlderNextUpItems(
    items,
    new Set(["kept", "dismissed"]),
    new Set(["dismissed"]),
    true
  );
  assert.deepEqual(
    selected.map((item) => item.contentId),
    ["kept"]
  );
});

test("an unaired older card follows the Show Unaired Next Up setting", () => {
  const item = { ...nextUp("upcoming"), hasAired: false };
  assert.equal(selectOlderNextUpItems([item], new Set(["upcoming"]), new Set(), true).length, 1);
  assert.equal(selectOlderNextUpItems([item], new Set(["upcoming"]), new Set(), false).length, 0);
});

test("the older pass keeps release alerts and in-window cards only", () => {
  assert.equal(keepsOlderNextUpItem(nextUp("normal"), 0), true);
  assert.equal(keepsOlderNextUpItem(nextUp("alert", { alert: true }), 5000), true);
  assert.equal(keepsOlderNextUpItem(nextUp("recent", { sortTimestamp: 6000 }), 5000), true);
  assert.equal(keepsOlderNextUpItem(nextUp("old", { sortTimestamp: 1000 }), 5000), false);
});

test("a newer result replaces the card of the same series and keeps the others", () => {
  const before = [nextUp("show", { sortTimestamp: 1000 }), nextUp("other")];
  const after = mergeOlderNextUpItems(before, [
    nextUp("show", { alert: true, sortTimestamp: 9000 })
  ]);
  assert.deepEqual(
    after.map((item) => [item.contentId, item.isReleaseAlert]),
    [
      ["show", true],
      ["other", false]
    ]
  );
});

test("the check key follows the watched episode", () => {
  assert.equal(nextUpSeedKey(seed("show", 1)), "show:2:1");
  assert.notEqual(nextUpSeedKey(seed("show", 1)), nextUpSeedKey(seed("show", 2)));
  assert.equal(nextUpSeedKey({ contentId: " ", season: 1, episode: 1 }), "");
  assert.equal(isOlderNextUpSeedChecked({ at: Date.now(), card: true }), true);
  assert.equal(isOlderNextUpSeedChecked({ at: Date.now() - 2 * 24 * 60 * 60 * 1000 }), false);
  assert.equal(didOlderNextUpSeedProduceCard({ card: true }), true);
  assert.equal(didOlderNextUpSeedProduceCard({ at: Date.now() }), false);
});

test("the check store keeps a day of checks and forgets older ones", () => {
  const now = Date.now();
  OlderNextUpSeedCheckStore.save({
    "fresh:1:1": { at: now, card: true },
    "stale:1:1": { at: now - 2 * 24 * 60 * 60 * 1000, card: false }
  });
  const checks = OlderNextUpSeedCheckStore.all();
  assert.deepEqual(checks["fresh:1:1"], { at: now, card: true });
  assert.equal("stale:1:1" in checks, false);
});

test("a seed whose metadata did not load is looked up again after five minutes, not after a day", async () => {
  const checks = {};
  const env = createPassEnv({ checks, unresolved: ["down"] });
  await env.start([seed("down"), seed("none")]);
  assert.equal(checks["down:2:1"].unresolved, true);
  assert.equal(checks["none:2:1"].unresolved, undefined);

  await env.start([seed("down"), seed("none")]);
  assert.deepEqual(env.calls, [["down", "none"]]);

  Object.values(checks).forEach((entry) => {
    entry.at -= 6 * 60 * 1000;
  });
  await env.start([seed("down"), seed("none")]);
  assert.deepEqual(env.calls, [["down", "none"], ["down"]]);
});

test("a series the lookup finds nothing left for loses its card, one that did not load keeps it", async () => {
  const env = createPassEnv({ unresolved: ["down"] });
  const resume = { contentId: "resumed", title: "Resumed", updatedAt: 900, isNextUp: false };
  env.screen.continueWatchingDisplay = [nextUp("finished"), nextUp("down"), resume];
  env.screen.olderNextUpItems = [nextUp("finished"), nextUp("down")];
  await env.start([seed("finished", 9), seed("down", 9)]);

  assert.deepEqual(
    Array.from(env.screen.continueWatchingDisplay, (item) => item.contentId),
    ["down", "resumed"]
  );
  assert.deepEqual(
    Array.from(env.screen.olderNextUpItems, (item) => item.contentId),
    ["down"]
  );
  assert.equal(env.screen.persisted, 1);
  assert.equal(env.screen.rendered, 1);
});

test("a saved card goes once its series was watched past the episode it was built from", () => {
  const cards = [nextUp("same"), nextUp("episode"), nextUp("season"), nextUp("earlier")];
  const resume = { contentId: "episode", isNextUp: false };
  const kept = withoutAdvancedNextUpCards(
    [...cards, resume],
    [
      seed("same", 1),
      seed("episode", 2),
      { ...seed("season", 1), season: 3 },
      { ...seed("earlier", 9), season: 1 }
    ]
  );
  assert.deepEqual(
    kept.map((item) => item.contentId),
    ["same", "earlier", "episode"]
  );
});
