import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = (
  await readFile(
    new URL("./homeScreenMethods-25-build-episode-progress-index.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");

function createContext(getMetaFromAllAddons) {
  const context = vm.createContext({
    internals: {
      metaRepository: { getMetaFromAllAddons },
      CW_META_TIMEOUT_MS: 1800,
      findAbsoluteEpisodeAnchorIndex: () => -1,
      withTimeout: async (promise) => promise,
      getContinueWatchingMetaTimeout: (timeout) => timeout,
      isSeriesTypeForContinueWatching: (type) => type === "series",
      isCompletedForContinueWatching: () => false,
      shouldTreatAsInProgressForContinueWatching: () => false,
      episodeKey: (season, episode) => `${season}:${episode}`,
      normalizeEpisodeEntries: () => [],
      mapAbsoluteWatchedEpisodeKeys: () => new Set(),
      mapAbsoluteEpisodeProgress: (episodes, progress) => progress,
      shouldShowNextUpEpisodeForContinueWatching: () => true
    },
    watchProgressRepository: { isHiddenForContinueWatching: () => false }
  });
  context.globalThis = context;
  vm.runInContext(`${source}\nglobalThis.api = createHomeScreenMethods25();`, context);
  return context.api;
}

test("metadata candidates are probed one at a time and stop at the first hit", async () => {
  const calls = [];
  let active = 0;
  let maxActive = 0;
  const api = createContext(async (type, id) => {
    calls.push(`${type}:${id}`);
    active += 1;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    active -= 1;
    return calls.length === 1
      ? { status: "success", data: { id, type, name: `Meta ${id}` } }
      : { status: "error" };
  });

  const meta = await api.fetchMetaForContinueWatching("series", "tt100", 1800, ["tt200"]);

  assert.equal(meta.name, "Meta tt200");
  assert.deepEqual(calls, ["series:tt200"]);
  assert.equal(maxActive, 1);
});

test("a failed candidate falls through to the next one", async () => {
  const calls = [];
  const api = createContext(async (type, id) => {
    calls.push(`${type}:${id}`);
    return calls.length < 2
      ? { status: "error" }
      : { status: "success", data: { id, type, name: `Meta ${id}` } };
  });

  const meta = await api.fetchMetaForContinueWatching("series", "tt100", 1800, ["tt200"]);

  assert.equal(meta.name, "Meta tt100");
  assert.deepEqual(calls, ["series:tt200", "series:tt100"]);
});

test("every candidate is tried when none resolves, without overlapping requests", async () => {
  const calls = [];
  let active = 0;
  let maxActive = 0;
  const api = createContext(async (type, id) => {
    calls.push(`${type}:${id}`);
    active += 1;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    active -= 1;
    return { status: "error" };
  });

  const meta = await api.fetchMetaForContinueWatching("series", "tt100", 1800, ["tt200"]);

  assert.equal(meta, null);
  assert.deepEqual(calls, ["series:tt200", "series:tt100", "tv:tt200", "tv:tt100"]);
  assert.equal(maxActive, 1);
});
