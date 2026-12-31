import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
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
const { CastDetailScreen, Router, TmdbSettingsStore } = await import("./castDetailScreen.js");

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Opens a person; every request waits until the test answers it. */
async function openPerson(t, language) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "warn", () => {});
  Router.getCurrent = () => "castDetail";
  t.mock.method(TmdbSettingsStore, "get", () => ({ enabled: true, language }));
  const requests = [];
  t.mock.method(globalThis, "fetch", (_url, options) => {
    return new Promise((resolve) => {
      requests.push({
        signal: options?.signal,
        answer: (data) => resolve({ ok: true, status: 200, json: async () => data })
      });
    });
  });
  const screen = Object.assign(Object.create(CastDetailScreen), {
    params: { castId: "7", castName: "A Person" },
    loadToken: 1,
    shown: "",
    renderLoading: () => (screen.shown = "loading"),
    renderError: () => (screen.shown = "error"),
    render: () => (screen.shown = "person"),
    refreshWatchedTitleIds: async () => {}
  });
  screen.startLoad();
  await settle();
  return { screen, requests };
}

test("a person page shows its error with Retry when TMDB never answers", async (t) => {
  const { screen, requests } = await openPerson(t, "en");
  t.mock.timers.tick(11999);
  await settle();
  assert.equal(screen.shown, "loading");
  t.mock.timers.tick(1);
  await settle();
  assert.equal(screen.shown, "error");
  assert.equal(requests[0].signal.aborted, true);
});

test("missing English texts do not hold back the person", async (t) => {
  const { screen, requests } = await openPerson(t, "fr");
  requests[0].answer({ id: 7, name: "A Person", biography: "" });
  await settle();
  assert.equal(requests.length, 2);
  t.mock.timers.tick(4000);
  await settle();
  assert.equal(screen.shown, "person");
});
