import assert from "node:assert/strict";
import test from "node:test";

if (!globalThis.localStorage) {
  const storage = new Map();
  globalThis.localStorage = {
    get length() {
      return storage.size;
    },
    key: (index) => [...storage.keys()][index] ?? null,
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key)
  };
}
globalThis.__NUVIO_ENV__ = globalThis.__NUVIO_ENV__ || {};

const {
  PlayerStatsSampler,
  bufferSetupStat,
  flowStats,
  renderPlayerStatsHud,
  streamTypeLabel,
  Severity
} = await import("./playerStatsHud.js");
const { DeviceLocalPlayerPreferences } =
  await import("../../../data/local/deviceLocalPlayerPreferences.js");

const snapshot = (overrides = {}) => ({
  aheadMs: 12000,
  durationMs: 3_600_000,
  droppedFrames: 0,
  fileSizeBytes: 4.5 * 1024 * 1024 * 1024,
  playWhenReady: true,
  buffering: false,
  ready: true,
  positionMs: 10_000,
  memory: { usedBytes: 80 * 1024 * 1024, limitBytes: 100 * 1024 * 1024 },
  ...overrides
});

test("rows follow Android's order and wording, leaving out what the TV cannot measure", () => {
  const sampler = new PlayerStatsSampler();
  const stats = sampler.sample(snapshot(), { typeLabel: "Direct · Torrentio", now: 1000 });
  assert.deepEqual(
    stats.map((item) => item.label),
    ["type", "memory", "buffer", "bitrate", "dropped"]
  );
  assert.equal(stats[0].value, "Direct · Torrentio");
  assert.equal(stats[1].value, "80 / 100 MB");
  assert.equal(stats[1].severity, Severity.WARNING);
  assert.equal(stats[2].value, "12.0s   avg 12.0s");
  assert.equal(stats[3].value, "10.7 Mbps file   4.5 GB");
  assert.equal(stats[4].value, "0 frames");
  const buffered = new PlayerStatsSampler().sample(
    snapshot({ native: { usedBytes: 180.9 * 1024 * 1024, targetBytes: 256 * 1024 * 1024 } })
  );
  assert.equal(buffered[1].value, "80 / 100 MB   native 180 / 256 MB");
  const bare = new PlayerStatsSampler().sample(
    snapshot({ memory: null, fileSizeBytes: null, droppedFrames: NaN, aheadMs: NaN }),
    { typeLabel: "P2P" }
  );
  assert.deepEqual(
    bare.map((item) => item.label),
    ["type"]
  );
});

test("a stuck playback reads as seeking, then stalled, with Android's reasons", () => {
  const sampler = new PlayerStatsSampler();
  sampler.sample(snapshot({ positionMs: 10_000 }), { now: 0 });
  // A jump far past the elapsed time is a seek.
  const seeking = sampler
    .sample(snapshot({ positionMs: 600_000, buffering: true, ready: false }), { now: 1000 })
    .find((item) => item.label === "seeking");
  assert.equal(seeking.value, "0s  ·  loading the new position");
  assert.equal(seeking.severity, Severity.WARNING);
  const stalled = sampler
    .sample(snapshot({ positionMs: 600_000, buffering: true, ready: false }), { now: 16_500 })
    .find((item) => item.label === "stalled");
  assert.equal(stalled.value, "16s  ·  loading the new position");
  assert.equal(stalled.severity, Severity.DANGER);
  const playing = new PlayerStatsSampler();
  playing.sample(snapshot({ positionMs: 5000 }), { now: 0 });
  const frozen = playing
    .sample(snapshot({ positionMs: 5000 }), { now: 1000 })
    .find((item) => item.label === "stalled");
  assert.equal(frozen.value, "0s  ·  picture frozen, position not moving");
});

