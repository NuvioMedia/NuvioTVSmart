/* global module, require, Buffer, setTimeout, clearTimeout */
"use strict";
var create = require("./mkv-source.cjs");
var crypto = require("crypto");
var urlModule = require("url");
var dns = require("dns");

// Resolve and check the address on the actual connection. The native URL has
// already been resolved by the player. Never follow a redirect from this route.
function lookup(hostname, options, callback) {
  dns.lookup(hostname, 4, function (error, address) {
    if (error) return callback(error);
    var bytes = address.split(".").map(Number);
    var a = bytes[0],
      b = bytes[1],
      c = bytes[2];
    if (
      bytes.length !== 4 ||
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) ||
      (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    )
      return callback(Error("Unsupported media address"));
    callback(null, address, 4);
  });
}

// The caller already enforces local clients. Never include a source in a path,
// an error response, a log message or an on-disk playlist.
function range(value, size) {
  if (value == null) return [0, size];
  var parts = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!parts || (!parts[1] && !parts[2])) return null;
  if (!Number.isSafeInteger(Number(parts[1])) || !Number.isSafeInteger(Number(parts[2])))
    return null;
  var a = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]));
  var b = parts[1] && parts[2] ? Math.min(size, Number(parts[2]) + 1) : size;
  return Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && a < b && a < size
    ? [a, b]
    : null;
}
function json(res, status, body) {
  if (res.finished || res.destroyed) return;
  var data = JSON.stringify(body || {});
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(data)
  });
  res.end(data);
}
function serve(req, res, session) {
  var size = session.info.size;
  var value = req.headers.range;
  var bounds = range(value, size);
  res.setHeader("Accept-Ranges", "bytes");
  if (!bounds) {
    res.writeHead(416, { "Content-Range": "bytes */" + size });
    res.end();
    return;
  }
  var pos = bounds[0],
    end = bounds[1];
  res.setHeader("Content-Type", "video/x-matroska");
  res.setHeader("Content-Length", end - pos);
  if (value) res.setHeader("Content-Range", "bytes " + pos + "-" + (end - 1) + "/" + size);
  res.statusCode = value ? 206 : 200;
  if (req.method === "HEAD") return res.end();
  if (session.outputs.length >= 3) {
    res.removeHeader("Content-Length");
    res.removeHeader("Content-Range");
    return json(res, 503);
  }
  session.outputs.push(res);
  var ended = false;
  function done() {
    if (ended) return;
    ended = true;
    session.outputs = session.outputs.filter(function (x) {
      return x !== res;
    });
    res.removeListener("drain", pump);
  }
  res.on("close", done);
  res.on("finish", done);
  res.on("error", done);
  function fail() {
    done();
    if (!res.destroyed) res.destroy();
  }
  function pump() {
    if (ended) return;
    if (pos >= end) return res.end();
    session.touch();
    Promise.resolve()
      .then(function () {
        return session.source.piece(pos);
      })
      .then(function (piece) {
        if (ended) return;
        var off = pos - piece[0];
        var data = piece[1].slice(off, off + Math.min(end - pos, piece[1].length - off));
        if (off < 0 || !data.length) throw Error("offset");
        pos += data.length;
        if (res.write(data)) pump();
        else res.once("drain", pump);
      })
      .catch(fail);
  }
  pump();
}
function handler(reader) {
  var current = null;
  function stop(s) {
    if (!s || current !== s) return;
    current = null;
    clearTimeout(s.timer);
    s.source.close();
    s.outputs.slice().forEach(function (res) {
      res.destroy();
    });
    s.outputs = [];
  }
  function open(req, res) {
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || ""))
      return json(res, 415);
    var data = "",
      aborted = false;
    res.on("close", function () {
      aborted = true;
    });
    req.setEncoding("utf8");
    req.on("error", function () {
      aborted = true;
    });
    req.on("data", function (chunk) {
      if (aborted) return;
      if (data.length + chunk.length > 16384) {
        aborted = true;
        data = "";
        json(res, 413);
        return;
      }
      data += chunk;
    });
    req.on("end", function () {
      if (aborted) return;
      var url, trackNumbers;
      try {
        var body = JSON.parse(data);
        url = body.url;
        trackNumbers = body.trackNumbers;
        if (
          typeof url !== "string" ||
          !/^https:\/\//i.test(url) ||
          /[\s\\]/.test(url) ||
          !Array.isArray(trackNumbers) ||
          trackNumbers.length < 32 ||
          trackNumbers.length > 128 ||
          !trackNumbers.every(function (n) {
            return Number.isSafeInteger(n) && n > 0;
          })
        )
          throw Error("Invalid media request");
        data = "";
        var parsed = urlModule.URL ? new urlModule.URL(url) : urlModule.parse(url);
        if (
          parsed.protocol !== "https:" ||
          !parsed.hostname ||
          parsed.auth ||
          parsed.username ||
          parsed.password ||
          parsed.hash ||
          !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(parsed.hostname) ||
          /\.(localhost|local|internal)$/i.test(parsed.hostname) ||
          (parsed.port && parsed.port !== "443")
        )
          throw Error("source");
      } catch (_) {
        return json(res, 400);
      }
      var s;
      try {
        s = {
          key: crypto.randomBytes(18).toString("hex"),
          source: create(reader, url, trackNumbers, lookup),
          outputs: []
        };
      } catch (_) {
        return json(res, 503);
      }
      url = null;
      // One player: a session left by a closed app must not block the next one.
      stop(current);
      current = s;
      s.touch = function () {
        if (current !== s) return;
        clearTimeout(s.timer);
        s.timer = setTimeout(
          function () {
            stop(s);
            if (!s.info) json(res, 504);
          },
          s.info ? 180000 : 10000
        );
      };
      s.touch();
      res.on("close", function () {
        if (!res.finished) stop(s);
      });
      s.source.init().then(
        function (info) {
          if (current !== s) return;
          s.info = info;
          s.touch();
          json(res, 200, { path: "/mkv/" + s.key });
        },
        function () {
          stop(s);
          json(res, 422);
        }
      );
    });
  }
  function handle(req, res, parsed) {
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/i.test(req.headers.host || ""))
      return json(res, 403);
    var origin = String(req.headers.origin || "");
    if (origin && origin !== "null" && origin !== "file://") return json(res, 403);
    res.setHeader("Access-Control-Allow-Origin", origin || "null");
    res.setHeader("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");
    res.setHeader("Cache-Control", "private, no-store");
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Range"
      });
      res.end();
      return;
    }
    if (parsed.pathname === "/mkv/open" && req.method === "POST") return open(req, res);
    var p = /^\/mkv\/([a-f0-9]{36})\/(stream\.mkv|alive|stop)$/.exec(parsed.pathname);
    var s = current;
    if (!p || !s || !s.info || p[1] !== s.key) return json(res, 404);
    if (p[2] === "alive" && req.method === "GET") {
      s.touch();
      return json(res, 200);
    }
    if (p[2] === "stop" && req.method === "POST") {
      stop(s);
      return json(res, 200);
    }
    if (p[2] === "stream.mkv" && (req.method === "HEAD" || req.method === "GET"))
      return serve(req, res, s);
    json(res, 405);
  }
  return {
    handle: handle,
    close: function () {
      stop(current);
    }
  };
}
module.exports = { handler: handler, range: range };
