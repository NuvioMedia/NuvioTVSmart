import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const patchSeeds = require("../services/tizen/runtime/enginefs-seeds-patch.cjs");
const patchSeedDetection = require("../services/tizen/runtime/enginefs-seed-detection-patch.cjs");
const {
  buildTizenMediaRuntimeSource
} = require("../services/tizen/runtime/tizen-media-runtime-patch.cjs");
const {
  patchWebOsMediaRuntimeCode,
  prepatchWebOsMediaRuntimeCode
} = require("../services/webos/src/serverHost.js");

const MARKER = "/* NUVIO_ENGINEFS_SEEDS */";

function extractGetStatistics(source) {
  const start = source.indexOf("function getStatistics(e,idx){");
  assert.ok(start >= 0, "runtime exposes getStatistics");
  const end = source.indexOf("function Emit(args){", start);
  assert.ok(end > start, "getStatistics has a known end marker");
  return new Function("util", `${source.slice(start, end)}; return getStatistics;`)({
    _extend: (target, extra) => Object.assign(target, extra)
  });
}

function mockEngine(wires) {
  return {
    infoHash: "a".repeat(40),
    swarm: {
      wires: wires.map((wire) => ({
        requests: [],
        peerAddress: "127.0.0.1:6881",
        amInterested: true,
        peerChoking: wire.peerChoking === true,
        isSeeder: wire.isSeeder,
        downloadSpeed: () => 0,
        uploadSpeed: () => 0
      })),
      queued: 0,
      _peers: {},
      tries: 0,
      paused: false,
      connections: [],
      size: 100,
      selection: [],
      downloaded: 0,
      uploaded: 0,
      downloadSpeed: () => 0,
      uploadSpeed: () => 0,
      peerSearch: null
    },
    torrent: {
      name: "movie.mkv",
      pieceLength: 16384,
      files: [{ name: "movie.mkv", length: 32768, offset: 0 }]
    },
    bitfield: { get: () => true },
    options: {}
  };
}

for (const platform of ["tizen", "webos"]) {
  test(`${platform} EngineFS stats report the measured connected seed count`, async () => {
    const bundle = await readFile(
      new URL(`../services/${platform}/runtime/media-http.cjs`, import.meta.url),
      "utf8"
    );
    const patched = patchSeeds(bundle);
    assert.notEqual(patched, bundle);
    assert.ok(patched.includes(MARKER));
    assert.doesNotThrow(() => new Function(patched));
    assert.equal(patchSeeds(patched), patched);

    const getStatistics = extractGetStatistics(patched);
    const mixed = getStatistics(
      mockEngine([
        { isSeeder: true, peerChoking: true },
        { isSeeder: true, peerChoking: false },
        { isSeeder: false, peerChoking: false },
        {}
      ])
    );
    assert.equal(mixed.peers, 4);
    assert.equal(mixed.seeds, 2, "all connected seeder wires count, choked or not");
    assert.equal(getStatistics(mockEngine([{ isSeeder: false }, {}])).seeds, 0);
    assert.equal(getStatistics(mockEngine([])).seeds, 0);

    const perFile = getStatistics(
      mockEngine([{ isSeeder: true, peerChoking: true }, { isSeeder: false }]),
      0
    );
    assert.equal(perFile.seeds, 1);
    assert.equal(perFile.streamProgress, 1);
  });
}

test("the seeds patch rejects an unknown or ambiguous statistics layout", () => {
  assert.throws(
    () => patchSeeds("function getStatistics(){}"),
    /Unsupported EngineFS statistics layout/
  );
  const target = "function getStatistics(e,idx){if(!e)return null;var s={infoHash:e.infoHash,";
  assert.throws(() => patchSeeds(target + target), /duplicate seeds target/);
  const alreadyFixed =
    "function getStatistics(e,idx){if(!e)return null;var s={infoHash:e.infoHash,seeds:1,";
  const patchedFixed = patchSeeds(alreadyFixed);
  assert.ok(patchedFixed.includes(MARKER));
  assert.equal(patchSeeds(patchedFixed), patchedFixed);
});

for (const platform of ["tizen", "webos"]) {
  test(`${platform} EngineFS accepts byte-rounded bitfields when detecting seeders`, async () => {
    const bundle = await readFile(
      new URL(`../services/${platform}/runtime/media-http.cjs`, import.meta.url),
      "utf8"
    );
    const patched = patchSeedDetection(bundle);
    assert.notEqual(patched, bundle);
    assert.ok(patched.includes("/* NUVIO_ENGINEFS_SEED_DETECTION */"));
    assert.ok(patched.includes("wire.peerPieces.length>=torrent.pieces.length"));
    assert.equal(patched.includes("wire.peerPieces.length===torrent.pieces.length"), false);
    assert.doesNotThrow(() => new Function(patched));
    assert.equal(patchSeedDetection(patched), patched);
  });
}

