import assert from "node:assert/strict";
import { test } from "node:test";
import { Platform } from "../index.js";
import { getPluginCapabilitySnapshot } from "../../core/player/pluginPolicy.js";
import { arePluginsSupported } from "../../ui/screens/settings/settingsScreenHelpers-04-row-icons.js";
import { WebOsEngineFsResolver } from "../../core/p2p/webosEngineFsResolver.js";
import { TizenStreamingServerResolver } from "../../core/p2p/tizenStreamingServerResolver.js";
import { DirectDebridResolver } from "../../core/debrid/directDebridResolver.js";
import { DebridSettingsStore } from "../../data/local/debridSettingsStore.js";

function installMemoryStorage(t) {
  const store = new Map();
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, val) => store.set(key, String(val)),
      removeItem: (key) => store.delete(key),
      clear: () => store.clear()
    }
  });
  t.after(() => {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete globalThis.localStorage;
  });
}

test("Xbox v1 disables plugins and P2P while keeping direct HTTP and Debrid streams", (t) => {
  installMemoryStorage(t);
  const prev = globalThis.__NUVIO_PLATFORM__;
  globalThis.__NUVIO_PLATFORM__ = "xbox";
  Platform.current = null;
  t.after(() => {
    if (prev === undefined) delete globalThis.__NUVIO_PLATFORM__;
    else globalThis.__NUVIO_PLATFORM__ = prev;
    Platform.current = null;
  });

  // Plugins disabled and hidden in Settings
  const snapshot = getPluginCapabilitySnapshot();
  assert.equal(snapshot.platform, "xbox");
  assert.equal(snapshot.appSupported, false);
  assert.equal(snapshot.normalAddonsSupported, false);
  assert.equal(snapshot.candidate, false);
  assert.equal(snapshot.executable, false);
  assert.equal(arePluginsSupported(), false);

  // P2P torrent resolvers report unsupported on Xbox
  assert.equal(WebOsEngineFsResolver.supportsP2p(), false);
  assert.equal(TizenStreamingServerResolver.supportsP2p(), false);

  // Direct HTTP stream is listed and playable
  assert.equal(
    DirectDebridResolver.shouldListStream({
      url: "https://cdn.example.com/video.mp4",
      title: "Direct 1080p"
    }),
    true
  );

  // Raw P2P torrent stream without Debrid is hidden on Xbox v1
  const rawTorrent = {
    infoHash: "0123456789abcdef0123456789abcdef01234567",
    title: "Raw Torrent"
  };
  assert.equal(DirectDebridResolver.shouldListStream(rawTorrent), false);
  assert.equal(WebOsEngineFsResolver.canResolveStream(rawTorrent), false);
  assert.equal(TizenStreamingServerResolver.canResolveStream(rawTorrent), false);

  // Cached Debrid stream is listed when Debrid is configured
  DebridSettingsStore.set({
    enabled: true,
    provider: "real-debrid",
    realDebridApiKey: "test-key"
  });
  assert.equal(
    DirectDebridResolver.shouldListStream({
      clientResolve: { type: "debrid", service: "real-debrid", isCached: true },
      infoHash: "0123456789abcdef0123456789abcdef01234567"
    }),
    true
  );
});
