import { localRuntimeBaseUrl } from "./usenetResolver.js";

const TUNE_FAILURES = new Set(["connect", "test_data", "missing_articles", "too_slow"]);

function normalizeReading(reading) {
  if (!reading || typeof reading !== "object") return null;
  const port = Number(reading.port);
  const connections = Number(reading.connections);
  const mbps = Number(reading.mbps);
  if (!Number.isFinite(port) || !Number.isFinite(connections) || !Number.isFinite(mbps))
    return null;
  return { port, tls: Boolean(reading.tls), connections, mbps };
}

export function normalizeTuneStatus(value) {
  const data = value && typeof value === "object" ? value : {};
  const progress =
    data.progress && typeof data.progress === "object"
      ? {
          phase: String(data.progress.phase || ""),
          connections: Math.max(0, Number(data.progress.connections) || 0),
          port: Number(data.progress.port) || 0,
          tls: Boolean(data.progress.tls),
          readings: (Array.isArray(data.progress.readings) ? data.progress.readings : [])
            .map(normalizeReading)
            .filter(Boolean)
        }
      : null;
  let outcome = null;
  if (data.outcome && typeof data.outcome === "object") {
    if (
      data.outcome.ok === true &&
      data.outcome.result &&
      typeof data.outcome.result === "object"
    ) {
      const result = data.outcome.result;
      outcome = {
        ok: true,
        result: {
          limit:
            result.limit == null || !Number.isFinite(Number(result.limit))
              ? null
              : Math.max(0, Math.trunc(Number(result.limit))),
          tried: Math.max(0, Math.trunc(Number(result.tried) || 0)),
          port: Number(result.port) || 0,
          tls: Boolean(result.tls),
          connections: Math.max(1, Math.trunc(Number(result.connections) || 1)),
          fastestConnections: Math.max(1, Math.trunc(Number(result.fastestConnections) || 1)),
          mbps: Math.max(0, Number(result.mbps) || 0),
          readings: (Array.isArray(result.readings) ? result.readings : [])
            .map(normalizeReading)
            .filter(Boolean),
          downloadedBytes: Math.max(0, Number(result.downloadedBytes) || 0)
        }
      };
    } else {
      const reason = TUNE_FAILURES.has(String(data.outcome.reason || ""))
        ? String(data.outcome.reason)
        : "connect";
      outcome = { ok: false, reason };
      if (reason === "connect") outcome.connect = String(data.outcome.connect || "unreachable");
    }
  }
  return {
    running: Boolean(data.running),
    stopped: Boolean(data.stopped),
    progress,
    outcome
  };
}

/** Android TuneResult: whether applying it changes the saved provider. */
export function tuneChanges(result, provider = {}) {
  if (!result || !result.ok) return false;
  return (
    Number(result.port) !== Number(provider.port) ||
    Boolean(result.tls) !== (provider.tls !== false) ||
    Number(result.connections) !== Number(provider.connections)
  );
}

export function averageTuneReadingMbps(result, connections) {
  if (!result || !Array.isArray(result.readings)) return 0;
  const values = result.readings
    .filter(
      (reading) =>
        Number(reading.port) === Number(result.port) &&
        Boolean(reading.tls) === Boolean(result.tls) &&
        Number(reading.connections) === Number(connections)
    )
    .map((reading) => Number(reading.mbps) || 0);
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

async function tuneRequest(baseUrl, path, options = {}) {
  const response = await fetch(`${baseUrl}/nzb/provider-tune/${path}`, {
    method: options.method || "GET",
    headers: options.body ? { "content-type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: "no-store"
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Provider tune HTTP ${response.status}`);
  return data;
}

/** Android NntpProviderTuner through the TV's local EngineFS runtime. */
export const UsenetProviderTuner = {
  async start(provider = {}, { allowPrivateNetwork = false, pipeline = 4 } = {}) {
    const baseUrl = await localRuntimeBaseUrl();
    const data = await tuneRequest(baseUrl, "start", {
      method: "POST",
      body: {
        host: String(provider.host || "").trim(),
        port: Number(provider.port) || 0,
        tls: provider.tls !== false,
        username: String(provider.username || ""),
        password: String(provider.password || ""),
        connections: Number(provider.connections) || 20,
        allowPrivateNetwork: Boolean(allowPrivateNetwork),
        pipeline: Math.max(1, Math.min(16, Number(pipeline) || 4))
      }
    });
    return { ok: Boolean(data?.ok) };
  },

  async status() {
    try {
      const baseUrl = await localRuntimeBaseUrl();
      const data = await tuneRequest(baseUrl, "status");
      if (!data || typeof data !== "object") return null;
      return normalizeTuneStatus(data);
    } catch (_) {
      return null;
    }
  },

  async stop() {
    try {
      const baseUrl = await localRuntimeBaseUrl();
      await tuneRequest(baseUrl, "stop", { method: "POST" });
      return true;
    } catch (_) {
      return false;
    }
  }
};
