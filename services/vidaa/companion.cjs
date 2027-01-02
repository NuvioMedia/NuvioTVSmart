"use strict";
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const { createTransport, readLimited } = require("./transport.cjs");
const { createLogBuffer } = require("./log-buffer.cjs");
const { createLogShare } = require("./log-share.cjs");
const { createSubtitleWorker } = require("./subtitle-worker-client.cjs");
const { createTorrents } = require("./torrents.cjs");
const { createUsenet } = require("./usenet.cjs");
const { handlePhoneService } = require("../phone-services.js");
const phoneServices = [
  require("../subtitle-font-upload.cjs"),
  require("../phone-config.cjs"),
  require("../custom-poster-config.cjs")
];
const { validatePluginFetchRequest } = require("../../js/core/player/pluginSecurity.js");

// The settings screens call these pages on the port reported by "health".
const PHONE_ROUTES = new Set(["/font-upload", "/phone-config", "/poster-config"]);
const TRANSIENT_SUBTITLE_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "RANGE_TIMEOUT",
  "RANGE_ABORTED"
]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function defaultServiceLogFile(dataRoot) {
  if (process.env.NUVIO_VIDAA_SERVICE_LOG_FILE) return process.env.NUVIO_VIDAA_SERVICE_LOG_FILE;
  const match = /^(\/APPS\/nuvio-app)(?:\/|$)/.exec(dataRoot || __dirname || "");
  return match ? path.join(match[1], "previous-service-log.json") : "";
}

