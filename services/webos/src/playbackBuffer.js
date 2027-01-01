/* Loopback RAM read-ahead buffer for progressive webOS playback (Node 8 compatible). */
var crypto = require("crypto");
var fs = require("fs");
var http = require("http");
var https = require("https");
var urlModule = require("url");
var v8 = require("v8");
var vm = require("vm");
var parseUrl = urlModule.parse;

// Node reads headers as Latin-1: escape() turns a Location sent as raw UTF-8
// back into its percent-encoded bytes, as Android's OkHttp does.
function resolveUrl(base, location) {
  return urlModule.resolve(base, String(location || "").replace(/[\x80-\xff]+/g, escape));
}

var HISTORY_BYTES = 2 * 1024 * 1024;
var SKIP_BYTES = 1024 * 1024;
var READ_CHUNK_BYTES = 256 * 1024;
var GATHER_MS = 20;
var SMALL_REQUEST_BYTES = 4 * 1024 * 1024;
var MIN_FREE_MB = 100;
// Auto runs on every TV without anyone choosing it, and audio conversion can start after
// the RAM check, so it leaves more memory free than a size picked by the user.
// shortcut: not measured on many TVs, adjust once more models report their free RAM.
var AUTO_MIN_FREE_MB = 150;
var ACTIVE_RANGE_ALLOWANCE_MB = 4;
// Debrid links are resolved on request and can take several seconds. Giving up sends the
// player to the same slow link, without the buffer for the whole video.
var META_WAIT_MS = 15000;
var MAX_REDIRECTS = 5;
var UPSTREAM_STALL_MS = 15000;
var UPSTREAM_RETRY_DELAYS = [250, 500, 1000, 2000];
var MAX_HEADER_COUNT = 40;
var MAX_HEADER_VALUE = 4096;
var MAX_HEAD_PROBE_BYTES = 256;
var BUFFER_MIB_VALUES = [64, 128, 256];
// Android PlayerSettings: MIN/MAX_PARALLEL_CONNECTION_COUNT and EARNED_PREFETCH_BYTES.
var MIN_CONNECTIONS = 2;
var MAX_CONNECTIONS = 4;
var EARNED_PREFETCH_BYTES = 1024 * 1024;
var MAX_PART_BYTES = 8 * 1024 * 1024;
var SKIPPED_HEADERS = {
  host: true,
  connection: true,
  "content-length": true,
  "transfer-encoding": true,
  range: true,
  "accept-encoding": true,
  upgrade: true,
  "proxy-connection": true,
  "keep-alive": true
};
var MEDIA_EXTENSIONS = {
  mkv: true,
  mp4: true,
  m4v: true,
  mov: true,
  webm: true,
  avi: true,
  wmv: true,
  mpg: true,
  mpeg: true,
  ts: true,
  m2ts: true,
  mts: true,
  ogv: true
};
var MIME_BY_EXTENSION = {
  mkv: "video/x-matroska",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  avi: "video/x-msvideo",
  wmv: "video/x-ms-wmv",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
  ts: "video/mp2t",
  m2ts: "video/mp2t",
  mts: "video/mp2t",
  ogv: "video/ogg"
};
var MIME_BY_TYPE = {
  "video/x-matroska": "mkv",
  "video/matroska": "mkv",
  "video/mp4": "mp4",
  "video/quicktime": "mp4",
  "video/webm": "webm",
  "video/mp2t": "ts"
};

var sessions = new Map();
// #2291 test build: byte counters and the last buffer result for the stats HUD.
var counters = { received: 0, served: 0 };
var lastSession = null;
var lastDisabled = "";
var lastFreeMb = -1;

function diagnostics() {
  var session = lastSession && !lastSession.stopped ? lastSession : null;
  var cpu = process.cpuUsage();
  return {
    uptime: Math.round(process.uptime()),
    cpuMs: Math.round((cpu.user + cpu.system) / 1000),
    rssMb: Math.round(process.memoryUsage().rss / 1048576),
    aheadMb: session ? Math.round(Math.max(0, session.hi - session.primaryCursor) / 1048576) : 0,
    received: counters.received,
    served: counters.served,
    bufferMb: session ? session.bufferMb : 0,
    connections: session ? session.connections : 0,
    reason: session
      ? session.fallbackReason || (session.error && session.error.message) || ""
      : lastDisabled,
    freeMb: lastFreeMb,
    answeredMs: session && session.answeredMs >= 0 ? session.answeredMs : -1
  };
}

var ringReleased = false;
var abandonedRequestId = "";

function releaseRing(session) {
  if (!session.ring) return;
  session.ring = null;
  ringReleased = true;
}

// Node keeps a stopped buffer's RAM for up to 20 seconds, so the next video would
// find less free memory and get a smaller buffer than the one selected.
function reclaimReleasedRing() {
  if (!ringReleased) return;
  ringReleased = false;
  try {
    v8.setFlagsFromString("--expose_gc");
    var collect = vm.runInNewContext("gc");
    collect();
    // Newer Node versions only return the memory at the start of the next collection.
    collect();
  } catch (_) {}
}

function normalizeBufferMb(value) {
  var mib = Number(value);
  return BUFFER_MIB_VALUES.indexOf(mib) >= 0 ? mib : 0;
}

function normalizeConnections(value) {
  var count = Math.trunc(Number(value));
  return count >= MIN_CONNECTIONS ? Math.min(count, MAX_CONNECTIONS) : 1;
}

function parseMeminfoMb(text) {
  var values = {};
  String(text || "")
    .split(/\r?\n/)
    .forEach(function (line) {
      var match = /^([A-Za-z_()]+):\s+(\d+)\s+kB/i.exec(line);
      if (match) values[match[1]] = Number(match[2]);
    });
  if (Number.isFinite(values.MemAvailable) && values.MemAvailable >= 0) {
    return Math.floor(values.MemAvailable / 1024);
  }
  if (Number.isFinite(values.MemFree)) {
    var total =
      values.MemFree +
      (Number(values.Buffers) || 0) +
      (Number(values.Cached) || 0) +
      (Number(values.SReclaimable) || 0);
    return Math.floor(total / 1024);
  }
  return -1;
}

function readAvailableRamMb() {
  try {
    return parseMeminfoMb(fs.readFileSync("/proc/meminfo", "utf8"));
  } catch (_) {
    return -1;
  }
}

function resolveBufferMb(requestedMb, availableMb, auto) {
  var mib = normalizeBufferMb(requestedMb);
  if (!mib || !Number.isFinite(availableMb) || availableMb < 0) return 0;
  var minFreeMb = auto ? AUTO_MIN_FREE_MB : MIN_FREE_MB;
  while (mib > 0 && availableMb - mib - ACTIVE_RANGE_ALLOWANCE_MB < minFreeMb) {
    mib = mib > 64 ? mib / 2 : 0;
  }
  return mib;
}

