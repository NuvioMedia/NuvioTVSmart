import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const storage = new Map();
globalThis.localStorage = {
  get length() {
    return storage.size;
  },
  key: (index) => [...storage.keys()][index] ?? null,
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear()
};
let releaseItems;
const itemsGate = new Promise((resolve) => {
  releaseItems = resolve;
});
globalThis.__badgeRepo = {
  getSourceMode: async () => "local",
  getItems: async () => {
    await itemsGate;
    return [{ id: "tt1", type: "movie", name: "Title" }];
  }
};
const bundle = await build({
  stdin: {
    contents: `
      export { refreshLibraryBadgeIndex } from "./js/core/tracking/libraryBadgeIndex.js";
      export { ProfileManager } from "./js/core/profile/profileManager.js";
    `,
    resolveDir: process.cwd()
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  plugins: [
    {
      name: "fixtures",
      setup(builder) {
        builder.onLoad({ filter: /data\/repository\/libraryRepository\.js$/ }, () => ({
          contents: "export const libraryRepository = globalThis.__badgeRepo;"
        }));
      }
    }
  ]
});
const directory = await mkdtemp(join(tmpdir(), "badge-guard-"));
const modulePath = join(directory, "fixture.mjs");
await writeFile(modulePath, bundle.outputFiles[0].text);
const { refreshLibraryBadgeIndex, ProfileManager } = await import(pathToFileURL(modulePath).href);
await rm(directory, { recursive: true });

test("a library badge refresh started for one profile does not write after a profile switch", async () => {
  storage.clear();
  localStorage.setItem(
    "profiles",
    JSON.stringify([
      { id: "1", name: "Main", isPrimary: true },
      { id: "2", name: "Second" },
      { id: "3", name: "Third" }
    ])
  );
  await ProfileManager.setActiveProfile("2");
  const refresh = refreshLibraryBadgeIndex({ force: true });
  await Promise.resolve();
  await ProfileManager.setActiveProfile("3");
  releaseItems();
  assert.equal(await refresh, false);
  assert.equal(localStorage.getItem("libraryBadgeIndex"), null);
});
