const http = require("node:http");
const os = require("node:os");
const fs = require("node:fs");
const types = {
  "/": "text/html; charset=utf-8",
  "/probe.js": "text/javascript",
  "/test264.mp4": "video/mp4",
  "/test265.mp4": "video/mp4",
  "/test.webm": "video/webm",
};
const files = new Map(
  Object.entries(types).map(([url, type]) => [
    url,
    {
      type,
      data: fs.readFileSync(
        __dirname + "/probe/" + (url === "/" ? "index.html" : url.slice(1)),
      ),
    },
  ]),
);
const server = http.createServer((req, res) => {
  const item = files.get(req.url);
  if (!item) return res.writeHead(404).end();
  if (!["GET", "HEAD"].includes(req.method)) return res.writeHead(405).end();
  const { type, data } = item,
    size = data.length;
  const headers = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  };
  let start = 0,
    end = size - 1;
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    const invalid = () =>
      res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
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
  res.end(req.method === "HEAD" ? undefined : data.subarray(start, end + 1));
});
if (require.main === module)
  server.listen(8765, "0.0.0.0", () => {
    for (const net of Object.values(os.networkInterfaces()).flat())
      if (net.family === "IPv4" && !net.internal)
        console.log("http://" + net.address + ":8765/");
    console.log("Ctrl+C per terminare / Press Ctrl+C to stop");
  });
module.exports = server;
