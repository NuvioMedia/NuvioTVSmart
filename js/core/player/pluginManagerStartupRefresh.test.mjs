import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const pluginManagerUrl = new URL("./pluginManager.js", import.meta.url);
const startupSyncMethodsUrl = new URL(
  "../profile/startupSyncServiceMethods-01-is-current-run.js",
  import.meta.url
);

test("startup refresh iterates every installed repository with its profile", async () => {
  const source = await readFile(pluginManagerUrl, "utf8");
  const start = source.indexOf("async refreshInstalledRepositories() {");
  const end = source.indexOf("async removeRepository(repositoryId) {", start);
  assert.ok(start >= 0 && end > start, "expected refreshInstalledRepositories in pluginManager.js");

  const calls = [];
  const ctx = vm.createContext({
    installedRefreshPromises: new Map(),
    getPluginCapabilitySnapshot: () => ({ candidate: true }),
    getEffectivePluginProfileId: () => "2",
    currentState: () => ({
      repositories: [
        { id: "repo-js", type: "NUVIO_JS" },
        { id: "repo-dex", type: "EXTERNAL_DEX" },
        { id: "repo-unknown", type: "UNKNOWN" }
      ]
    }),
    PLUGIN_REPOSITORY_TYPES: { UNKNOWN: "UNKNOWN" },
    logPluginDiagnostic: () => {},
    diagnosticError: (error) => String(error),
    manager: {
      async refreshRepository(repositoryId, profileId) {
        calls.push([repositoryId, profileId]);
        return { ok: true };
      }
    }
  });
  const method = source.slice(start, end).trim().replace(/,$/, "");
  const functionExpression = method.replace(/^async\s+/, "async function ");
  vm.runInContext(`globalThis.manager.refreshInstalledRepositories = ${functionExpression};`, ctx);

  await ctx.manager.refreshInstalledRepositories();

  assert.deepEqual(calls, [
    ["repo-js", "2"],
    ["repo-dex", "2"]
  ]);
});

test("plugin manifest and scraper fetches revalidate with no-cache", async () => {
  const source = await readFile(pluginManagerUrl, "utf8");
  assert.match(
    source,
    /headers:\s*\{[^}]*Accept:\s*"application\/json"[^}]*"Cache-Control":\s*"no-cache"/s
  );
  assert.match(
    source,
    /Accept:\s*"application\/javascript, text\/javascript, \*\/\*"[^}]*"Cache-Control":\s*"no-cache"/s
  );
});

test("profile activation starts the installed repository refresh", async () => {
  const source = await readFile(startupSyncMethodsUrl, "utf8");
  assert.match(source, /PluginManager\.refreshInstalledRepositories\(\)/);
});

test("repository mutations use the same lock as refreshes", async () => {
  const source = await readFile(pluginManagerUrl, "utf8");
  assert.match(source, /async addRepository\(input\) \{\s*return withReconcileLock/s);
  assert.match(source, /async removeRepository\(repositoryId\) \{\s*return withReconcileLock/s);
});
