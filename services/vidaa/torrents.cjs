"use strict";
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const { startEngineProcess } = require("./engine-process.cjs");
function createTorrents({ directory = __dirname, metainfo = null, fixturePort = 0 } = {}) {
  const available = fs.existsSync(path.join(directory, "engine.cjs"));
  let current;
  function stop(s = current, message = "Torrent stopped") {
    if (!s || s !== current) return;
    current = null;
    clearTimeout(s.timeout);
    clearTimeout(s.idle);
    for (const res of s.streams.values()) res.destroy();
    s.reject(Error(message));
    s.child.kill();
  }
  function touch(s) {
    clearTimeout(s.idle);
    s.idle = setTimeout(() => (s.streams.size ? touch(s) : stop(s)), 10 * 60 * 1000);
    s.idle.unref();
  }
  function open({ infoHash, magnet, settings = {} }) {
    const hash = String(infoHash || "").toLowerCase();
    if (!available || !/^[0-9a-f]{40}$/.test(hash)) throw Error("Invalid torrent");
    if (current?.hash === hash) {
      touch(current);
      return current.ready;
    }
    stop();
    const { child, detail } = startEngineProcess(path.join(directory, "engine-worker.cjs"), {
      heapMb: 96,
      init: {
        hash,
        profile: settings.profile,
        upload: settings.upload === true,
        trackers: magnet ? new URL(magnet).searchParams.getAll("tr") : [],
        metainfo,
        fixturePort
      }
    });
    const s = (current = { hash, child, streams: new Map(), stats: {}, id: randomUUID() });
    s.ready = new Promise((resolve, reject) => {
      s.resolve = resolve;
      s.reject = reject;
    });
    s.timeout = setTimeout(() => stop(s), 90000);
    touch(s);
    child.on("error", (error) => {
      if (s !== current) return;
      const message =
        "Torrent stopped (" + (error?.code || error?.message || "child process error") + ")";
      console.error("[vidaa] " + message);
      stop(s, message);
    });
    child.on("exit", (code, signal) => {
      if (s !== current) return;
      const message =
        "Torrent stopped (" +
        (code === null ? "signal " + signal : "exit " + code) +
        ")" +
        detail();
      console.error("[vidaa] " + message);
      stop(s, message);
    });
    child.on("message", (message) => {
      if (current !== s) return;
      if (message.kind === "error") {
        const text = String(message.message || "")
          .replace(/https?:\/\/[^\s"'<>]+/gi, "<url>")
          .slice(0, 200);
        const reason = text ? "Torrent stopped: " + text : "Torrent stopped";
        console.error("[vidaa] " + reason);
        return stop(s, reason);
      }
      if (message.kind === "ready") {
        clearTimeout(s.timeout);
        s.files = message.files;
        return s.resolve({ files: s.files });
      }
      if (message.kind === "stats") {
        s.stats = message;
        return;
      }
      const res = s.streams.get(message.id);
      if (!res) return;
      if (message.kind === "failed") return res.destroy();
      if (message.kind === "end") return res.end();
      if (message.kind === "data") {
        const next = () => {
          if (child.connected) child.send({ kind: "next", id: message.id });
        };
        if (res.write(message.chunk)) next();
        else res.once("drain", next);
      }
    });
    return s.ready;
  }
  function action(method, p, origin) {
    const s = current;
    if (method === "torrentOpen") return open(p);
    if (method === "torrentCacheClear") {
      const used = stats().cacheUsed || 0;
      stop();
      return { reclaimedBytes: used };
    }
    if (method === "torrentStats") return stats();
    if (method === "torrentStop") {
      if (s && s.hash === String(p.infoHash).toLowerCase()) stop();
      return {};
    }
    if (method !== "torrentStream" || !s?.files || s.hash !== String(p.infoHash).toLowerCase())
      throw Error("Torrent not available");
    const file =
      p.fileIndex === -1
        ? s.files
            .filter((f) => /\.(mkv|mp4|webm|mov|avi|m4v|ts)$/i.test(f.path))
            .sort((a, b) => b.size - a.size)[0]
        : s.files[p.fileIndex];
    if (
      !file ||
      !/\.(mkv|mp4|webm|mov|avi|m4v|ts|m2ts|mpg|mpeg|wmv|flv|ogv|mp3|flac|m4a|ogg|wav)$/i.test(
        file.path
      ) ||
      !Number.isSafeInteger(file.size) ||
      file.size <= 0
    )
      throw Error("Torrent file unavailable");
    s.file = file;
    const ext = /\.[a-z0-9]{1,6}$/i.exec(file.path)?.[0] || ".bin";
    s.route = "/_vidaa/stream/" + s.id + "/" + file.index + ext;
    return { fileIndex: file.index, url: origin + s.route };
  }
  function stats() {
    if (!current) return { running: false, cacheUsed: 0 };
    const s = current.stats;
    return {
      ...s,
      running: true,
      fileSize: current.file?.size || 0,
      cacheUsed: Math.min(32 * 1024 * 1024, s.verified || 0)
    };
  }
  function serve(req, res, types, rangeOf) {
    const s = current;
    if (!s?.route || req.url !== s.route) return res.writeHead(404).end();
    if (s.streams.size >= 8) return res.writeHead(503).end();
    const size = s.file.size;
    const range = rangeOf(req.headers.range, size);
    if (!range) return res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
    const { start, end } = range;
    const headers = {
      "Content-Type": types[path.extname(s.route).toLowerCase()] || "application/octet-stream",
      "Content-Length": end - start + 1,
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff"
    };
    if (req.headers.range) headers["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
    res.writeHead(req.headers.range ? 206 : 200, headers);
    if (req.method === "HEAD") return res.end();
    touch(s);
    const id = randomUUID();
    s.streams.set(id, res);
    res.on("close", () => {
      s.streams.delete(id);
      if (current === s && s.child.connected) s.child.send({ kind: "close", id });
    });
    if (s.child.connected) s.child.send({ kind: "read", id, index: s.file.index, start, end });
  }
  return { available, action, serve, stop };
}
module.exports = { createTorrents };