test("the Usenet section shows providers, engine memory, articles, ttfb and errors", () => {
  const sampler = new PlayerStatsSampler({
    providerName: (server) => (server.includes("a.") ? "Alpha" : "Beta")
  });
  const live = (aBytes) => ({
    providers: [
      {
        server: "nntps://u@a.example:563",
        articles: 98,
        bytes: aBytes,
        missing: 2,
        errors: 0,
        ttfbMs: 250
      },
      {
        server: "nntps://u@b.example:563",
        articles: 10,
        bytes: 1000,
        missing: 0,
        errors: 3,
        ttfbMs: 450
      }
    ],
    rssBytes: 120 * 1024 * 1024
  });
  sampler.sample(snapshot(), {
    live: live(5_000_000),
    usenetUrl: "http://127.0.0.1/nzb/stream?key=1",
    now: 1000
  });
  const stats = sampler.sample(snapshot(), {
    live: live(7_097_152),
    usenetUrl: "http://127.0.0.1/nzb/stream?key=1",
    now: 2000
  });
  const byLabel = Object.fromEntries(stats.map((item) => [item.label, item]));
  assert.equal(byLabel.provider.value, "Alpha 2.0 MB/s (98%)  •  Beta (100%)");
  assert.deepEqual(byLabel.provider.highlights, [[0, "Alpha 2.0 MB/s".length]]);
  assert.equal(byLabel["u.memory"].value, "120 MB");
  const vega = { ...live(7_097_152), memoryTarget: { mib: 144, profile: "balanced" } };
  assert.equal(
    sampler.usenetStats(vega, 3000).find((item) => item.label === "u.memory").value,
    "120 MB   target 144 MB (balanced)"
  );
  assert.equal(byLabel.articles.value, "98.2%  (2 missing)");
  assert.equal(byLabel.articles.severity, Severity.WARNING);
  assert.equal(byLabel.ttfb.value, "350 ms");
  assert.equal(byLabel.ttfb.severity, Severity.WARNING);
  assert.equal(byLabel["nntp err"].value, "3  ·  Beta");
  assert.ok(
    ["provider", "u.memory", "articles", "ttfb", "nntp err"].every(
      (label) => byLabel[label].inSection
    )
  );
  assert.equal(stats.at(-1).label, "dropped");
});

test("the section is drawn between dividers and values are escaped", () => {
  const html = renderPlayerStatsHud([
    { label: "type", value: "<Direct>", severity: "normal", inSection: false, highlights: [] },
    {
      label: "provider",
      value: "Alpha  •  Beta",
      severity: "normal",
      inSection: true,
      highlights: [[0, 5]]
    }
  ]);
  assert.match(html, /&lt;Direct&gt;/);
  assert.match(html, /<div class="player-stats-hud-section">.*Alpha<\/span> {2}• {2}Beta/);
});

test("stream types are labelled as on Android", () => {
  assert.equal(streamTypeLabel({ usenet: true, torrent: true }), "Usenet");
  assert.equal(streamTypeLabel({ torrent: true }), "P2P");
  assert.equal(streamTypeLabel({ server: true }), "Server");
  assert.equal(streamTypeLabel({ cloud: true }), "Cloud");
  assert.equal(streamTypeLabel({ addonName: "Torrentio" }), "Direct · Torrentio");
  assert.equal(streamTypeLabel({}), "Direct");
});

test("turning the Advanced setting off also turns the HUD off", () => {
  assert.equal(DeviceLocalPlayerPreferences.isPlayerStatsHudButtonEnabled(), false);
  DeviceLocalPlayerPreferences.setPlayerStatsHudButtonEnabled(true);
  DeviceLocalPlayerPreferences.setPlayerStatsHudActive(true);
  assert.equal(DeviceLocalPlayerPreferences.isPlayerStatsHudActive(), true);
  DeviceLocalPlayerPreferences.setPlayerStatsHudButtonEnabled(false);
  assert.equal(DeviceLocalPlayerPreferences.isPlayerStatsHudActive(), false);
});

test("#2291 test build: flow rows show where the data stops", () => {
  const sample = (at, received, served, sent, format = "dts") => ({
    at,
    flow: {
      received,
      served,
      bufferMb: 256,
      connections: 4,
      reason: "",
      cpuMs: at * 0.4,
      rssMb: 300,
      aheadMb: 50
    },
    audio: { format, sent, error: "" }
  });
  const samples = [];
  flowStats(samples, sample(0, 0, 0, 0));
  const rows = flowStats(samples, sample(10000, 125e6, 100e6, 75e6));
  assert.deepEqual(
    rows.map((row) => row.value.trim()),
    [
      "service 40%   300 MB   ahead 50 MB",
      "256 MB   x4",
      "source 100   ram out 80   converted 60 Mbps",
      "edid waiting   restore waiting",
      "converting dts"
    ]
  );
  assert.deepEqual(flowStats([], null), []);
});

test("#2291 test build: the setup row shows the settings and the start result", () => {
  const value = (options) => bufferSetupStat(options).value;
  assert.equal(
    value({
      requestedMb: 256,
      connections: 4,
      attempt: "unavailable   timeout   5001 ms",
      sample: { flow: { uptime: 9 } }
    }),
    "256 MB x4   unavailable   timeout   5001 ms   service 9s"
  );
  assert.equal(
    value({ requestedMb: 0, connections: 1, attempt: "skipped   settings off", sample: null }),
    "auto x1   skipped   settings off   service no answer"
  );
});