function isLoopbackHost(hostname) {
  var host = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return (
    !host ||
    host === "localhost" ||
    host === "::1" ||
    host === "0:0:0:0:0:0:0:1" ||
    host === "0.0.0.0" ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

function parseHttpUrl(value, allowLoopback) {
  var raw = String(value || "").trim();
  if (!raw || /[\r\n]/.test(raw)) return null;
  var parsed;
  try {
    parsed = parseUrl(raw);
  } catch (_) {
    return null;
  }
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return null;
  if (!parsed.hostname) return null;
  if (!allowLoopback && isLoopbackHost(parsed.hostname)) return null;
  return parsed;
}

function isPlaylistUrl(value) {
  var parsed = parseUrl(String(value || "").trim());
  var pathname = String(parsed && parsed.pathname ? parsed.pathname : "")
    .trim()
    .toLowerCase();
  return /\.(m3u8|mpd|m3u)$/i.test(pathname);
}

function normalizeHeaders(input) {
  var headers = {};
  var entries = [];
  if (Array.isArray(input)) {
    entries = input;
  } else if (input && typeof input === "object") {
    entries = Object.keys(input).map(function (key) {
      return [key, input[key]];
    });
  }
  entries.slice(0, MAX_HEADER_COUNT).forEach(function (entry) {
    if (!Array.isArray(entry)) return;
    var key = String(entry[0] || "").trim();
    var value = String(entry[1] == null ? "" : entry[1]).trim();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || !value) return;
    if (SKIPPED_HEADERS[key.toLowerCase()]) return;
    if (value.length > MAX_HEADER_VALUE || /[\r\n]/.test(value)) return;
    headers[key] = value;
  });
  return headers;
}

function hasHeader(headers, name) {
  var wanted = String(name || "").toLowerCase();
  return Object.keys(headers || {}).some(function (key) {
    return key.toLowerCase() === wanted;
  });
}

function getMediaExtension(urlString, sourceType) {
  var parsed = parseUrl(String(urlString || "").trim());
  var pathname = String(parsed && parsed.pathname ? parsed.pathname : "");
  var match = /\.([a-z0-9]{2,5})$/i.exec(pathname);
  var ext = match ? match[1].toLowerCase() : "";
  if (MEDIA_EXTENSIONS[ext]) return ext;
  var normalizedType = String(sourceType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  return MIME_BY_TYPE[normalizedType] || "";
}

function inspectHead(head) {
  if (!head || !head.length) return null;
  var offset = 0;
  if (head.length >= 3 && head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) offset = 3;
  while (offset < head.length && [0x20, 0x09, 0x0d, 0x0a].indexOf(head[offset]) >= 0) offset += 1;
  if (offset < head.length) {
    var text = head.slice(offset, Math.min(head.length, offset + 64)).toString("latin1");
    if (/^(#EXTM3U|<\?xml|<MPD\b)/i.test(text)) return { playlist: true };
  }
  if (
    head.length >= 4 &&
    head[0] === 0x1a &&
    head[1] === 0x45 &&
    head[2] === 0xdf &&
    head[3] === 0xa3
  ) {
    return { contentType: "video/x-matroska", final: true };
  }
  if (head.length >= 12 && head.slice(4, 8).toString("latin1") === "ftyp") {
    return { contentType: "video/mp4", final: true };
  }
  if (head.length >= 12) return { contentType: "", final: true };
  return null;
}

function resolveContentType(session) {
  if (session.sniffedType) return session.sniffedType;
  var upstream = String(session.upstreamContentType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (
    upstream &&
    upstream !== "application/octet-stream" &&
    upstream !== "binary/octet-stream" &&
    upstream !== "text/html"
  ) {
    return upstream;
  }
  if (session.extension && MIME_BY_EXTENSION[session.extension]) {
    return MIME_BY_EXTENSION[session.extension];
  }
  return upstream || "application/octet-stream";
}

function parseRangeHeader(header, total) {
  if (header == null || String(header).trim() === "") {
    return { requested: false, start: 0, end: total - 1 };
  }
  var match = /^bytes=(\d*)-(\d*)$/i.exec(String(header).trim());
  if (!match) return null;
  var startText = match[1];
  var endText = match[2];
  if (!startText && !endText) return null;
  function integer(value) {
    if (!/^\d+$/.test(value)) return NaN;
    var number = Number(value);
    return Number.isFinite(number) && number <= 9007199254740991 ? number : NaN;
  }
  if (!startText) {
    var suffix = integer(endText);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    return { requested: true, start: Math.max(0, total - suffix), end: total - 1 };
  }
  var start = integer(startText);
  if (!Number.isFinite(start) || start >= total) return null;
  var end = total - 1;
  if (endText) {
    end = integer(endText);
    if (!Number.isFinite(end) || end < start) return null;
    if (end >= total) end = total - 1;
  }
  return { requested: true, start: start, end: end };
}

function sessionMetaReady(session) {
  if (!(session.totalBytes > 0)) return false;
  if (session.headersReady && session.extension) return true;
  return Boolean(session.hi > 0 && (session.sniffDone || session.eof));
}

function notifyWaiters(session) {
  if (!session || !session.waiters.size) return;
  var waiters = Array.from(session.waiters);
  waiters.forEach(function (wake) {
    try {
      wake();
    } catch (_) {}
  });
}

function waitForChange(session, timeoutMs) {
  return new Promise(function (resolve) {
    var settled = false;
    var timer = null;
    function finish() {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      session.waiters.delete(finish);
      resolve();
    }
    session.waiters.add(finish);
    timer = setTimeout(finish, Math.max(10, Number(timeoutMs) || 1000));
  });
}

function activeMinCursor(session) {
  var min = null;
  session.streams.forEach(function (stream) {
    if (stream.closed) return;
    if (min === null || stream.cursor < min) min = stream.cursor;
  });
  return min === null ? session.primaryCursor : Math.min(min, session.primaryCursor);
}

function roomForWrite(session) {
  var cursor = Math.min(activeMinCursor(session), session.hi);
  var floor = Math.max(session.lo, cursor - HISTORY_BYTES);
  if (floor > session.lo) session.lo = floor;
  return session.capBytes - (session.hi - session.lo);
}

function clearStallTimer(session) {
  if (session.stallTimer) {
    clearTimeout(session.stallTimer);
    session.stallTimer = null;
  }
}

function clearRetryTimer(session) {
  if (session.retryTimer) {
    clearTimeout(session.retryTimer);
    session.retryTimer = null;
  }
}

function armStallTimer(session, token) {
  clearStallTimer(session);
  if (session.stopped || session.fallback || session.error) return;
  session.stallTimer = setTimeout(function () {
    session.stallTimer = null;
    if (token !== session.upstreamToken || session.stopped || session.fallback) return;
    if (session.upstreamReq) {
      try {
        session.upstreamReq.destroy(new Error("Upstream source stalled"));
      } catch (_) {}
    }
  }, UPSTREAM_STALL_MS);
}

function cancelUpstream(session) {
  cancelParts(session);
  clearStallTimer(session);
  clearRetryTimer(session);
  session.upstreamToken = (session.upstreamToken || 0) + 1;
  var req = session.upstreamReq;
  var res = session.upstreamRes;
  session.upstreamReq = null;
  session.upstreamRes = null;
  session.upstreamPaused = false;
  session.upstreamEnded = false;
  session.pendingChunk = null;
  session.pendingOffset = 0;
  if (res) {
    try {
      res.destroy();
    } catch (_) {}
  }
  if (req) {
    try {
      req.destroy();
    } catch (_) {}
  }
}

function closeLocalStream(stream) {
  if (!stream || stream.closed) return;
  if (typeof stream.cleanup === "function") stream.cleanup();
  var res = stream.res;
  if (!res) return;
  try {
    if (typeof res.destroy === "function") res.destroy();
    else res.end();
  } catch (_) {}
}

function closeAllStreams(session) {
  Array.from(session.streams).forEach(closeLocalStream);
}

function markSessionError(session, error) {
  if (session.stopped) return;
  session.error =
    error instanceof Error ? error : new Error(String(error || "Playback buffer failed"));
  cancelUpstream(session);
  closeAllStreams(session);
  notifyWaiters(session);
}

function markFallback(session, reason) {
  if (session.stopped || session.fallback) return;
  session.fallback = true;
  session.fallbackReason = String(reason || "unavailable");
  cancelUpstream(session);
  closeAllStreams(session);
  releaseRing(session);
  session.lo = 0;
  session.hi = 0;
  session.headBytes = null;
  notifyWaiters(session);
}

function writeRingBytes(session, source, start, length) {
  if (!session.ring || session.stopped || session.fallback || session.error) return 0;
  var maxRemaining =
    session.totalBytes >= 0 ? Math.max(0, session.totalBytes - session.hi) : length;
  var size = Math.min(length, maxRemaining);
  if (size <= 0) return 0;
  if (session.hi === 0 && !session.sniffedType && !session.sniffDone) {
    var probeLength = Math.min(size, MAX_HEAD_PROBE_BYTES - session.headBytes.length);
    if (probeLength > 0) {
      session.headBytes = Buffer.concat([
        session.headBytes,
        source.slice(start, start + probeLength)
      ]);
    }
    var inspected = inspectHead(session.headBytes);
    if (inspected) {
      if (inspected.playlist) {
        markFallback(session, "playlist");
        return 0;
      }
      if (inspected.contentType) {
        session.sniffedType = inspected.contentType;
        session.sniffDone = true;
      } else if (inspected.final) {
        session.sniffDone = true;
      }
    }
  }
  if (session.stopped || session.fallback || session.error) return 0;
  copyToRing(session, session.hi, source, start, size);
  session.hi += size;
  return size;
}

function copyToRing(session, offset, source, start, size) {
  var at = offset % session.capBytes;
  var first = Math.min(size, session.capBytes - at);
  source.copy(session.ring, at, start, start + first);
  if (size > first) source.copy(session.ring, 0, start + first, start + size);
}

function readRingBytes(session, offset, length) {
  var out = Buffer.allocUnsafe(length);
  var at = offset % session.capBytes;
  var first = Math.min(length, session.capBytes - at);
  session.ring.copy(out, 0, at, at + first);
  if (length > first) session.ring.copy(out, first, 0, length - first);
  return out;
}

function finishComplete(session) {
  session.eof = true;
  session.pendingChunk = null;
  session.pendingOffset = 0;
  session.upstreamEnded = false;
  clearStallTimer(session);
  clearRetryTimer(session);
  session.upstreamToken = (session.upstreamToken || 0) + 1;
  var res = session.upstreamRes;
  var req = session.upstreamReq;
  session.upstreamRes = null;
  session.upstreamReq = null;
  if (res) {
    try {
      res.destroy();
    } catch (_) {}
  }
  if (req) {
    try {
      req.destroy();
    } catch (_) {}
  }
  notifyWaiters(session);
}

function writeUpstreamData(session, chunk, start, length) {
  var written = writeRingBytes(session, chunk, start, length);
  if (written <= 0) return 0;
  session.sniffDone = session.sniffDone || session.hi >= Math.min(12, session.totalBytes || 12);
  session.retryAttempt = 0;
  session.noProgressEnds = 0;
  if (session.totalBytes >= 0 && session.hi >= session.totalBytes) {
    finishComplete(session);
  } else {
    notifyWaiters(session);
    pumpParts(session);
  }
  return written;
}

// Parallel mode: the main request downloads [hi, mainEnd) and each part writes its own later range
// straight into the ring. hi only moves over contiguous bytes, so readers never see a gap.
function mainRequestActive(session) {
  return Boolean(
    session.upstreamReq || session.upstreamRes || session.pendingChunk || session.retryTimer
  );
}

function closePart(part) {
  if (part.timer) clearTimeout(part.timer);
  part.timer = null;
  var req = part.req;
  part.req = null;
  if (!req) return;
  req.removeAllListeners("response");
  try {
    req.destroy();
  } catch (_) {}
}

function cancelParts(session) {
  var parts = session.parts;
  session.parts = [];
  parts.forEach(closePart);
}

// shortcut: a host that refuses extra connections gets one connection until the next video,
// step the count back up as Android does if hosts turn out to refuse only briefly.
function useSingleConnection(session) {
  session.connections = 1;
  cancelParts(session);
  if (!mainRequestActive(session)) openUpstreamRequest(session, session.hi, 0);
}

function advanceOverParts(session) {
  while (session.parts.length && session.parts[0].start <= session.hi) {
    var part = session.parts[0];
    session.hi = part.pos;
    if (part.pos < part.end) break;
    session.parts.shift();
  }
  if (session.hi >= session.totalBytes) finishComplete(session);
  else notifyWaiters(session);
}

function pumpParts(session) {
  if (session.connections <= 1 || !session.headersReady || session.eof) return;
  if (session.stopped || session.fallback || session.error) return;
  var room = roomForWrite(session);
  var limit = session.hi + room;
  var mainActive = mainRequestActive(session);
  // Short probes at startup and after a seek must not open connections that are dropped at once.
  if (
    mainActive &&
    session.hi - session.lo < Math.min(EARNED_PREFETCH_BYTES, session.partBytes / 2)
  ) {
    return;
  }
  var active = mainActive ? 1 : 0;
  session.parts.forEach(function (part) {
    if (part.pos < part.end) active += 1;
  });
  while (active < session.connections) {
    var last = session.parts[session.parts.length - 1];
    var start = last ? last.end : mainActive ? session.mainEnd : session.hi;
    var end = Math.min(start + session.partBytes, session.totalBytes);
    if (start >= end || end > limit) return;
    var part = { start: start, end: end, pos: start, req: null, timer: null, attempts: 0 };
    session.parts.push(part);
    active += 1;
    openPart(session, part);
  }
}

function openPart(session, part) {
  var offset = part.pos;
  var request = null;
  function current() {
    return request !== null && part.req === request && session.parts.indexOf(part) >= 0;
  }
  function armTimer() {
    if (part.timer) clearTimeout(part.timer);
    part.timer = setTimeout(function () {
      fail(0);
    }, UPSTREAM_STALL_MS);
  }
  function fail(status) {
    if (!current()) return;
    closePart(part);
    if (part.pos > offset) part.attempts = 0;
    // An HTTP refusal goes to the main request, which owns link refresh, backoff and fallback.
    if (status || part.attempts >= UPSTREAM_RETRY_DELAYS.length) {
      useSingleConnection(session);
      return;
    }
    part.timer = setTimeout(function () {
      part.timer = null;
      openPart(session, part);
    }, UPSTREAM_RETRY_DELAYS[part.attempts++]);
  }
  var parsed = parseHttpUrl(session.finalUrl, Boolean(session.allowLoopbackSource));
  if (!parsed) {
    useSingleConnection(session);
    return;
  }
  var range = "bytes=" + offset + "-" + (part.end - 1);
  try {
    request = (parsed.protocol === "https:" ? https : http).request(
      upstreamRequestOptions(session, parsed, range)
    );
  } catch (_) {
    useSingleConnection(session);
    return;
  }
  part.req = request;
  armTimer();
  request.on("error", function () {
    fail(0);
  });
  request.on("response", function (res) {
    if (!current()) return;
    var match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(res.headers["content-range"] || ""));
    if (
      Number(res.statusCode) !== 206 ||
      !match ||
      Number(match[1]) !== offset ||
      Number(match[2]) >= part.end ||
      (match[3] !== "*" && Number(match[3]) !== session.totalBytes)
    ) {
      fail(Number(res.statusCode) || 502);
      return;
    }
    res.on("data", function (chunk) {
      if (!current()) return;
      armTimer();
      counters.received += chunk.length;
      var size = Math.min(chunk.length, part.end - part.pos);
      copyToRing(session, part.pos, chunk, 0, size);
      part.pos += size;
      if (session.parts[0] === part && part.start <= session.hi) advanceOverParts(session);
    });
    res.on("end", function () {
      if (!current()) {
        // Its last bytes already joined the buffer: go on even if nobody is reading.
        if (part.req === request && part.pos >= part.end) pumpParts(session);
        return;
      }
      if (part.pos < part.end) {
        fail(0);
        return;
      }
      if (part.timer) clearTimeout(part.timer);
      part.timer = null;
      part.req = null;
      pumpParts(session);
    });
    res.on("error", function () {
      fail(0);
    });
    res.on("aborted", function () {
      fail(0);
    });
  });
  request.end();
}

function pauseUpstream(session) {
  if (!session || session.stopped || session.fallback || session.error) return;
  session.upstreamPaused = true;
  clearStallTimer(session);
  if (session.upstreamRes && typeof session.upstreamRes.pause === "function") {
    try {
      session.upstreamRes.pause();
    } catch (_) {}
  }
}

function pumpUpstream(session) {
  if (!session || session.stopped || session.fallback || session.error) return;
  pumpParts(session);
  while (session.pendingChunk) {
    var pendingRoom = roomForWrite(session);
    if (pendingRoom <= 0 || session.fallback || session.error) {
      pauseUpstream(session);
      return;
    }
    var pendingLength = session.pendingChunk.length - session.pendingOffset;
    var take = Math.min(pendingLength, pendingRoom);
    var written = writeUpstreamData(session, session.pendingChunk, session.pendingOffset, take);
    if (!written || session.fallback || session.error || session.stopped) return;
    session.pendingOffset += written;
    if (session.pendingOffset >= session.pendingChunk.length) {
      session.pendingChunk = null;
      session.pendingOffset = 0;
    } else {
      pauseUpstream(session);
      return;
    }
  }
  if (session.upstreamEnded) {
    handleEndedUpstream(session);
    return;
  }
  var res = session.upstreamRes;
  if (!res || !session.upstreamPaused) return;
  if (roomForWrite(session) <= 0) return;
  session.upstreamPaused = false;
  armStallTimer(session, session.upstreamToken);
  try {
    res.resume();
  } catch (_) {}
}

function handleEndedUpstream(session) {
  if (!session.upstreamEnded || session.pendingChunk || session.stopped || session.fallback) {
    return;
  }
  var endedOffset = Number(session.upstreamEndOffset || 0);
  session.upstreamEnded = false;
  if (!session.sniffDone) session.sniffDone = true;
  if (session.totalBytes > 0 && session.hi >= session.totalBytes) {
    session.eof = true;
    notifyWaiters(session);
    return;
  }
  if (session.hi <= endedOffset) {
    session.noProgressEnds = (session.noProgressEnds || 0) + 1;
    if (session.noProgressEnds >= 3) {
      onUpstreamFailure(
        session,
        session.upstreamToken,
        endedOffset,
        new Error("Upstream source ended before the media size"),
        0
      );
      return;
    }
  } else {
    session.noProgressEnds = 0;
  }
  session.retryAttempt = 0;
  if (session.connections > 1 && session.hi >= session.mainEnd) {
    advanceOverParts(session);
    pumpParts(session);
    return;
  }
  openUpstreamRequest(session, session.hi, 0);
}

function onUpstreamData(session, token, res, chunk) {
  if (token !== session.upstreamToken || session.stopped || session.fallback || session.error) {
    return;
  }
  if (!session.ring) return;
  armStallTimer(session, token);
  if (!chunk || !chunk.length) return;
  counters.received += chunk.length;
  if (session.pendingChunk) {
    session.pendingChunk = Buffer.concat([
      session.pendingChunk.slice(session.pendingOffset),
      chunk
    ]);
    session.pendingOffset = 0;
    pauseUpstream(session);
    return;
  }
  var room = roomForWrite(session);
  if (room <= 0) {
    session.pendingChunk = chunk;
    session.pendingOffset = 0;
    pauseUpstream(session);
    return;
  }
  var written = writeUpstreamData(session, chunk, 0, Math.min(chunk.length, room));
  if (!written || session.stopped || session.fallback || session.error) return;
  if (written < chunk.length) {
    session.pendingChunk = chunk;
    session.pendingOffset = written;
    pauseUpstream(session);
  }
}

function onUpstreamEnd(session, token, offset) {
  if (token !== session.upstreamToken || session.stopped || session.fallback || session.error) {
    return;
  }
  session.upstreamRes = null;
  session.upstreamReq = null;
  session.upstreamPaused = false;
  session.upstreamEnded = true;
  session.upstreamEndOffset = offset;
  clearStallTimer(session);
  if (!session.sniffDone) session.sniffDone = true;
  if (!session.pendingChunk) handleEndedUpstream(session);
}

function onUpstreamFailure(session, token, offset, error, status) {
  if (token !== session.upstreamToken || session.stopped || session.fallback) return;
  var res = session.upstreamRes;
  var req = session.upstreamReq;
  session.upstreamRes = null;
  session.upstreamReq = null;
  session.upstreamPaused = false;
  session.upstreamEnded = false;
  session.pendingChunk = null;
  session.pendingOffset = 0;
  clearStallTimer(session);
  if (res) {
    try {
      res.destroy();
    } catch (_) {}
  }
  if (req) {
    try {
      req.destroy();
    } catch (_) {}
  }
  if (
    [401, 403, 404, 410].indexOf(Number(status)) >= 0 &&
    session.finalUrl &&
    session.finalUrl !== session.url &&
    !session.finalRetryUsed
  ) {
    session.finalRetryUsed = true;
    session.finalUrl = "";
    session.retryAttempt = 0;
    openUpstreamRequest(session, session.hi, 0);
    return;
  }
  if (session.hi > offset) session.retryAttempt = 0;
  if (session.retryAttempt >= UPSTREAM_RETRY_DELAYS.length) {
    if (session.streams.size === 0) markFallback(session, "upstream-error");
    else markSessionError(session, error);
    return;
  }
  var delay = UPSTREAM_RETRY_DELAYS[session.retryAttempt++];
  clearRetryTimer(session);
  session.retryTimer = setTimeout(function () {
    session.retryTimer = null;
    if (session.stopped || session.fallback || session.error) return;
    openUpstreamRequest(session, session.hi, 0);
  }, delay);
}

function upstreamRequestOptions(session, parsed, range) {
  var headers = Object.assign({}, session.headers);
  headers.Range = range;
  headers["Accept-Encoding"] = "identity";
  if (!hasHeader(headers, "user-agent")) {
    headers["User-Agent"] = session.userAgent || "NuvioTV/1.0";
  }
  var options = {
    protocol: parsed.protocol,
    hostname: String(parsed.hostname || "").replace(/^\[|\]$/g, ""),
    port: parsed.port || undefined,
    path: (parsed.pathname || "/") + (parsed.search || ""),
    method: "GET",
    headers: headers,
    agent: parsed.protocol === "https:" ? session.httpsAgent : session.httpAgent
  };
  if (parsed.auth) options.auth = parsed.auth;
  return options;
}

function openUpstreamRequest(session, offset, redirectCount, targetUrl) {
  if (session.stopped || session.fallback || session.error) return;
  clearRetryTimer(session);
  clearStallTimer(session);
  var token = (session.upstreamToken = (session.upstreamToken || 0) + 1);
  var requestUrl = targetUrl || session.finalUrl || session.url;
  var parsed = parseHttpUrl(requestUrl, Boolean(session.allowLoopbackSource));
  if (!parsed) {
    if (!session.delivered) markFallback(session, "invalid-url");
    else markSessionError(session, new Error("Invalid upstream URL"));
    return;
  }
  var range = "bytes=" + offset + "-";
  if (session.connections > 1) {
    session.mainEnd = session.parts.length ? session.parts[0].start : offset + session.partBytes;
    range += session.mainEnd - 1;
  }
  var options = upstreamRequestOptions(session, parsed, range);
  var transport = parsed.protocol === "https:" ? https : http;
  var req;
  try {
    req = transport.request(options, function (res) {
      onUpstreamResponse(session, token, offset, redirectCount, requestUrl, res);
    });
  } catch (error) {
    onUpstreamFailure(session, token, offset, error, 0);
    return;
  }
  session.upstreamReq = req;
  session.upstreamRes = null;
  session.upstreamPaused = false;
  session.upstreamEnded = false;
  session.currentRequestUrl = requestUrl;
  armStallTimer(session, token);
  req.on("error", function (error) {
    onUpstreamFailure(session, token, offset, error, 0);
  });
  req.end();
}

function onUpstreamResponse(session, token, offset, redirectCount, requestUrl, res) {
  if (token !== session.upstreamToken || session.stopped || session.fallback || session.error) {
    try {
      res.destroy();
    } catch (_) {}
    return;
  }
  session.upstreamRes = res;
  clearStallTimer(session);
  var status = Number(res.statusCode || 0);
  if (status >= 300 && status < 400 && res.headers && res.headers.location) {
    var location = String(res.headers.location || "");
    try {
      res.destroy();
    } catch (_) {}
    if (redirectCount >= MAX_REDIRECTS) {
      onUpstreamFailure(session, token, offset, new Error("Too many redirects"), status);
      return;
    }
    var nextUrl = resolveUrl(requestUrl, location);
    var parsedNext = parseHttpUrl(nextUrl, Boolean(session.allowLoopbackSource));
    if (!parsedNext) {
      onUpstreamFailure(session, token, offset, new Error("Invalid redirect URL"), status);
      return;
    }
    openUpstreamRequest(session, offset, redirectCount + 1, nextUrl);
    return;
  }
  if (status === 416) {
    var rangeStar = /bytes\s+\*\/(\d+)/i.exec(String(res.headers["content-range"] || ""));
    if (rangeStar) {
      var rangeTotal = Number(rangeStar[1]);
      if (Number.isFinite(rangeTotal) && rangeTotal > 0) session.totalBytes = rangeTotal;
    }
    try {
      res.destroy();
    } catch (_) {}
    if (session.totalBytes > 0 && offset >= session.totalBytes) {
      session.eof = true;
      notifyWaiters(session);
      return;
    }
    onUpstreamFailure(session, token, offset, new Error("Range not satisfiable"), status);
    return;
  }
  if (status !== 206 && status !== 200) {
    try {
      res.destroy();
    } catch (_) {}
    onUpstreamFailure(session, token, offset, new Error("Upstream HTTP " + status), status);
    return;
  }
  if (status === 200 && offset !== 0) {
    try {
      res.destroy();
    } catch (_) {}
    onUpstreamFailure(session, token, offset, new Error("Upstream range unsupported"), status);
    return;
  }
  var totalBytes = session.totalBytes;
  if (status === 206) {
    var rangeMatch = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(
      String(res.headers["content-range"] || "")
    );
    if (!rangeMatch || Number(rangeMatch[1]) !== offset) {
      try {
        res.destroy();
      } catch (_) {}
      onUpstreamFailure(session, token, offset, new Error("Invalid content range"), status);
      return;
    }
    if (rangeMatch[3] !== "*") {
      totalBytes = Number(rangeMatch[3]);
    }
    // A host that ignores the end of the range would run into the parts.
    if (session.connections > 1 && Number(rangeMatch[2]) >= session.mainEnd) {
      session.connections = 1;
      cancelParts(session);
    }
  } else {
    session.connections = 1;
    var contentLength = Number(res.headers["content-length"]);
    if (Number.isFinite(contentLength) && contentLength > 0) totalBytes = contentLength;
  }
  if (!(totalBytes > 0)) {
    try {
      res.destroy();
    } catch (_) {}
    onUpstreamFailure(session, token, offset, new Error("Upstream size unavailable"), status);
    return;
  }
  if (session.totalBytes > 0 && totalBytes !== session.totalBytes) {
    try {
      res.destroy();
    } catch (_) {}
    onUpstreamFailure(session, token, offset, new Error("Upstream size changed"), status);
    return;
  }
  session.totalBytes = totalBytes;
  var upstreamType = String(res.headers["content-type"] || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (
    upstreamType === "application/vnd.apple.mpegurl" ||
    upstreamType === "application/x-mpegurl" ||
    upstreamType === "application/dash+xml" ||
    upstreamType === "text/html"
  ) {
    try {
      res.destroy();
    } catch (_) {}
    markFallback(session, "unsupported-content-type");
    return;
  }
  if (upstreamType) session.upstreamContentType = upstreamType;
  session.finalUrl = requestUrl;
  session.upstreamPaused = false;
  session.upstreamEnded = false;
  session.requestStart = offset;
  session.noProgressEnds = 0;
  if (!session.headersReady) session.answeredMs = Date.now() - session.createdAt;
  session.headersReady = true;
  notifyWaiters(session);
  armStallTimer(session, token);
  res.on("data", function (chunk) {
    onUpstreamData(session, token, res, chunk);
  });
  res.on("end", function () {
    onUpstreamEnd(session, token, offset);
  });
  res.on("error", function (error) {
    onUpstreamFailure(session, token, offset, error, 0);
  });
  res.on("aborted", function () {
    onUpstreamFailure(session, token, offset, new Error("Upstream aborted"), 0);
  });
  pumpUpstream(session);
}

function startUpstream(session, offset) {
  if (session.stopped || session.fallback) return;
  cancelUpstream(session);
  session.retryAttempt = 0;
  session.noProgressEnds = 0;
  session.upstreamEnded = false;
  session.upstreamPaused = false;
  session.pendingChunk = null;
  session.pendingOffset = 0;
  openUpstreamRequest(session, offset, 0);
}

function restartUpstream(session, offset) {
  cancelUpstream(session);
  session.lo = offset;
  session.hi = offset;
  session.eof = false;
  session.error = null;
  session.primaryCursor = offset;
  session.upstreamEnded = false;
  session.upstreamPaused = false;
  session.pendingChunk = null;
  session.pendingOffset = 0;
  session.retryAttempt = 0;
  session.noProgressEnds = 0;
  startUpstream(session, offset);
}

function stopSession(session) {
  if (!session || session.stopped) return;
  session.stopped = true;
  cancelUpstream(session);
  closeAllStreams(session);
  releaseRing(session);
  session.lo = 0;
  session.hi = 0;
  session.waiters.clear();
  [session.httpAgent, session.httpsAgent].forEach(function (agent) {
    if (agent && typeof agent.destroy === "function") {
      try {
        agent.destroy();
      } catch (_) {}
    }
  });
  sessions.delete(session.id);
}

function stopAllSessions() {
  Array.from(sessions.values()).forEach(stopSession);
}

function createSessionWithConfig(config) {
  stopAllSessions();
  var id = crypto.randomBytes(16).toString("hex");
  var extension = getMediaExtension(config.url, config.sourceType);
  var path = "/playback-buffer/" + id + "/media" + (extension ? "." + extension : "");
  var ring;
  try {
    ring = Buffer.allocUnsafe(config.capacityBytes);
  } catch (error) {
    return { disabled: true, reason: "memory", requestedMb: config.requestedMb || 0, bufferMb: 0 };
  }
  var connections = normalizeConnections(config.connections);
  var session = {
    id: id,
    requestId: config.requestId || "",
    connections: connections,
    partBytes: Math.min(MAX_PART_BYTES, Math.floor(config.capacityBytes / (connections * 2))),
    mainEnd: 0,
    parts: [],
    url: config.url,
    fallbackUrl: config.fallbackUrl || config.url,
    allowLoopbackSource: config.allowLoopbackSource === true,
    metaWaitMs: Number(config.metaWaitMs) > 0 ? Number(config.metaWaitMs) : META_WAIT_MS,
    headers: config.headers || {},
    userAgent: config.userAgent || "",
    sourceType: config.sourceType || "",
    extension: extension,
    path: path,
    requestedMb: config.requestedMb || config.mib,
    bufferMb: config.mib,
    capBytes: config.capacityBytes,
    ring: ring,
    lo: 0,
    hi: 0,
    totalBytes: -1,
    upstreamContentType: "",
    sniffedType: "",
    headersReady: false,
    sniffDone: false,
    headBytes: Buffer.alloc(0),
    eof: false,
    conversion: false,
    error: null,
    fallback: false,
    fallbackReason: "",
    stopped: false,
    delivered: false,
    primaryCursor: 0,
    primaryStream: null,
    streams: new Set(),
    waiters: new Set(),
    upstreamToken: 0,
    upstreamReq: null,
    upstreamRes: null,
    upstreamPaused: false,
    upstreamEnded: false,
    upstreamEndOffset: 0,
    pendingChunk: null,
    pendingOffset: 0,
    requestStart: 0,
    retryAttempt: 0,
    noProgressEnds: 0,
    retryTimer: null,
    stallTimer: null,
    finalUrl: "",
    finalRetryUsed: false,
    httpAgent: new http.Agent({
      keepAlive: true,
      maxSockets: connections + 3,
      maxFreeSockets: connections + 1,
      keepAliveMsecs: 1000
    }),
    httpsAgent: new https.Agent({
      keepAlive: true,
      maxSockets: connections + 3,
      maxFreeSockets: connections + 1,
      keepAliveMsecs: 1000
    })
  };
  sessions.set(id, session);
  lastSession = session;
  session.createdAt = Date.now();
  startUpstream(session, 0);
  return {
    id: id,
    path: path,
    bufferMb: session.bufferMb,
    requestedMb: session.requestedMb
  };
}

function createSession(options) {
  options = options || {};
  lastSession = null;
  lastDisabled = "";
  var parsed = parseHttpUrl(options.url, false);
  if (!parsed) throw new Error("Unsupported playback buffer source URL");
  if (isPlaylistUrl(options.url)) {
    return {
      disabled: true,
      reason: "playlist",
      requestedMb: normalizeBufferMb(options.bufferMb),
      bufferMb: 0
    };
  }
  var requestedMb = normalizeBufferMb(options.bufferMb);
  if (!requestedMb) {
    return { disabled: true, reason: "off", requestedMb: 0, bufferMb: 0 };
  }
  var requestId = String(options.requestId || "");
  if (requestId && requestId === abandonedRequestId) {
    return { disabled: true, reason: "abandoned", requestedMb: requestedMb, bufferMb: 0 };
  }
  stopAllSessions();
  reclaimReleasedRing();
  lastFreeMb = readAvailableRamMb();
  var effectiveMb = resolveBufferMb(requestedMb, lastFreeMb, options.auto === true);
  if (!effectiveMb) {
    lastDisabled = "memory";
    return { disabled: true, reason: "memory", requestedMb: requestedMb, bufferMb: 0 };
  }
  var fallbackParsed = parseHttpUrl(options.fallbackUrl, true);
  var fallbackUrl = fallbackParsed
    ? String(options.fallbackUrl).trim()
    : String(options.url).trim();
  return createSessionWithConfig({
    requestId: requestId,
    url: String(options.url).trim(),
    fallbackUrl: fallbackUrl,
    headers: normalizeHeaders(options.headers),
    sourceType: options.sourceType || "",
    userAgent: String(options.userAgent || "").slice(0, 512),
    connections: options.connections,
    requestedMb: requestedMb,
    mib: effectiveMb,
    capacityBytes: effectiveMb * 1024 * 1024
  });
}

function stop(id, requestId) {
  var key = String(id || "").trim();
  var session = sessions.get(key);
  if (!key && requestId) {
    // The page gave up on this request, which may still be waiting to run.
    abandonedRequestId = String(requestId);
    session = Array.from(sessions.values()).find(function (item) {
      return item.requestId === abandonedRequestId;
    });
  }
  if (!session) return false;
  stopSession(session);
  return true;
}

// Buffered bytes for the stats HUD; null once the session fell back to the TV's own buffer.
function status(id) {
  var session = sessions.get(String(id || "").trim());
  if (!session || session.fallback || session.error) return null;
  return {
    bufferedBytes: session.hi - session.lo,
    capacityBytes: session.capBytes,
    // What the player has not read yet: the rest of bufferedBytes is behind it.
    aheadBytes: Math.max(0, session.hi - session.primaryCursor),
    totalBytes: session.totalBytes,
    complete: session.totalBytes > 0 && session.hi >= session.totalBytes
  };
}

function sendSimple(res, statusCode, message) {
  try {
    var body = String(message || "");
    res.writeHead(statusCode, {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Length": String(Buffer.byteLength(body)),
      "Cache-Control": "no-store"
    });
    res.end(body);
  } catch (_) {
    try {
      res.destroy();
    } catch (_) {}
  }
}

function sendFallback(res, session) {
  try {
    res.writeHead(302, {
      Location: session.fallbackUrl || session.url,
      "Content-Length": "0",
      "Cache-Control": "no-store"
    });
    res.end();
  } catch (_) {
    try {
      res.destroy();
    } catch (_) {}
  }
}

function delay(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

function waitDrain(res) {
  return new Promise(function (resolve) {
    var settled = false;
    function finish() {
      if (settled) return;
      settled = true;
      res.removeListener("drain", finish);
      res.removeListener("close", finish);
      res.removeListener("error", finish);
      resolve();
    }
    res.once("drain", finish);
    res.once("close", finish);
    res.once("error", finish);
  });
}

function waitForMeta(session) {
  if (sessionMetaReady(session) || session.fallback || session.stopped || session.error) {
    return Promise.resolve();
  }
  var timeoutMs = Number(session.metaWaitMs) > 0 ? Number(session.metaWaitMs) : META_WAIT_MS;
  return new Promise(function (resolve) {
    var settled = false;
    var timer = null;
    function check() {
      if (settled) return;
      if (sessionMetaReady(session) || session.fallback || session.stopped || session.error) {
        finish();
      }
    }
    function finish() {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      session.waiters.delete(check);
      resolve();
    }
    session.waiters.add(check);
    // The timer itself ends the wait: it can fire a millisecond before Date.now() reaches the limit.
    timer = setTimeout(finish, timeoutMs);
    check();
  });
}

function serveAuxiliaryRange(session, res, start, end, total) {
  return new Promise(function (resolve) {
    var settled = false;
    var activeReq = null;
    var activeRes = null;
    function finish() {
      if (settled) return;
      settled = true;
      resolve();
    }
    function fail() {
      if (!settled && !res.headersSent) sendFallback(res, session);
      else if (!settled) {
        try {
          if (typeof res.destroy === "function") res.destroy();
          else res.end();
        } catch (_) {}
      }
      finish();
    }
    function open(targetUrl, redirectCount) {
      if (session.stopped) return fail();
      var parsed = parseHttpUrl(targetUrl, Boolean(session.allowLoopbackSource));
      if (!parsed) return fail();
      var options = upstreamRequestOptions(session, parsed, "bytes=" + start + "-" + end);
      var transport = parsed.protocol === "https:" ? https : http;
      var request;
      try {
        request = transport.request(options, function (response) {
          if (settled) {
            try {
              response.destroy();
            } catch (_) {}
            return;
          }
          activeRes = response;
          var status = Number(response.statusCode || 0);
          if (status >= 300 && status < 400 && response.headers && response.headers.location) {
            var nextUrl = resolveUrl(targetUrl, String(response.headers.location || ""));
            try {
              response.destroy();
            } catch (_) {}
            if (redirectCount >= MAX_REDIRECTS) return fail();
            open(nextUrl, redirectCount + 1);
            return;
          }
          if (status !== 206 && status !== 200) {
            try {
              response.destroy();
            } catch (_) {}
            return fail();
          }
          if (status === 206) {
            var match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(
              String(response.headers["content-range"] || "")
            );
            if (!match || Number(match[1]) !== start) {
              try {
                response.destroy();
              } catch (_) {}
              return fail();
            }
          } else if (start !== 0) {
            try {
              response.destroy();
            } catch (_) {}
            return fail();
          }
          try {
            res.writeHead(206, {
              "Content-Type": resolveContentType(session),
              "Accept-Ranges": "bytes",
              "Content-Length": String(end - start + 1),
              "Content-Range": "bytes " + start + "-" + end + "/" + total,
              "Cache-Control": "no-store"
            });
          } catch (_) {
            try {
              response.destroy();
            } catch (_) {}
            return fail();
          }
          response.on("error", fail);
          response.on("aborted", fail);
          response.on("end", function () {
            if (!res.writableEnded) res.end();
            finish();
          });
          res.once("close", function () {
            if (activeReq) {
              try {
                activeReq.destroy();
              } catch (_) {}
            }
            if (activeRes) {
              try {
                activeRes.destroy();
              } catch (_) {}
            }
            finish();
          });
          response.pipe(res);
        });
      } catch (_) {
        fail();
        return;
      }
      activeReq = request;
      request.on("error", fail);
      request.end();
    }
    open(session.finalUrl || session.url, 0);
  });
}

function serveLocal(session, req, res) {
  return (async function () {
    var method = String(req.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      sendSimple(res, 405, "Method not allowed");
      return;
    }
    await waitForMeta(session);
    if (session.stopped) {
      sendSimple(res, 404, "Playback buffer stopped");
      return;
    }
    if (session.fallback) {
      sendFallback(res, session);
      return;
    }
    if (session.error) {
      sendFallback(res, session);
      return;
    }
    if (!sessionMetaReady(session)) {
      markFallback(session, "startup-timeout");
      sendFallback(res, session);
      return;
    }
    var total = session.totalBytes;
    var range = parseRangeHeader(req.headers && req.headers.range, total);
    if (!range) {
      try {
        res.writeHead(416, {
          "Content-Range": "bytes */" + total,
          "Content-Length": "0",
          "Cache-Control": "no-store"
        });
        res.end();
      } catch (_) {}
      return;
    }
    var start = range.start;
    var end = range.end;
    var rangeLength = end - start + 1;
    if (method === "HEAD") {
      var headHeaders = {
        "Content-Type": resolveContentType(session),
        "Accept-Ranges": "bytes",
        "Content-Length": String(rangeLength),
        "Cache-Control": "no-store"
      };
      if (range.requested) {
        headHeaders["Content-Range"] = "bytes " + start + "-" + end + "/" + total;
      }
      res.writeHead(range.requested ? 206 : 200, headHeaders);
      res.end();
      return;
    }
    var existingPrimary = session.primaryStream;
    var promotePrimary = !existingPrimary || existingPrimary.closed;
    if (!promotePrimary && rangeLength > SMALL_REQUEST_BYTES) {
      closeLocalStream(existingPrimary);
      promotePrimary = true;
    }
    var needsRestart = start < session.lo || start > session.hi + SKIP_BYTES;
    // Bytes that do not fit yet arrive only when the player reads the main stream,
    // and it may be waiting for this probe first.
    // The seek index sits at the end of the file: moving the buffer there and back
    // would throw away the start of the video. So would the headers a conversion looks
    // up, as it moves the buffer with readRange.
    var readsApart =
      needsRestart &&
      (session.conversion || (session.delivered && total - start <= SMALL_REQUEST_BYTES));
    if (
      (needsRestart || end >= session.hi + roomForWrite(session)) &&
      rangeLength <= SMALL_REQUEST_BYTES &&
      ((existingPrimary && !existingPrimary.closed) || readsApart)
    ) {
      await serveAuxiliaryRange(session, res, start, end, total);
      return;
    }
    if (needsRestart) {
      var sameAsWindowStart = start === session.lo && session.hi >= start;
      if (!sameAsWindowStart) {
        closeAllStreams(session);
        session.primaryStream = null;
        restartUpstream(session, start);
        promotePrimary = true;
      }
    }
    if (promotePrimary) {
      session.primaryCursor = start;
      pumpUpstream(session);
    }
    var statusCode = range.requested ? 206 : 200;
    var responseHeaders = {
      "Content-Type": resolveContentType(session),
      "Accept-Ranges": "bytes",
      "Content-Length": String(rangeLength),
      "Cache-Control": "no-store"
    };
    if (range.requested) {
      responseHeaders["Content-Range"] = "bytes " + start + "-" + end + "/" + total;
    }
    res.writeHead(statusCode, responseHeaders);
    session.delivered = true;
    var stream = {
      cursor: start,
      end: end,
      primary: promotePrimary,
      closed: false,
      res: res,
      cleanup: null
    };
    stream.cleanup = function () {
      if (stream.closed) return;
      stream.closed = true;
      session.streams.delete(stream);
      if (session.primaryStream === stream) {
        session.primaryStream = null;
        if (stream.primary) session.primaryCursor = stream.cursor;
      }
      notifyWaiters(session);
    };
    session.streams.add(stream);
    if (promotePrimary) session.primaryStream = stream;
    res.once("close", stream.cleanup);
    res.once("error", stream.cleanup);
    try {
      var position = start;
      while (position <= end && !stream.closed && !session.stopped) {
        if (session.fallback) throw new Error("Playback buffer fallback");
        if (session.error) throw session.error;
        if (position < session.lo) throw new Error("Playback buffer range evicted");
        if (position >= session.hi) {
          if (session.eof) break;
          await waitForChange(session, 1000);
          // A source slower than the video delivers a few KB at a time, and forwarding each
          // piece on its own costs about twice the CPU.
          if (end - position >= READ_CHUNK_BYTES) await delay(GATHER_MS);
          continue;
        }
        var available = Math.min(session.hi, end + 1) - position;
        var length = Math.min(available, READ_CHUNK_BYTES);
        var chunk = readRingBytes(session, position, length);
        position += length;
        stream.cursor = position;
        if (stream.primary) {
          session.primaryCursor = position;
          pumpUpstream(session);
        }
        counters.served += length;
        if (!res.write(chunk)) await waitDrain(res);
      }
      if (!stream.closed && !res.writableEnded) res.end();
    } catch (error) {
      if (!res.headersSent) sendFallback(res, session);
      else {
        try {
          if (typeof res.destroy === "function") res.destroy(error);
          else res.end();
        } catch (_) {}
      }
    } finally {
      stream.cleanup();
    }
  })();
}

function rangeError(code) {
  return Object.assign(new Error("Playback buffer range unavailable"), { code: code });
}

// Without the buffer a conversion reads through four connections: keep them, as one
// alone can be slower than the video. A host that refused them is not asked again.
function useConversionConnections(session) {
  if (session.conversion) return;
  session.conversion = true;
  if (session.connections >= MAX_CONNECTIONS || session.eof) return;
  session.connections = MAX_CONNECTIONS;
  session.partBytes = Math.min(
    MAX_PART_BYTES,
    Math.floor(session.capBytes / (MAX_CONNECTIONS * 2))
  );
  [session.httpAgent, session.httpsAgent].forEach(function (agent) {
    agent.maxSockets = MAX_CONNECTIONS + 3;
    agent.maxFreeSockets = MAX_CONNECTIONS + 1;
  });
  // The open request has no end: replace it with the first bounded part.
  startUpstream(session, session.hi);
}

// The audio conversion runs in this same service: hand it the buffered bytes directly.
// Over HTTP every byte crossed the service twice more, and its parallel blocks looked
// like seeks. Null when the range has to be requested as usual. `sequential` reads
// follow the video, so they may move the buffer.
function readRange(url, start, end, context, sequential) {
  var match = /\/playback-buffer\/([0-9a-f]{32})\/media/i.exec(String(url || ""));
  var session = match && sessions.get(match[1]);
  if (!session || session.stopped || session.fallback || session.error) return null;
  if (!sessionMetaReady(session) || !(end < session.totalBytes)) return null;
  var contiguous = Array.from(session.streams).some(function (stream) {
    return !stream.closed && !stream.res && stream.end + 1 === start;
  });
  var inWindow =
    start >= session.lo &&
    (contiguous || start <= session.hi + SKIP_BYTES) &&
    end < activeMinCursor(session) + session.capBytes - HISTORY_BYTES;
  if (!inWindow) {
    var player = session.primaryStream && !session.primaryStream.closed;
    if (!sequential || contiguous || player) return null;
    closeAllStreams(session);
    restartUpstream(session, start);
  }
  if (sequential) useConversionConnections(session);
  var stream = { cursor: start, end: end, primary: false, closed: false, res: null };
  stream.cleanup = function () {
    stream.closed = true;
    session.streams.delete(stream);
    notifyWaiters(session);
  };
  session.streams.add(stream);
  return (async function () {
    try {
      while (session.hi <= end) {
        if (context && context.cancelled) throw rangeError("REQUEST_SUPERSEDED");
        if (stream.closed || session.stopped || session.fallback || session.error)
          throw rangeError("RANGE_ABORTED");
        await waitForChange(session, 1000);
      }
      if (stream.closed || session.stopped || start < session.lo) throw rangeError("RANGE_ABORTED");
      var buffer = readRingBytes(session, start, end - start + 1);
      counters.served += buffer.length;
      if (sequential) session.primaryCursor = end + 1;
      return { buffer: buffer, totalSize: session.totalBytes };
    } finally {
      stream.cleanup();
      pumpUpstream(session);
    }
  })();
}

function handle(req, res) {
  var pathname = String((req && req.url) || "").split("?")[0];
  var match = /^\/playback-buffer\/([0-9a-f]{32})\/media(?:\.[a-z0-9]{1,5})?$/i.exec(pathname);
  if (!match) return false;
  var session = sessions.get(match[1]);
  if (!session) {
    sendSimple(res, 404, "Playback buffer not found");
    return true;
  }
  serveLocal(session, req, res).catch(function (error) {
    if (!res.headersSent) {
      if (!session.delivered) sendFallback(res, session);
      else sendSimple(res, 502, "Playback buffer failed");
    } else {
      try {
        if (typeof res.destroy === "function") res.destroy(error);
        else res.end();
      } catch (_) {}
    }
  });
  return true;
}

module.exports = {
  createSession: createSession,
  stop: stop,
  status: status,
  diagnostics: diagnostics,
  handle: handle,
  readRange: readRange,
  _test: {
    normalizeBufferMb: normalizeBufferMb,
    parseMeminfoMb: parseMeminfoMb,
    resolveBufferMb: resolveBufferMb,
    parseRangeHeader: parseRangeHeader,
    inspectHead: inspectHead,
    createSessionForTest: function (options) {
      options = options || {};
      var allowLoopback = options.allowLoopback === true;
      var parsed = parseHttpUrl(options.url, allowLoopback);
      if (!parsed) throw new Error("Unsupported playback buffer source URL");
      var capacityBytes = Math.max(
        64 * 1024,
        Math.trunc(Number(options.capacityBytes) || 4 * 1024 * 1024)
      );
      var fallbackParsed = parseHttpUrl(options.fallbackUrl, true);
      return createSessionWithConfig({
        url: String(options.url).trim(),
        fallbackUrl: fallbackParsed
          ? String(options.fallbackUrl).trim()
          : String(options.url).trim(),
        allowLoopbackSource: allowLoopback,
        metaWaitMs: Number(options.metaWaitMs) || 0,
        headers: normalizeHeaders(options.headers),
        sourceType: options.sourceType || "",
        userAgent: String(options.userAgent || "").slice(0, 512),
        connections: options.connections,
        requestedMb: normalizeBufferMb(options.bufferMb) || 64,
        mib: normalizeBufferMb(options.bufferMb) || 64,
        capacityBytes: capacityBytes
      });
    },
    getSession: function (id) {
      return sessions.get(String(id || "")) || null;
    },
    stopAll: stopAllSessions
  }
};
