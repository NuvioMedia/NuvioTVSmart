// Keep the web bundle and the private companion on the same loopback origin.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".mpd": "application/dash+xml",
  ".m4s": "video/iso.segment",
  ".mkv": "video/x-matroska",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".vtt": "text/vtt",
  ".gif": "image/gif"
};
function rangeOf(range, size) {
  if (!range) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start > end ? null : { start, end };
}
function createService(root = path.join(__dirname, "web"), options = {}) {
  const runtime = options.companion || null;
  const updater = options.updater || null;
  const files = new Map();
  function index(dir, prefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name),
        key = prefix + "/" + entry.name;
      if (entry.isDirectory()) index(file, key);
      else if (entry.isFile()) files.set(key, file);
    }
  }
  index(root, "");
  const server = http.createServer((req, res) => {
    const port = req.socket.localPort;
    if (req.headers.host !== "127.0.0.1:" + port) return res.writeHead(403).end();
    const origin = "http://" + req.headers.host;
    if (req.headers.origin && req.headers.origin !== origin) return res.writeHead(403).end();
    if (updater && (updater.routes.has(req.url.split("?")[0]) || req.url.startsWith("/update/"))) {
      updater.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(502).end();
        else res.destroy();
      });
      return;
    }
    if (runtime && (req.url.startsWith("/_vidaa/") || runtime.routes?.has(req.url))) {
      const route = req.url.split("/")[2]?.split("?")[0];
      if (options.audit && ["rpc", "media", "stream"].includes(route)) {
        const started = Date.now();
        res.once("finish", () =>
          options.audit({
            route,
            status: res.statusCode,
            durationMs: Math.max(0, Date.now() - started)
          })
        );
      }
      runtime.handle(req, res, origin, types, rangeOf).catch(() => {
        if (!res.headersSent) res.writeHead(502).end();
        else res.destroy();
      });
      return;
    }
    if (!["GET", "HEAD"].includes(req.method)) return res.writeHead(405).end();
    let key;
    try {
      key = decodeURIComponent(req.url.split("?")[0]);
    } catch {
      return res.writeHead(400).end();
    }
    const file = files.get(key === "/" ? "/index.html" : key);
    if (!file) return res.writeHead(404).end();
    const injectRuntime = runtime && file === files.get("/index.html");
    const injectUpdater = updater && file === files.get("/update.html");
    if (injectRuntime || injectUpdater) {
      let html = fs.readFileSync(file, "utf8");
      if (injectRuntime) html = runtime.inject(html);
      if (injectUpdater) html = updater.inject(html);
      return res
        .writeHead(200, {
          "Content-Type": types[".html"],
          "Content-Length": Buffer.byteLength(html),
          "Referrer-Policy": "no-referrer",
          "Cache-Control": "no-store",
          "X-Frame-Options": "DENY",
          "Cross-Origin-Resource-Policy": "same-origin"
        })
        .end(req.method === "HEAD" ? undefined : html);
    }
    fs.stat(file, (error, stat) => {
      if (error) return res.writeHead(404).end();
      const size = stat.size;
      const headers = {
        "Content-Type": types[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
        "X-Frame-Options": "DENY"
      };
      const range = req.headers.range;
      const bounds = rangeOf(range, size);
      if (!bounds) return res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
      const { start, end } = bounds;
      if (range) headers["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
      headers["Cross-Origin-Resource-Policy"] = "same-origin";
      headers["Content-Length"] = end - start + 1;
      res.writeHead(range ? 206 : 200, headers);
      if (req.method === "HEAD" || !size) return res.end();
      const stream = fs.createReadStream(file, { start, end });
      res.on("close", () => stream.destroy());
      stream.on("error", () => res.destroy()).pipe(res);
    });
  });
  if (runtime) server.on("close", () => runtime.close());
  return server;
}
if (require.main === module) {
  const runtimePath = path.join(__dirname, "runtime.cjs");
  const sessionToken = require("node:crypto").randomBytes(32).toString("hex");
  const companion = fs.existsSync(runtimePath)
    ? require(runtimePath).createCompanion({ token: sessionToken })
    : null;
  const audit =
    process.env.NUVIO_VIDAA_LOG === "1" ? (event) => console.log(JSON.stringify(event)) : undefined;
  const tool = path.join(__dirname, "update-tool.cjs");
  const updater = fs.existsSync(tool)
    ? require("./update.cjs").createUpdater({
        tool,
        appRoot: process.env.NUVIO_APP_ROOT || "/APPS/nuvio-app",
        token: sessionToken
      })
    : null;
  const server = createService(undefined, { companion, audit, updater });
  server.maxConnections = 64;
  server.listen(8810, "127.0.0.1", () => console.log("http://127.0.0.1:8810/"));
  const stop = () => {
    server.close();
    server.closeAllConnections();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
module.exports = { createService, rangeOf };
