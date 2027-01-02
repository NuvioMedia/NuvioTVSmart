"use strict";
const http = require("node:http");
const https = require("node:https");
const zlib = require("node:zlib");
const dns = require("node:dns/promises");
const ipaddr = require("ipaddr.js");
const { randomUUID } = require("node:crypto");
const { pipeline } = require("node:stream/promises");

// Reuse TLS/TCP connections across range reads: subtitle extraction issues
// several range requests per window, and a handshake per read timed out on TV.
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 16, maxFreeSockets: 8 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 16, maxFreeSockets: 8 });
const ADDRESS_TTL_MS = 30000;
const NETWORK_IDLE_TIMEOUT_MS = 30000;
const HLS_HEADER_TIMEOUT_MS = 6000;
const HLS_RETRY_HEADER_TIMEOUT_MS = 4000;
const HLS_IDLE_TIMEOUT_MS = 6000;
const HLS_RETRY_WINDOW_MS = 10000;
const addressCache = new Map();
const pendingLookups = new Map();

function publicUrl(input) {
  const url = new URL(input);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.length > 16384 ||
    !url.hostname.includes(".") ||
    /\.(localhost|local|internal)\.?$/i.test(url.hostname)
  ) {
    throw Error("Blocked destination");
  }
  return url;
}

// Loopback stays closed to every caller: the TV runs its own services there.
// Media may also come from a server on the home network.
function allowedAddress(address, lan = false) {
  const parsed = ipaddr.process(address);
  if (lan && ["private", "uniqueLocal"].includes(parsed.range())) return true;
  return (
    parsed.range() === "unicast" &&
    (parsed.kind() === "ipv4" || parsed.match(ipaddr.parse("2000::"), 3))
  );
}

async function resolveAddress(url, lan) {
  const key = (lan ? "lan|" : "public|") + url.hostname;
  const cached = addressCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.address;
  const pending = pendingLookups.get(key);
  if (pending) return pending;
  const lookup = (async () => {
    const addresses = await dns.lookup(url.hostname, { all: true });
    if (!addresses.length || !addresses.every((a) => allowedAddress(a.address, lan)))
      throw Error("Non-public address");
    const address = addresses.find((a) => a.family === 4) || addresses[0];
    if (addressCache.size >= 128) addressCache.delete(addressCache.keys().next().value);
    addressCache.set(key, { address, expiresAt: Date.now() + ADDRESS_TTL_MS });
    return address;
  })();
  pendingLookups.set(key, lookup);
  try {
    return await lookup;
  } finally {
    pendingLookups.delete(key);
  }
}

function headersFor(input) {
  const headers = { "accept-encoding": "identity" };
  for (const [name, value] of Object.entries(input || {})) {
    const key = name.toLowerCase();
    if (
      !/^[a-z0-9-]+$/.test(key) ||
      /^(host|content-length|connection|transfer-encoding|upgrade|expect|keep-alive|te|trailer|proxy-.*|sec-.*|x-nuvio-.*|accept-encoding)$/.test(
        key
      )
    )
      continue;
    http.validateHeaderValue(key, value);
    headers[key] = String(value);
  }
  return headers;
}

function forwarded(headers, before, after) {
  if (before.origin === after.origin) return headers;
  // Like OkHttp on Android: CDNs check Referer and Cookie on the final host too.
  return Object.fromEntries(Object.entries(headers).filter(([k]) => k !== "authorization"));
}

async function request(
  url,
  { method = "GET", headers = {}, body, signal, lan, idleMs = NETWORK_IDLE_TIMEOUT_MS },
  hops = 0
) {
  url = publicUrl(url);
  const address = await resolveAddress(url, lan);
  signal?.throwIfAborted();
  const response = await new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const outgoing = client.request(
      url,
      {
        method,
        headers,
        signal,
        agent: url.protocol === "https:" ? httpsAgent : httpAgent,
        autoSelectFamily: false,
        lookup(_host, _options, done) {
          done(null, address.address, address.family);
        }
      },
      resolve
    );
    outgoing.setTimeout(idleMs, () => {
      const error = Error("Network timeout");
      error.code = "ETIMEDOUT";
      outgoing.destroy(error);
    });
    outgoing.on("error", reject);
    outgoing.end(body);
  });
  const status = response.statusCode;
  if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
    response.destroy();
    if (hops >= 5) throw Error("Redirect limit");
    const next = publicUrl(new URL(response.headers.location, url));
    const change = status <= 303 && !["GET", "HEAD"].includes(method);
    const nextHeaders = { ...forwarded(headers, url, next) };
    if (change) delete nextHeaders["content-type"];
    return request(
      next,
      {
        method: change ? "GET" : method,
        body: change ? undefined : body,
        headers: nextHeaders,
        signal,
        lan,
        idleMs
      },
      hops + 1
    );
  }
  return { response, url, headers };
}