function errorText(error, fallback = "VIDAA service request failed") {
  const raw = String(error?.message || error || fallback);
  // Never return media URLs (possibly signed) to the page or logs.
  return raw.replace(/https?:\/\/[^\s"'<>]+/gi, "<url>").slice(0, 400);
}

function createCompanion(options = {}) {
  const directory = options.directory || __dirname;
  const serviceLogs = createLogBuffer({
    file: options.logFile === undefined ? defaultServiceLogFile(options.dataRoot) : options.logFile,
    captureConsole: options.captureLogs !== false,
    maxEntries: options.maxLogEntries
  });
  const logShare = createLogShare({
    logBuffer: serviceLogs,
    ttlMs: options.logShareTtlMs
  });
  const transport = createTransport(options.open);
  const subtitleWorker = createSubtitleWorker({
    directory,
    workerPath: options.subtitleWorkerPath
  });
  const torrents = createTorrents({ directory, ...(options.engine || {}) });
  const usenet = createUsenet({ directory, ...(options.engine || {}) });
  const token = options.token || randomBytes(32).toString("hex");
  const sources = new Map();
  let lastError = null;
  const health = {
    protocolVersion: 1,
    serviceVersion: 1,
    runtimeVersion: "nuvio-vidaa/1",
    quickjsVersion: "quickjs-emscripten/0.32.0 (app-worker)",
    workerSupport: true,
    maxConcurrency: 10,
    memoryTier: "bounded",
    jsPluginCapability: true,
    networkBoundary: true,
    engineFs: torrents.available
  };
  function localSource(value, origin) {
    const target = new URL(value);
    if (usenet.owns(target)) return target.href;
    if (target.origin === origin) {
      if (!/^\/(media\/|_vidaa\/(media|stream)\/)/.test(target.pathname))
        throw Error("Invalid media path");
      return target.href;
    }
    // The subtitle worker reads the media host directly, as the validated
    // 1.8.3 extractor did on the projector. Relaying its range requests
    // through this service process made the whole service restart on a real
    // film with an embedded SRT track.
    return target.href;
  }
  async function extractEmbeddedSubtitle(method, p, origin) {
    const run = async () => {
      const url = localSource(p.url, origin);
      const parameters = { ...p, url };
      if (method === "bitmapSubtitleWindow") {
        // A 120 s window of a 4K PGS track grew the worker and its reply until
        // the whole service restarted. Keep each reply bounded; the app
        // reloads the next 30 s window before this one ends.
        const startSeconds = Math.max(0, Number(p.startSeconds) || 0);
        const endSeconds = Math.max(startSeconds + 1, Number(p.endSeconds) || startSeconds + 30);
        parameters.startSeconds = startSeconds;
        parameters.endSeconds = Math.min(endSeconds, startSeconds + 30);
      }
      return subtitleWorker.request(method, parameters);
    };
    try {
      return await run();
    } catch (error) {
      if (!TRANSIENT_SUBTITLE_CODES.has(String(error?.code || ""))) throw error;
      // A reused CDN connection can be closed between windows: retry once.
      await sleep(50);
      return run();
    }
  }

  async function dispatch(method, p, origin, signal) {
    switch (method) {
      case "health":
        return { ...health, port: Number(new URL(origin).port) };
      case "mediaService":
        return { url: await usenet.start(origin) };
      case "diagnostics":
        return {
          ...health,
          ...transport.diagnostics(),
          mediaRequests,
          lastError,
          recentLogs: serviceLogs.getLogs(),
          previousLogs: serviceLogs.getPreviousLogs(),
          logShare: Boolean(logShare.state),
          subtitleWorker: subtitleWorker.status(),
          node: process.versions.node
        };
      case "startLogShare":
        return logShare.start(p.logs || []);
      case "pushLogShareLogs":
        return { pushed: logShare.push(p.logs || []), active: Boolean(logShare.state) };
      case "stopLogShare":
        logShare.stop();
        return { stopped: true };
      case "media": {
        const url = origin + transport.media(p.url, p.headers);
        if (sources.size >= 48) sources.delete(sources.keys().next().value);
        sources.set(new URL(p.url).href, url);
        return { url };
      }
      case "pluginFetch": {
        const result = validatePluginFetchRequest(p);
        if (!result.ok) throw Error("Invalid plugin request");
        return transport.pluginFetch({ ...p, url: result.url, headers: result.headers }, signal);
      }
      case "cancel":
        return { cancelled: transport.cancel(p.requestId) };
      case "clearCache":
        sources.clear();
        await subtitleWorker.clear().catch(() => {});
        return { cleared: true };
      case "torrentOpen":
      case "torrentStream":
      case "torrentStop":
      case "torrentStats":
      case "torrentCacheClear":
        return torrents.action(method, p, origin);
      case "tracks":
        return subtitleWorker.request("tracks", { url: localSource(p.url, origin) });
      case "embeddedSubtitleTimeline":
      case "embeddedSubtitleTextWindow":
      case "bitmapSubtitlePrepare":
      case "bitmapSubtitleWindow":
        return extractEmbeddedSubtitle(method, p, origin);
      default:
        throw Error("Unknown method");
    }
  }
  let active = 0;
  let mediaRequests = 0;
  async function handle(req, res, origin, types, rangeOf) {
    if (req.headers.origin && req.headers.origin !== origin) return res.writeHead(403).end();
    if (req.url.startsWith("/_vidaa/stream/") || req.url.startsWith("/_vidaa/media/")) {
      if (!["GET", "HEAD"].includes(req.method)) return res.writeHead(405).end();
      if (req.headers["sec-fetch-site"] === "cross-site") return res.writeHead(403).end();
      if (mediaRequests >= 16) return res.writeHead(429).end();
      mediaRequests++;
      res.once("close", () => {
        mediaRequests--;
      });
      const handled = req.url.startsWith("/_vidaa/stream/")
        ? torrents.serve(req, res, types, rangeOf)
        : transport.relay(req, res);
      return Promise.resolve(handled).catch((error) => {
        const code = String(error?.code || "VIDAA_MEDIA_FAILED");
        const text = errorText(error);
        lastError = { method: "media", code, errorText: text, at: Date.now() };
        console.error("[vidaa] media failed (" + code + "): " + text);
        throw error;
      });
    }
    if (req.url !== "/_vidaa/rpc" && !PHONE_ROUTES.has(req.url)) return res.writeHead(404).end();
    const headers = {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    };
    if (
      req.method !== "POST" ||
      req.headers.origin !== origin ||
      req.headers["content-type"]?.split(";")[0] !== "application/json"
    )
      return res.writeHead(403).end();
    if (req.url === "/_vidaa/rpc" && req.headers["x-nuvio-session"] !== token)
      return res.writeHead(403, headers).end(
        JSON.stringify({
          returnValue: false,
          errorCode: "VIDAA_SESSION_EXPIRED",
          errorText: "VIDAA session expired"
        })
      );
    if (active >= 16)
      return res
        .writeHead(429, headers)
        .end(JSON.stringify({ returnValue: false, errorText: "Runtime busy" }));
    active++;
    const abort = new AbortController();
    res.once("close", () => abort.abort());
    let method = "";
    try {
      const payload = JSON.parse((await readLimited(req, 4 * 1024 * 1024)).toString());
      if (PHONE_ROUTES.has(req.url)) {
        const { status, json } = await handlePhoneService({ route: req.url, payload });
        return res.writeHead(status, headers).end(JSON.stringify(json));
      }
      method = String(payload?.method || "");
      const parameters = payload?.parameters || {};
      const result = await dispatch(method, parameters, origin, abort.signal);
      res.writeHead(200, headers).end(JSON.stringify({ ...result, returnValue: true }));
    } catch (error) {
      const code = String(error?.code || "VIDAA_REQUEST_FAILED");
      const text = errorText(error);
      lastError = { method, code, errorText: text, at: Date.now() };
      console.error("[vidaa] " + method + " failed (" + code + "): " + text);
      if (!res.headersSent)
        res.writeHead(400, headers).end(
          JSON.stringify({
            returnValue: false,
            errorCode: code,
            errorText: text
          })
        );
    } finally {
      active--;
    }
  }
  return {
    handle,
    routes: PHONE_ROUTES,
    inject(html) {
      return html.replace(
        "<head>",
        '<head><script>window.__NUVIO_VIDAA_SESSION__="' +
          token +
          '";window.__NUVIO_VIDAA_ENGINE__=' +
          torrents.available +
          ";</script>"
      );
    },
    close() {
      subtitleWorker.stop();
      logShare.stop();
      serviceLogs.close();
      torrents.stop();
      usenet.stop();
      for (const service of phoneServices) service.stopAll();
      transport.close();
    }
  };
}
module.exports = { createCompanion };
