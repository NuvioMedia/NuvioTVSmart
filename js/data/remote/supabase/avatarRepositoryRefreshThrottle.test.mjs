import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = (await readFile(new URL("./avatarRepository.js", import.meta.url), "utf8"))
  .replace(/^import .*;\r?\n/gm, "")
  .replace(/^export /gm, "");

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
const refreshIntervalMs = 15 * 60 * 1000;
const standardRow = { id: "s1", display_name: "S1", storage_path: "s1.png" };
const memberRow = { id: "m1", display_name: "M1", storage_path: "m1.png", asset_version: 1 };

function createRepository({ now, rpc }) {
  const context = vm.createContext({
    console: { warn() {} },
    Date: { now },
    MemberCatalogStorage: {
      loadAvatarCatalog: () => null,
      saveAvatarCatalog() {},
      loadAsset: async () => null,
      saveAsset: async () => {}
    },
    ServerConfigurationStore: {
      getActive: () => ({ avatarPublicBaseUrl: "https://cdn.example/avatars/" })
    },
    SupabaseApi: {
      rpc,
      downloadStorageObject: async () => ({ type: "image/png" })
    },
    createStorageAssetUrl: async () => "blob:avatar",
    revokeStorageAssetUrl() {}
  });
  return vm.runInContext(`${source}\nAvatarRepository`, context);
}

test("a failed standard catalog refresh is throttled until the refresh interval", async () => {
  let nowMs = 1_800_000_000_000;
  let calls = 0;
  let offline = false;
  const repository = createRepository({
    now: () => nowMs,
    rpc: async (name) => {
      if (name !== "get_avatar_catalog") return [];
      calls += 1;
      if (offline) throw new Error("offline");
      return [standardRow];
    }
  });

  await repository.getAvatarCatalog(false);
  assert.equal(calls, 1);

  nowMs += refreshIntervalMs + 1000;
  offline = true;
  calls = 0;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await repository.getAvatarCatalog(false);
    await tick();
  }
  assert.equal(calls, 1);

  nowMs += refreshIntervalMs + 1000;
  offline = false;
  await repository.getAvatarCatalog(false);
  await tick();
  assert.equal(calls, 2);
});

test("a failed supporter catalog refresh is throttled until the refresh interval", async () => {
  let nowMs = 1_800_000_000_000;
  let memberCalls = 0;
  let offline = false;
  const repository = createRepository({
    now: () => nowMs,
    rpc: async (name) => {
      if (name === "get_avatar_catalog") return [standardRow];
      memberCalls += 1;
      if (offline) throw new Error("offline");
      return [memberRow];
    }
  });

  assert.equal((await repository.getAvatarCatalog(true)).length, 2);
  assert.equal(memberCalls, 1);

  nowMs += refreshIntervalMs + 1000;
  offline = true;
  memberCalls = 0;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await repository.getAvatarCatalog(true);
    await tick();
  }
  assert.equal(memberCalls, 1);
});

test("a first supporter catalog failure is retried on the next load", async () => {
  let nowMs = 1_800_000_000_000;
  let memberCalls = 0;
  let offline = true;
  const repository = createRepository({
    now: () => nowMs,
    rpc: async (name) => {
      if (name === "get_avatar_catalog") return [standardRow];
      memberCalls += 1;
      if (offline) throw new Error("offline");
      return [memberRow];
    }
  });

  assert.equal((await repository.getAvatarCatalog(true)).length, 1);
  assert.equal(memberCalls, 1);

  offline = false;
  await repository.getAvatarCatalog(true);
  await tick();
  assert.equal((await repository.getAvatarCatalog(true)).length, 2);
  assert.equal(memberCalls, 2);
});
