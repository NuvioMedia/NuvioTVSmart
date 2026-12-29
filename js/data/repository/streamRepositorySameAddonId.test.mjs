import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { addonRepository } = await import("./addonRepository.js");
const { streamRepository } = await import("./streamRepository.js");
const { orderStreamsByAddonOrder } = await import("../../core/streams/streamOrdering.js");

const DELAYS = { c1: 30, c2: 60, c3: 5, other: 15 };
const installed = [
  ["lumio", "Lumio", "c1"],
  ["other", "Other", "other"],
  ["lumio", "Lumio (2)", "c2"],
  ["lumio", "Lumio (3)", "c3"]
].map(([id, displayName, config]) => ({
  id,
  name: displayName,
  displayName,
  baseUrl: `https://addon.example.test/${config}`,
  logo: null,
  types: ["movie"],
  catalogs: [],
  resources: [{ name: "stream", types: ["movie"] }]
}));
const NAMES = installed.map((addon) => addon.displayName);

test("installations sharing a manifest id keep their own results and saved order", async (t) => {
  const originalGetInstalledAddons = addonRepository.getInstalledAddons;
  const originalFetch = globalThis.fetch;
  t.after(() => {
    addonRepository.getInstalledAddons = originalGetInstalledAddons;
    globalThis.fetch = originalFetch;
  });
  addonRepository.getInstalledAddons = async () => installed;
  globalThis.fetch = async (url) => {
    const config = new URL(String(url)).pathname.split("/")[1];
    await new Promise((resolve) => setTimeout(resolve, DELAYS[config]));
    return new Response(
      JSON.stringify({
        streams: [1, 2].map((n) => ({
          name: `${config}-${n}`,
          url: `https://media.test/${config}-${n}.mkv`
        }))
      })
    );
  };

  const load = async (options = {}) => {
    const chunks = [];
    const result = await streamRepository.getStreamsFromAllAddons("movie", "tt0111161", {
      ...options,
      onChunk: (chunk) => chunks.push(...chunk.data)
    });
    return { chunks, data: result.data };
  };

  const first = await load({ forceRefresh: true });
  const second = await load();
  for (const [label, groups] of Object.entries({
    result: first.data,
    firstChunks: first.chunks,
    replay: second.chunks
  })) {
    assert.deepEqual(groups.map((group) => group.addonName).sort(), [...NAMES].sort(), label);
  }

  const chips = installed.map((addon, orderIndex) => ({ name: addon.displayName, orderIndex }));
  const ordered = orderStreamsByAddonOrder(
    first.chunks.flatMap((group) => group.streams),
    chips
  );
  assert.deepEqual(
    ordered.map((stream) => stream.addonName),
    NAMES.flatMap((name) => [name, name])
  );
});