test("the seed detection patch rejects an unknown or ambiguous layout", () => {
  assert.throws(() => patchSeedDetection("x"), /Unsupported EngineFS seed detection layout/);
  const target =
    "checkseeder=function(){if(wire.peerPieces.length===torrent.pieces.length){for(;i<torrent.pieces.length;++i)if(!wire.peerPieces[i])return;wire.isSeeder=!0}}";
  assert.throws(
    () => patchSeedDetection(target + target),
    /Unsupported EngineFS seed detection layout: duplicate target/
  );
  const fixed = patchSeedDetection(target);
  assert.ok(fixed.includes("wire.peerPieces.length>=torrent.pieces.length"));
});

test("the Tizen runtime patch chain applies the seed count idempotently", async () => {
  const filename = "services/tizen/runtime/media-http.cjs";
  const bundle = await readFile(new URL(`../${filename}`, import.meta.url), "utf8");
  const patched = buildTizenMediaRuntimeSource(bundle, filename);
  assert.ok(patched.includes(MARKER));
  assert.equal(buildTizenMediaRuntimeSource(patched, filename), patched);
  const getStatistics = extractGetStatistics(patched);
  assert.equal(getStatistics(mockEngine([{ isSeeder: true }])).seeds, 1);
});

test("the webOS runtime patch chain applies the seed count idempotently", async () => {
  const bundle = await readFile(
    new URL("../services/webos/runtime/media-http.cjs", import.meta.url),
    "utf8"
  );
  const patched = patchWebOsMediaRuntimeCode(bundle, "media-http.cjs");
  assert.ok(patched.includes(MARKER));
  assert.equal(patchWebOsMediaRuntimeCode(patched, "media-http.cjs"), patched);
  // The packaged copy holds the same code and the TV loads it untouched.
  const packaged = prepatchWebOsMediaRuntimeCode(bundle, "media-http.cjs");
  assert.ok(packaged.startsWith(patched));
  assert.equal(patchWebOsMediaRuntimeCode(packaged, "media-http.cjs"), packaged);
  const getStatistics = extractGetStatistics(patched);
  assert.equal(getStatistics(mockEngine([{ isSeeder: true }])).seeds, 1);
});

globalThis.localStorage = {
  getItem: (key) =>
    key === "torrentSettings" ? JSON.stringify({ hideTorrentStats: false }) : null,
  setItem() {},
  removeItem() {}
};
globalThis.__NUVIO_PLATFORM__ = "tizen";
const { Platform } = await import("../js/platform/index.js");
Platform.current = null;
const { createPlayerScreenMethods16 } =
  await import("../js/ui/screens/player/playerScreenMethods-16-refresh-loading-overlay-presentation.js");
const { createPlayerScreenMethods36 } =
  await import("../js/ui/screens/player/playerScreenMethods-36-reset-playback-engine-validation.js");

function createOverlayScreen(stats) {
  const screen = {
    ...createPlayerScreenMethods16(),
    ...createPlayerScreenMethods36(),
    currentEngineFsStream: { url: "http://127.0.0.1:2710/stream" },
    error: null,
    hasPresentedPlaybackFrame: true,
    isExternalFrameMode: () => false
  };
  return {
    snapshot: screen.getEngineFsStallSnapshot(stats),
    overlay: screen.getTorrentOverlayData(stats),
    status: screen.getLoadingOverlayStatusText(stats)
  };
}

test("missing seed count is omitted instead of rendered as zero", () => {
  const missing = createOverlayScreen({ peers: 5, progress: 0.03, downloadSpeed: 0 });
  assert.equal(missing.snapshot.seeds, null);
  assert.equal(missing.overlay.detailText, "5 peers · 3%");
  assert.equal(missing.status, "5 peers");

  const explicitNull = createOverlayScreen({
    peers: 5,
    seeds: null,
    progress: 0.03,
    downloadSpeed: 0
  });
  assert.equal(explicitNull.snapshot.seeds, null);
  assert.equal(explicitNull.overlay.detailText, "5 peers · 3%");
  assert.equal(explicitNull.status, "5 peers");
});

test("measured seed counts, including genuine zero, are displayed", () => {
  const zero = createOverlayScreen({ peers: 5, seeds: 0, progress: 0.03, downloadSpeed: 0 });
  assert.equal(zero.snapshot.seeds, 0);
  assert.equal(zero.overlay.detailText, "5 peers · 0 seeds · 3%");
  assert.equal(zero.status, "0 seeds · 5 peers");

  const positive = createOverlayScreen({ peers: 5, seedCount: 2, progress: 0.03 });
  assert.equal(positive.snapshot.seeds, 2);
  assert.equal(positive.overlay.detailText, "5 peers · 2 seeds · 3%");
  assert.equal(positive.status, "2 seeds · 5 peers");
});

test("TVs with little memory keep a smaller torrent buffer", async () => {
  const filename = new URL("../services/webos/runtime/media-http.cjs", import.meta.url).pathname;
  const source = patchWebOsMediaRuntimeCode(await readFile(filename, "utf8"), filename);
  const [, size] = /circularBuffer=\{type:"memory",size:([^}]+)\}/.exec(source);
  const bufferSize = (totalMb) =>
    new Function("os", `return ${size}`)({ totalmem: () => totalMb * 1024 * 1024 });
  assert.equal(bufferSize(1331), 30 * 1024 * 1024);
  assert.equal(bufferSize(2048), 45 * 1024 * 1024);
});
