"use strict";
const http = require("node:http");
const { randomBytes } = require("node:crypto");
const { usenet } = require("./engine.cjs");

process.on("disconnect", () => process.exit(0));
process.once("message", ({ origin }) => {
  const prefix = "/" + randomBytes(32).toString("hex");
  const app = usenet.app();
  const server = http.createServer((req, res) => {
    // Only the page knows the prefix, and only its origin can read the answers.
    if (
      req.headers.host !== "127.0.0.1:" + server.address().port ||
      !req.url.startsWith(prefix + "/")
    )
      return res.writeHead(404).end();
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    const setHeader = res.setHeader.bind(res);
    res.setHeader = (name, value) =>
      setHeader(
        name,
        name.toLowerCase() === "location" && String(value).startsWith("/") ? prefix + value : value
      );
    // The engine answers ranges with status 200, which Chromium rejects after a seek.
    const writeHead = res.writeHead.bind(res);
    res.writeHead = (status, ...rest) =>
      writeHead(status === 200 && rest.at(-1)?.["Content-Range"] ? 206 : status, ...rest);
    req.url = req.url.slice(prefix.length);
    app(req, res);
  });
  server.listen(0, "127.0.0.1", () => {
    // The engine reads its own archive parts at `http://127.0.0.1:${port}/nzb/...`.
    usenet.setPort(server.address().port + prefix);
    if (process.connected) process.send("http://127.0.0.1:" + server.address().port + prefix);
  });
});
