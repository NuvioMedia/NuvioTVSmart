import test from "node:test";
import assert from "node:assert/strict";

const storage = new Map();
globalThis.localStorage = {
  get length() {
    return storage.size;
  },
  key: (index) => Array.from(storage.keys())[index] ?? null,
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear()
};

const { buildUsenetDiagnosticsBody, buildUsenetTuneView, formatShortBytes, formatUsenetTemplate } =
  await import("./settingsUsenetDiagnostics.js");
const { StatsContent, StatsPeriod, UsenetSourceStats, RequestOutcome, SearchOutcome } =
  await import("../../../core/usenet/usenetSourceStats.js");

const t = (key, params, fallback) => fallback || key;
const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );

test("Android placeholders including floats are formatted", () => {
  assert.equal(formatUsenetTemplate("%1$.1f%% (%2$d missing)", [93.76, 3]), "93.8% (3 missing)");
  assert.equal(formatUsenetTemplate("%.2f GiB", [1.5]), "1.50 GiB");
  assert.equal(formatUsenetTemplate("%1$d · %2$d today", [12, 4]), "12 · 4 today");
  assert.equal(formatUsenetTemplate("plain %%", []), "plain %%");
  assert.equal(formatUsenetTemplate("plain %%", [1]), "plain %");
  assert.equal(formatShortBytes(512), "512 B");
  assert.equal(formatShortBytes(1536), "1.5 KB");
});

test("tune dialog follows Android phases, buttons and summaries", () => {
  const provider = {
    id: "p1",
    name: "Provider",
    host: "news.example",
    port: 563,
    tls: true,
    connections: 20
  };
  const initial = buildUsenetTuneView({
    t,
    escapeHtml,
    state: { provider, running: false, stopped: false, progress: null, outcome: null }
  });
  assert.match(initial.messageHtml, /Checks how many connections/);
  assert.deepEqual(
    initial.buttons.map((button) => [button.id, button.primary]),
    [
      ["cancel", false],
      ["start", true]
    ]
  );

  const running = buildUsenetTuneView({
    t,
    escapeHtml,
    state: {
      provider,
      running: true,
      stopped: false,
      outcome: null,
      progress: { phase: "limit", connections: 8, port: 563, tls: true, readings: [] }
    }
  });
  assert.match(running.messageHtml, /8 accepted so far/);
  assert.deepEqual(
    running.buttons.map((button) => button.id),
    ["stop"]
  );
  assert.equal(running.primaryId, "stop");

  const success = buildUsenetTuneView({
    t,
    escapeHtml,
    state: {
      provider,
      running: false,
      stopped: false,
      progress: null,
      outcome: {
        ok: true,
        result: {
          limit: 12,
          tried: 13,
          port: 443,
          tls: true,
          connections: 11,
          fastestConnections: 4,
          mbps: 88,
          readings: [{ port: 443, tls: true, connections: 4, mbps: 88 }],
          downloadedBytes: 1536
        }
      }
    }
  });
  assert.match(success.messageHtml, /Connection limit: 12/);
  assert.match(success.messageHtml, /above the limit/);
  assert.match(success.messageHtml, /Recommended: port 443 with a connection allowance of 11/);
  assert.match(success.messageHtml, /1\.5 KB/);
  assert.match(success.messageHtml, /Port 443, 4 connections: 88 Mbps/);
  assert.deepEqual(
    success.buttons.map((button) => button.id),
    ["cancel", "apply"]
  );
  assert.equal(success.primaryId, "apply");

  const unchanged = buildUsenetTuneView({
    t,
    escapeHtml,
    state: {
      provider,
      running: false,
      stopped: false,
      progress: null,
      outcome: {
        ok: true,
        result: {
          limit: null,
          tried: 5,
          port: 563,
          tls: true,
          connections: 20,
          fastestConnections: 4,
          mbps: 90,
          readings: [],
          downloadedBytes: 0
        }
      }
    }
  });
  assert.match(unchanged.messageHtml, /none found up to 5/);
  assert.match(unchanged.messageHtml, /Nothing to apply/);
  assert.deepEqual(
    unchanged.buttons.map((button) => button.id),
    ["again", "close"]
  );
  assert.equal(unchanged.primaryId, "close");

  const stopped = buildUsenetTuneView({
    t,
    escapeHtml,
    state: { provider, running: false, stopped: true, progress: null, outcome: null }
  });
  assert.match(stopped.messageHtml, /Stopped\. Nothing was changed/);

  const failed = buildUsenetTuneView({
    t,
    escapeHtml,
    state: {
      provider,
      running: false,
      stopped: false,
      progress: null,
      outcome: { ok: false, reason: "connect", connect: "auth" }
    }
  });
  assert.match(failed.messageHtml, /Could not connect/);
});

test("diagnostics body shows startup placeholder, filters and source cards", () => {
  UsenetSourceStats.setPeriod(StatsPeriod.LAST_30_DAYS);
  UsenetSourceStats.setContent(StatsContent.ALL);
  UsenetSourceStats.reset();
  UsenetSourceStats.indexerRequest("idx-a", "movie", RequestOutcome.ANSWERED, 100);
  UsenetSourceStats.indexerSearch("idx-a", "movie", SearchOutcome.ANSWERED, 4);
  UsenetSourceStats.remember(["https://idx.example/a"], "idx-a", "movie");
  UsenetSourceStats.grabbed("https://idx.example/a");
  UsenetSourceStats.played("https://idx.example/a");

  const html = buildUsenetDiagnosticsBody({
    t,
    escapeHtml,
    config: {
      indexers: [{ id: "idx-a", name: "Indexer A", apiUrl: "https://idx.example" }],
      providers: []
    },
    renderAction: ({ focusKey, title, subtitle, value }) =>
      `<button data-focus-key="${escapeHtml(focusKey)}">${escapeHtml(title)}${value ? `=${escapeHtml(value)}` : ""}</button>`
  });
  assert.ok(html.includes('data-focus-key="integration:usenet:statsPeriod"'));
  assert.ok(html.includes('data-focus-key="integration:usenet:statsContent"'));
  assert.ok(html.includes('data-focus-key="integration:usenet:statsReset"'));
  assert.ok(html.includes("INDEXER A"));
  assert.ok(html.includes("4 releases on average"));
  assert.ok(html.includes("https://idx.example") === false);
  assert.ok(html.includes("No data yet") === false);
});
