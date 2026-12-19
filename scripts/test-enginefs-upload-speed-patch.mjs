import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const patch = require("../services/tizen/runtime/enginefs-upload-speed-patch.cjs");
const {
  buildTizenMediaRuntimeSource
} = require("../services/tizen/runtime/tizen-media-runtime-patch.cjs");
const { patchWebOsMediaRuntimeCode } = require("../services/webos/src/serverHost.js");

const MARKER = "/* NUVIO_ENGINEFS_UPLOAD_SPEED */";

function extractGetStatistics(source) {
  const start = source.indexOf("function getStatistics(e,idx){");
  assert.ok(start >= 0, "patched runtime exposes getStatistics");
  const end = source.indexOf("function Emit(args){", start);
  assert.ok(end > start, "getStatistics has a known end marker");
  return new Function(`${source.slice(start, end)}; return getStatistics;`)();
}

function mockEngine({ downloadSpeed, uploadSpeed }) {
  return {
    infoHash: "a".repeat(40),
    swarm: {
      wires: [],
      queued: 0,
      _peers: {},
      tries: 0,
      paused: false,
      connections: [],
      size: 100,
      selection: [],
      downloaded: 0,
      uploaded: 0,
      downloadSpeed: () => downloadSpeed,
      uploadSpeed: () => uploadSpeed,
      peerSearch: null
    },
    torrent: null,
    options: {}
  };
}

for (const platform of ["tizen", "webos"]) {
  test(`${platform} EngineFS stats report independent download and upload rates`, async () => {
    const bundle = await readFile(
      new URL(`../services/${platform}/runtime/media-http.cjs`, import.meta.url),
      "utf8"
    );
    const patched = patch(bundle);
    assert.notEqual(patched, bundle);
    assert.ok(patched.includes(MARKER));
    assert.ok(
      patched.includes("downloadSpeed:e.swarm.downloadSpeed(),uploadSpeed:e.swarm.uploadSpeed()")
    );
    assert.equal(patched.includes("uploadSpeed:e.swarm.downloadSpeed()"), false);
    assert.doesNotThrow(() => new Function(patched));
    assert.equal(patch(patched), patched);

    const getStatistics = extractGetStatistics(patched);
    for (const rates of [
      { downloadSpeed: 98304, uploadSpeed: 1024 },
      { downloadSpeed: 1024, uploadSpeed: 98304 },
      { downloadSpeed: 0, uploadSpeed: 0 }
    ]) {
      const stats = getStatistics(mockEngine(rates));
      assert.equal(stats.downloadSpeed, rates.downloadSpeed);
      assert.equal(stats.uploadSpeed, rates.uploadSpeed);
    }
  });
}

test("the EngineFS upload speed patch rejects an unknown or ambiguous layout", () => {
  assert.throws(
    () => patch("function getStatistics(){}"),
    /Unsupported EngineFS statistics layout/
  );
  const target = "downloadSpeed:e.swarm.downloadSpeed(),uploadSpeed:e.swarm.downloadSpeed()";
  assert.throws(() => patch(target + target), /duplicate upload speed target/);
  const alreadyFixed =
    "var s={downloadSpeed:e.swarm.downloadSpeed(),uploadSpeed:e.swarm.uploadSpeed()};";
  const patchedFixed = patch(alreadyFixed);
  assert.ok(patchedFixed.includes(MARKER));
  assert.ok(patchedFixed.includes("uploadSpeed:e.swarm.uploadSpeed()"));
  assert.equal(patch(patchedFixed), patchedFixed);
});

test("the Tizen runtime patch chain applies the upload speed fix idempotently", async () => {
  const filename = "services/tizen/runtime/media-http.cjs";
  const bundle = await readFile(new URL(`../${filename}`, import.meta.url), "utf8");
  const patched = buildTizenMediaRuntimeSource(bundle, filename);
  assert.ok(patched.includes(MARKER));
  assert.equal(buildTizenMediaRuntimeSource(patched, filename), patched);
  const getStatistics = extractGetStatistics(patched);
  const stats = getStatistics(mockEngine({ downloadSpeed: 98304, uploadSpeed: 1024 }));
  assert.equal(stats.downloadSpeed, 98304);
  assert.equal(stats.uploadSpeed, 1024);
});

test("the webOS runtime patch chain applies the upload speed fix idempotently", async () => {
  const bundle = await readFile(
    new URL("../services/webos/runtime/media-http.cjs", import.meta.url),
    "utf8"
  );
  const patched = patchWebOsMediaRuntimeCode(bundle, "media-http.cjs");
  assert.ok(patched.includes(MARKER));
  assert.equal(patchWebOsMediaRuntimeCode(patched, "media-http.cjs"), patched);
  const getStatistics = extractGetStatistics(patched);
  const stats = getStatistics(mockEngine({ downloadSpeed: 98304, uploadSpeed: 1024 }));
  assert.equal(stats.downloadSpeed, 98304);
  assert.equal(stats.uploadSpeed, 1024);
});