// Some servers compress even when the request asks for identity.
function decoded(response) {
  const encoding = String(response.headers["content-encoding"] || "").toLowerCase();
  const decoder = {
    gzip: zlib.createGunzip,
    "x-gzip": zlib.createGunzip,
    deflate: zlib.createInflate,
    br: zlib.createBrotliDecompress
  }[encoding];
  if (!decoder) return response;
  const output = decoder();
  pipeline(response, output).catch(() => {});
  return output;
}

async function readLimited(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw Error("Body exceeds limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function decodeText(data, type) {
  const charset = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(type || "")?.[1];
  try {
    return new TextDecoder(charset || "utf-8").decode(data);
  } catch {
    return data.toString("utf8");
  }
}

// Plugins get the first part of a larger answer, as on the other TVs.
async function readUpTo(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    chunks.push(chunk.subarray(0, limit - size));
    size += chunk.length;
    if (size > limit) return { data: Buffer.concat(chunks), truncated: true };
  }
  return { data: Buffer.concat(chunks), truncated: false };
}

function createTransport(open = request) {
  const targets = new Map();
  const ids = new Map();
  const pending = new Map();
  let retriesInFlight = 0;
  const recentRetries = [];
  async function openMedia(src, options, item, res) {
    const hls = item.playlist || item.hlsChild || /\.m3u8$/i.test(src.pathname);
    if (
      options.method !== "GET" ||
      !hls ||
      src.searchParams.has("_HLS_msn") ||
      src.searchParams.has("_HLS_part")
    ) {
      return open(src, options);
    }

    // Bound time to headers even during redirects or a saturated socket pool.
    // Once data starts flowing, only socket inactivity matters.
    async function attempt(timeoutMs) {
      const deadline = new AbortController();
      const timer = setTimeout(() => deadline.abort(), timeoutMs);
      try {
        return await open(src, {
          ...options,
          signal: AbortSignal.any([options.signal, deadline.signal]),
          idleMs: HLS_IDLE_TIMEOUT_MS
        });
      } catch (error) {
        if (deadline.signal.aborted) {
          const timeout = Error("HLS header timeout");
          timeout.code = "ETIMEDOUT";
          throw timeout;
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }

    const started = Date.now();
    try {
      return await attempt(HLS_HEADER_TIMEOUT_MS);
    } catch (error) {
      const now = Date.now();
      if (
        !["ECONNRESET", "ETIMEDOUT"].includes(error.code) ||
        now - started > HLS_HEADER_TIMEOUT_MS + 500 ||
        options.signal.aborted ||
        res.headersSent ||
        res.destroyed
      ) {
        throw error;
      }
      // Limit additional traffic across all playlists and segments in this transport.
      while (recentRetries.length && now - recentRetries[0] >= HLS_RETRY_WINDOW_MS)
        recentRetries.shift();
      if (retriesInFlight >= 2 || recentRetries.length >= 4) throw error;
      recentRetries.push(now);
      retriesInFlight++;
      try {
        await new Promise((resolve) => setTimeout(resolve, 180 + Math.floor(Math.random() * 120)));
        options.signal.throwIfAborted();
        if (res.destroyed || res.headersSent) throw error;
        return await attempt(HLS_RETRY_HEADER_TIMEOUT_MS);
      } finally {
        retriesInFlight--;
      }
    }
  }
  function media(input, headers, hlsChild = false) {
    const url = publicUrl(input);
    const item = { url, headers: headersFor(headers) };
    // A live playlist repeats its segments: players expect the same address each time.
    item.key = JSON.stringify([url.href, item.headers]);
    let id = ids.get(item.key);
    if (!id) {
      id = randomUUID();
      if (targets.size >= 8192) {
        const [oldest, { key }] = targets.entries().next().value;
        targets.delete(oldest);
        ids.delete(key);
      }
      targets.set(id, item);
      ids.set(item.key, id);
    }
    if (hlsChild) targets.get(id).hlsChild = true;
    const suffix = /\.[a-z0-9]{1,6}$/i.exec(url.pathname)?.[0] || ".bin";
    return "/_vidaa/media/" + id + "/source" + suffix;
  }
  async function relay(req, res) {
    const match = /^\/_vidaa\/media\/([0-9a-f-]{36})\/(.*)$/.exec(req.url);
    const item = targets.get(match?.[1]);
    if (!item) return res.writeHead(404).end();
    // Keep active manifests alive while their sliding window adds new segments.
    targets.delete(match[1]);
    targets.set(match[1], item);
    const isSource = /^source\.[a-z0-9]+$/i.test(match[2]);
    // Relative DASH segments belong to the address the manifest was redirected to.
    const base = item.base || item.url;
    const src = isSource ? item.url : new URL(match[2], base);
    if (!isSource && src.origin !== base.origin) return res.writeHead(403).end();
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const headers = { ...item.headers };
    delete headers.range;
    if (req.headers.range) headers.range = req.headers.range;
    // The local reader sends the bitmap-subtitles user agent; browsers send
    // their own. Some media hosts reject range reads without a User-Agent.
    if (!headers["user-agent"] && req.headers["user-agent"]) {
      const incoming = headersFor({ "user-agent": req.headers["user-agent"] });
      if (incoming["user-agent"]) headers["user-agent"] = incoming["user-agent"];
    }
    const {
      response,
      url,
      headers: sent
    } = await openMedia(
      src,
      { method: req.method, headers, signal: controller.signal, lan: true },
      item,
      res
    );
    if (isSource) item.base = url;
    const result = {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin"
    };
    for (const key of [
      "content-type",
      "content-length",
      "content-encoding",
      "content-range",
      "accept-ranges",
      "etag",
      "last-modified"
    ]) {
      if (response.headers[key]) result[key] = response.headers[key];
    }
    const type = result["content-type"] || "";
    // Never serve upstream documents as an application page on the runtime origin.
    result["Content-Security-Policy"] = "default-src 'none'; sandbox";
    if (
      req.method === "GET" &&
      response.statusCode === 200 &&
      (/mpegurl/i.test(type) || /\.m3u8$/i.test(url.pathname))
    ) {
      item.playlist = true;
      const text = (await readLimited(decoded(response), 2 * 1024 * 1024)).toString();
      delete result["content-encoding"];
      const child = (raw) => {
        const next = new URL(raw, url);
        return media(next, forwarded(sent, url, next), true);
      };
      const playlist = text
        .split(/\r?\n/)
        .map((line) => {
          if (!line.trim()) return line;
          if (line.startsWith("#"))
            return line.replace(
              /URI="(https?:[^"]+|[^":]+)"/gi,
              (_, uri) => 'URI="' + child(uri) + '"'
            );
          return child(line.trim());
        })
        .join("\n");
      result["content-length"] = Buffer.byteLength(playlist);
      result["content-type"] = "application/vnd.apple.mpegurl";
      return res.writeHead(200, result).end(playlist);
    }
    // Hosts disguise segments as web pages or scripts: never pass those types on.
    if (/html|script|svg/i.test(type)) result["content-type"] = "application/octet-stream";
    res.writeHead(response.statusCode, result);
    await pipeline(response, res);
  }
  async function pluginFetch(input, signal) {
    const id = String(input.requestId || randomUUID());
    const method = String(input.method || "GET").toUpperCase();
    if (
      !["GET", "POST", "HEAD", "PUT", "PATCH", "DELETE"].includes(method) ||
      pending.has(id) ||
      pending.size >= 10
    )
      throw Error("Request rejected");
    const body = ["GET", "HEAD"].includes(method)
      ? undefined
      : Buffer.from(input.bodyBase64 || input.body || "", input.bodyBase64 ? "base64" : "utf8");
    if (body && body.length > 1024 * 1024) throw Error("Request too large");
    const controller = new AbortController();
    pending.set(id, controller);
    try {
      const { response, url } = await open(publicUrl(input.url), {
        method,
        headers: headersFor(input.headers),
        body,
        signal: AbortSignal.any([controller.signal, signal, AbortSignal.timeout(60000)])
      });
      const limit = Math.min(
        5 * 1024 * 1024,
        Math.max(1, Number(input.maxResponseBytes) || 1024 * 1024)
      );
      const { data, truncated } = await readUpTo(decoded(response), limit);
      const headers = Object.fromEntries(
        Object.entries(response.headers)
          .filter(([k]) => !["connection", "transfer-encoding", "content-encoding"].includes(k))
          .map(([k, value]) => [k, Array.isArray(value) ? value.join(",") : value])
      );
      return {
        url: url.href,
        status: response.statusCode,
        statusText: response.statusMessage,
        headers,
        truncated,
        // Binary callers only read bodyBase64. Sending a decoded text copy as
        // well doubled the reply and made the projector service die when a
        // 256 KB video range probe came back.
        ...(input.responseEncoding === "base64"
          ? { bodyBase64: data.toString("base64") }
          : { body: decodeText(data, response.headers["content-type"]) })
      };
    } finally {
      pending.delete(id);
    }
  }
  return {
    media,
    relay,
    pluginFetch,
    cancel(id) {
      const active = pending.get(id);
      active?.abort();
      return !!active;
    },
    diagnostics() {
      return { activeRequests: pending.size, mediaTargets: targets.size };
    },
    close() {
      for (const c of pending.values()) c.abort();
      targets.clear();
      ids.clear();
    }
  };
}
module.exports = { createTransport, publicUrl, allowedAddress, readLimited };
