import assert from "node:assert/strict";
import test from "node:test";

const stored = new Map();
globalThis.localStorage = {
  getItem: (key) => stored.get(key) ?? null,
  setItem: (key, value) => stored.set(key, value),
  removeItem: (key) => stored.delete(key)
};

const { runRangeProbe } = await import("../../../data/repository/rangeProbe.js");
const { fetchMp4Chapters } = await import("../../../data/repository/mp4Chapters.js");
const { fetchMatroskaChapters } = await import("../../../data/repository/matroskaChapters.js");
const { createPlayerScreenMethods07 } =
  await import("./playerScreenMethods-07-build-subtitle-lookup-context.js");

const realSetTimeout = globalThis.setTimeout;
const realFetch = globalThis.fetch;
const PROBE_TIMEOUT_MS = 8000;

function emptyResponse() {
  return {
    status: 200,
    headers: { get: () => null },
    body: {
      getReader: () => ({
        read: async () => ({ done: true, value: undefined }),
        cancel: async () => {}
      })
    }
  };
}

// Compresses the probes' 8 s budget so the tests stay fast, and keeps every
// stalled read pending: exactly the slow origin the issue describes.
function stubSlowNetwork() {
  globalThis.setTimeout = (fn, ms, ...rest) =>
    realSetTimeout(fn, ms === PROBE_TIMEOUT_MS ? 20 : ms, ...rest);
  globalThis.fetch = (url) =>
    String(url).includes("empty") ? Promise.resolve(emptyResponse()) : new Promise(() => {});
}

function restoreNetwork() {
  globalThis.setTimeout = realSetTimeout;
  globalThis.fetch = realFetch;
}

test("a timed out chapter probe is null, not an empty chapter list", async () => {
  stubSlowNetwork();
  try {
    assert.equal(await runRangeProbe(20, () => new Promise(() => {})), null);
    assert.equal(await fetchMp4Chapters("https://example.test/stalled.mp4"), null);
    assert.equal(await fetchMatroskaChapters("https://example.test/stalled.mkv"), null);
    assert.deepEqual(await fetchMp4Chapters("https://example.test/empty.mp4"), []);
    assert.deepEqual(await fetchMatroskaChapters("https://example.test/empty.mkv"), []);
  } finally {
    restoreNetwork();
  }
});

test("the player retries timed out chapter probes and stops after three", async () => {
  stubSlowNetwork();
  try {
    const ctx = {
      ...createPlayerScreenMethods07(),
      activePlaybackUrl: "https://example.test/stalled.mp4",
      hasPresentedPlaybackFrame: true,
      getPlaybackDurationSeconds: () => 60,
      getCurrentStreamCandidate: () => null,
      getCurrentStreamRequestHeaders: () => ({}),
      applyPlayerChapters: () => {}
    };
    assert.deepEqual(await ctx.fetchPlayerChapters(), { chapters: [], ready: false });
    assert.deepEqual(await ctx.fetchPlayerChapters(), { chapters: [], ready: false });
    assert.deepEqual(await ctx.fetchPlayerChapters(), { chapters: [], ready: true });

    // A probe that finishes still resets the streak and is final.
    ctx.chapterProbeTimeouts = 1;
    ctx.activePlaybackUrl = "https://example.test/empty.mp4";
    assert.deepEqual(await ctx.fetchPlayerChapters(), { chapters: [], ready: true });
    assert.equal(ctx.chapterProbeTimeouts, 0);
  } finally {
    restoreNetwork();
  }
});
