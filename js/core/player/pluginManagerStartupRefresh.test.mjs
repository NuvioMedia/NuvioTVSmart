import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

import { isPluginRepositoryTurnedOff } from "./pluginModels.js";

const pluginManagerUrl = new URL("./pluginManager.js", import.meta.url);
const startupSyncMethodsUrl = new URL(
  "../profile/startupSyncServiceMethods-01-is-current-run.js",
  import.meta.url
);

const pluginManagerSource = await readFile(pluginManagerUrl, "utf8");
const startupSyncMethodsSource = await readFile(startupSyncMethodsUrl, "utf8");

async function createRefreshHarness(state) {
  const start = pluginManagerSource.indexOf("async refreshInstalledRepositories() {");
  const end = pluginManagerSource.indexOf("async removeRepository(repositoryId) {", start);
  assert.ok(start >= 0 && end > start, "expected refreshInstalledRepositories in pluginManager.js");

  const calls = [];
  const ctx = vm.createContext({
    installedRefreshPromises: new Map(),
    STARTUP_REFRESH_MIN_AGE_MS: 6 * 60 * 60 * 1000,
    getPluginCapabilitySnapshot: () => ({ candidate: true }),
    getEffectivePluginProfileId: () => "2",
    ProfileManager: { getProfileDataVersion: () => 0 },
    withReconcileLock: (task) => task(),
    currentState: () => state,
    PLUGIN_REPOSITORY_TYPES: {
      UNKNOWN: "UNKNOWN",
      NUVIO_JS: "NUVIO_JS",
      EXTERNAL_DEX: "EXTERNAL_DEX"
    },
    logPluginDiagnostic: () => {},
    diagnosticError: (error) => String(error),
    manager: {
      async pruneOrphanedScrapersLocked() {},
      async refreshRepository(repositoryId, profileId) {
        calls.push([repositoryId, profileId]);
        return { ok: true };
      }
    }
  });
  const method = pluginManagerSource.slice(start, end).trim().replace(/,$/, "");
  const functionExpression = method.replace(/^async\s+/, "async function ");
  vm.runInContext(`globalThis.manager.refreshInstalledRepositories = ${functionExpression};`, ctx);

  return { ctx, calls };
}

function scraper(repositoryId, type, codeAvailable) {
  return {
    repositoryId,
    type,
    codeAvailable
  };
}

test("startup refresh iterates every installed repository with its profile", async () => {
  const { ctx, calls } = await createRefreshHarness({
    repositories: [
      { id: "repo-js", type: "NUVIO_JS", lastUpdated: 0, scraperCount: 0 },
      { id: "repo-dex", type: "EXTERNAL_DEX", lastUpdated: 0, scraperCount: 0 },
      { id: "repo-unknown", type: "UNKNOWN", lastUpdated: 0, scraperCount: 0 }
    ],
    scrapers: []
  });

  await ctx.manager.refreshInstalledRepositories();

  assert.deepEqual(calls, [
    ["repo-js", "2"],
    ["repo-dex", "2"]
  ]);
});

test("startup refresh skips a recent complete JS repository", async () => {
  const { ctx, calls } = await createRefreshHarness({
    repositories: [
      { id: "repo-recent", type: "NUVIO_JS", lastUpdated: Date.now(), scraperCount: 1 }
    ],
    scrapers: [scraper("repo-recent", "NUVIO_JS", true)]
  });

  await ctx.manager.refreshInstalledRepositories();

  assert.deepEqual(calls, []);
});

test("startup refresh retries a recent JS repository with missing code", async () => {
  const { ctx, calls } = await createRefreshHarness({
    repositories: [
      { id: "repo-missing", type: "NUVIO_JS", lastUpdated: Date.now(), scraperCount: 1 }
    ],
    scrapers: [scraper("repo-missing", "NUVIO_JS", false)]
  });

  await ctx.manager.refreshInstalledRepositories();

  assert.deepEqual(calls, [["repo-missing", "2"]]);
});

test("startup refresh retries a recent repository with missing scraper rows", async () => {
  const { ctx, calls } = await createRefreshHarness({
    repositories: [
      { id: "repo-partial", type: "NUVIO_JS", lastUpdated: Date.now(), scraperCount: 2 }
    ],
    scrapers: [scraper("repo-partial", "NUVIO_JS", true)]
  });

  await ctx.manager.refreshInstalledRepositories();

  assert.deepEqual(calls, [["repo-partial", "2"]]);
});

test("startup refresh does not force a recent metadata-only DEX repository", async () => {
  const { ctx, calls } = await createRefreshHarness({
    repositories: [
      { id: "repo-dex", type: "EXTERNAL_DEX", lastUpdated: Date.now(), scraperCount: 1 }
    ],
    scrapers: [scraper("repo-dex", "EXTERNAL_DEX", false)]
  });

  await ctx.manager.refreshInstalledRepositories();

  assert.deepEqual(calls, []);
});

test("plugin manifest and scraper fetches revalidate with no-cache", () => {
  assert.match(
    pluginManagerSource,
    /Accept:\s*"application\/json"[^}]*"Cache-Control":\s*"no-cache"/s
  );
  assert.match(
    pluginManagerSource,
    /Accept:\s*"application\/javascript, text\/javascript, \*\/\*"[^}]*"Cache-Control":\s*"no-cache"/s
  );
});

test("profile activation starts the installed repository refresh", () => {
  assert.match(startupSyncMethodsSource, /PluginManager\.refreshInstalledRepositories\(\)/);
});

test("repository mutations use the same lock as refreshes", () => {
  assert.match(pluginManagerSource, /async addRepository\(input\) \{\s*return withReconcileLock/s);
  assert.match(
    pluginManagerSource,
    /async removeRepository\(repositoryId\) \{\s*return withReconcileLock/s
  );
});

test("providers added to a repository the user turned off stay off", () => {
  const provider = (manifestId, enabled, extra = {}) => ({
    manifestId,
    filename: `${manifestId}.js`,
    name: manifestId,
    enabled,
    manifestEnabled: true,
    ...extra
  });
  const listed = (...ids) => ids.map((id) => ({ id, filename: `${id}.js` }));

  assert.equal(isPluginRepositoryTurnedOff([], listed("a")), false, "a new repository");
  assert.equal(
    isPluginRepositoryTurnedOff([provider("a", false), provider("b", false)], listed("a", "c")),
    true
  );
  assert.equal(
    isPluginRepositoryTurnedOff([provider("a", false), provider("b", true)], listed("a", "b", "c")),
    false
  );
  assert.equal(
    isPluginRepositoryTurnedOff([provider("a", false), provider("b", true)], listed("a", "c")),
    true,
    "a provider the manifest dropped does not count"
  );
  assert.equal(
    isPluginRepositoryTurnedOff([provider("a", false)], listed("c")),
    true,
    "every provider was replaced"
  );
  assert.equal(
    isPluginRepositoryTurnedOff([provider("videasy", false)], listed("videasy", "c")),
    false
  );
  assert.equal(
    isPluginRepositoryTurnedOff(
      [provider("a", false, { manifestEnabled: false })],
      listed("a", "c")
    ),
    false
  );
});
