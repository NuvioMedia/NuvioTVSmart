import test from "node:test";
import assert from "node:assert/strict";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { AuthManager } = await import("../auth/authManager.js");
const { SupabaseApi } = await import("../../data/remote/supabase/supabaseApi.js");
const { MediaServerStore } = await import("../../data/mediaserver/mediaServerStore.js");
const { MediaServerSyncService } = await import("./mediaServerSyncService.js");

const server = (providerId) => ({
  id: providerId,
  providerId,
  name: providerId,
  address: "https://server.test",
  remoteServerId: `${providerId}-server`,
  remoteUserId: "user",
  userName: "viewer",
  token: "fixture-token",
  libraries: [],
  enabled: true,
  useCatalogMetadata: false,
  importWatchState: false
});

test("a refused Plex sign-in stays on the device while the other servers sync", async (t) => {
  const uploads = [];
  let remote = [];
  Object.defineProperty(AuthManager, "isAuthenticated", { value: true, configurable: true });
  t.mock.method(AuthManager, "getEffectiveUserId", async () => "owner");
  t.mock.method(SupabaseApi, "rpc", async (name, body) => {
    if (name === "sync_pull_media_servers") return [{ servers_json: remote }];
    uploads.push(body.p_servers.map((entry) => entry.provider_id));
    if (body.p_servers.some((entry) => entry.provider_id === "plex"))
      throw new Error('{"message":"Unsupported media server provider: plex"}');
    remote = body.p_servers;
    return null;
  });
  MediaServerStore.set([server("jellyfin"), server("plex")], "1");

  await MediaServerSyncService.syncFromRemote("1");
  assert.deepEqual(uploads, [["jellyfin", "plex"], ["jellyfin"]]);

  await MediaServerSyncService.syncFromRemote("1");
  assert.equal(uploads.length, 2, "a refused provider does not trigger another upload");
  assert.deepEqual(
    MediaServerStore.get("1").connections.map((entry) => entry.providerId),
    ["jellyfin", "plex"]
  );
});
