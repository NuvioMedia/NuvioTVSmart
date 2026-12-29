// Loopback-only prototype. The host runtime must provide Node's HTTP and filesystem APIs.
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
function createService(root = path.join(__dirname, "web")) {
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
    if (!["GET", "HEAD"].includes(req.method)) return res.writeHead(405).end();
    let key;
    try {
      key = decodeURIComponent(req.url.split("?")[0]);
    } catch {
      return res.writeHead(400).end();
    }
    const file = files.get(key === "/" ? "/index.html" : key);
    if (!file) return res.writeHead(404).end();
    fs.stat(file, (error, stat) => {
      if (error) return res.writeHead(404).end();
      const size = stat.size;
      const headers = {
        "Content-Type": types[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
        "X-Frame-Options": "DENY"
      };
      let start = 0,
        end = size - 1;
      const range = req.headers.range;
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        const invalid = () => res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
        if (!m || (!m[1] && !m[2])) return invalid();
        if (!m[1]) start = Math.max(0, size - Number(m[2]));
        else {
          start = Number(m[1]);
          if (m[2]) end = Math.min(end, Number(m[2]));
        }
        if (start > end) return invalid();
        headers["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
      }
      headers["Content-Length"] = end - start + 1;
      res.writeHead(range ? 206 : 200, headers);
      if (req.method === "HEAD" || !size) return res.end();
      const stream = fs.createReadStream(file, { start, end });
      res.on("close", () => stream.destroy());
      stream.on("error", () => res.destroy()).pipe(res);
    });
  });
  return server;
}
if (require.main === module)
  createService().listen(8810, "127.0.0.1", () => console.log("http://127.0.0.1:8810/"));
module.exports = { createService };
