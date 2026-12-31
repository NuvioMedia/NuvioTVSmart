import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.HTMLElement ||= class {};
const classList = { add() {}, remove() {}, contains: () => false };
const node = () => ({ dataset: {}, style: { setProperty() {} }, classList });
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.document = {
  documentElement: node(),
  body: node(),
  addEventListener() {},
  createElement: node,
  querySelector: () => null,
  getElementById: () => null
};
globalThis.__NUVIO_ENV__ = { TMDB_API_KEY: "test" };
const { MetaDetailsScreen, TmdbSettingsStore } = await import("./metaDetailsScreen.js");

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Resolves the id of a card that only has a TMDB id; the request waits until the test answers it. */
async function resolveId(t, tmdbId, { enabled = true } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(TmdbSettingsStore, "get", () => ({ enabled, language: "en" }));
  const requests = [];
  t.mock.method(globalThis, "fetch", (url) => {
    return new Promise((resolve) => {
      requests.push({
        path: new URL(url).pathname,
        answer: (data) => resolve({ ok: true, status: 200, json: async () => data })
      });
    });
  });
  const lookup = { requests, id: null };
  Object.create(MetaDetailsScreen)
    .resolveCanonicalDetailItemId(`tmdb:${tmdbId}`, "movie")
    .then((id) => (lookup.id = id));
  await settle();
  return lookup;
}

test("only the id is asked for before the addons, and a slow answer counts", async (t) => {
  const lookup = await resolveId(t, 101);
  assert.deepEqual(
    lookup.requests.map((request) => request.path),
    ["/3/movie/101/external_ids"]
  );
  t.mock.timers.tick(7000);
  lookup.requests[0].answer({ imdb_id: "tt0000101" });
  await settle();
  assert.equal(lookup.id, "tt0000101");
});

test("the page goes on with the TMDB id when TMDB does not answer", async (t) => {
  const lookup = await resolveId(t, 102);
  t.mock.timers.tick(7999);
  await settle();
  assert.equal(lookup.id, null);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(lookup.id, "tmdb:102");
});

test("nothing is asked while TMDB is turned off in the settings", async (t) => {
  const lookup = await resolveId(t, 103, { enabled: false });
  assert.deepEqual([lookup.id, lookup.requests], ["tmdb:103", []]);
});
