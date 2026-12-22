import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const strip = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");
const load = async (file) => strip(await readFile(new URL(file, import.meta.url), "utf8"));
// Anything a test does not name is a function that does nothing.
const internalsWith = (known) =>
  new Proxy(known, { get: (target, key) => (key in target ? target[key] : () => {}) });

const source = await load("./tmdbEntityBrowseScreenMethods-02-bind-shell-events.js");

test("loading more keeps the card the user is on, also when the watched marks arrive", async () => {
  const api = new Function(
    "internals",
    `${source}\nreturn createTmdbEntityBrowseScreenMethods02();`
  )(
    internalsWith({
      Router: { getCurrent: () => "tmdbEntityBrowse" },
      TmdbSettingsStore: { get: () => ({ language: "en" }) },
      TmdbMetadataService: {
        fetchEntityRailPage: async () => ({ items: [{ id: "b" }], hasMore: false })
      }
    })
  );
  const restored = [];
  const screen = Object.assign(Object.create(api), {
    params: { entityKind: "company", entityId: 1 },
    data: {
      rails: [{ key: "movie:popular", items: [{ id: "a" }], currentPage: 1, hasMore: true }]
    },
    loadingRails: new Set(),
    loadToken: 1,
    captureViewState() {},
    refreshWatchedTitleIds: async () => {},
    render() {
      restored.push(Boolean(this.pendingRestoreFocus));
      this.pendingRestoreFocus = false;
    }
  });
  await screen.loadMoreRail("movie:popular");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(restored, [true, true]);
});
