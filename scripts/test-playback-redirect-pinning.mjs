import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import url from "node:url";

const require = createRequire(import.meta.url);
const pinPatch = require("../services/tizen/runtime/playback-redirect-pinning-patch.cjs");
const tizenPatch = require("../services/tizen/runtime/playback-proxy-patch.cjs");
const { patchWebOsMediaRuntimeCode } = require("../services/webos/src/serverHost.js");

class FakeHeaders {
  constructor(entries = {}) {
    this.map = new Map();
    if (entries instanceof FakeHeaders) {
      entries.forEach((value, key) => this.set(key, value));
      return;
    }
    for (const [key, value] of Object.entries(entries)) this.set(key, value);
  }
  set(key, value) {
    this.map.set(String(key).toLowerCase(), String(value));
  }
  get(key) {
    const value = this.map.get(String(key).toLowerCase());
    return value === undefined ? null : value;
  }
  has(key) {
    return this.map.has(String(key).toLowerCase());
  }
  forEach(callback) {
    for (const [key, value] of this.map) callback(value, key);
  }
}

function createBody() {
  return {
    destroyed: false,
    destroy() {
      this.destroyed = true;
    }
  };
}

function createResponse(status, headers = {}) {
  return { status, statusText: "", headers: new FakeHeaders(headers), body: createBody() };
}

function createClock() {
  const RealDate = Date;
  let now = 1700000000000;
  const ClockDate = function (...args) {
    return args.length ? new RealDate(...args) : new RealDate(now);
  };
  ClockDate.now = () => now;
  ClockDate.parse = RealDate.parse;
  ClockDate.UTC = RealDate.UTC;
  ClockDate.prototype = RealDate.prototype;
  return {
    Date: ClockDate,
    advance(ms) {
      now += ms;
    }
  };
}

function extractHandler(source) {
  const http2Start = source.indexOf("var nuvioHttp2Hosts");
  const pinStart = source.indexOf("/* NUVIO_PROXY_REDIRECT_PINNING */");
  const start = http2Start >= 0 && (pinStart < 0 || http2Start < pinStart) ? http2Start : pinStart;
  assert.ok(start >= 0, "expected patched redirect handler");
  const end = source.indexOf("module.exports={getRouter", start);
  assert.ok(end > start, "expected proxy router after patched handler");
  return source.slice(start, end);
}

function createHarness(handlerSource, responder) {
  const clock = createClock();
  const state = {
    fetchCalls: [],
    bodies: []
  };
  const context = vm.createContext({
    url,
    path,
    Headers: FakeHeaders,
    Promise,
    Date: clock.Date,
    opts: {},
    cfgOpts: { Destination: "d", DestinationHeader: "h", ResponseHeader: "r" },
    proxyReqHeaders: [
      "accept",
      "accept-encoding",
      "accept-language",
      "connection",
      "transfer-encoding",
      "range",
      "if-range",
      "user-agent"
    ],
    proxyResHeaders: [
      "accept-ranges",
      "content-type",
      "content-length",
      "content-range",
      "connection",
      "transfer-encoding",
      "last-modified",
      "etag",
      "server",
      "date"
    ],
    supportedPlaylists: [".m3u", ".m3u8"],
    ensureArray: (value) => (Array.isArray(value) ? value : value ? [value] : []),
    parseHeaderString: (value) => {
      const parts = String(value).split(":");
      return [parts.shift(), parts.join(":")];
    },
    makeHeaders: (sourceHeaders, allowedHeaders, defaultHeaders) =>
      allowedHeaders.reduce(
        (headers, header) => {
          if (
            sourceHeaders &&
            typeof sourceHeaders.has === "function" &&
            sourceHeaders.has(header)
          ) {
            headers[header] = sourceHeaders.get(header);
          }
          return headers;
        },
        defaultHeaders ? { ...defaultHeaders } : {}
      ),
    fetch: (target, options) => {
      const headers = new FakeHeaders(options.headers);
      state.fetchCalls.push({
        target: String(target),
        method: options.method,
        headers,
        agent: options.agent
      });
      return Promise.resolve()
        .then(() => responder(String(target), options, state))
        .then((result) => {
          if (result && result.body && !state.bodies.includes(result.body)) {
            state.bodies.push(result.body);
          }
          return result;
        });
    },
    require: (id) => require(id)
  });
  vm.runInContext(
    `${handlerSource}\nthis.handleFetchWithRedirects = handleFetchWithRedirects;`,
    context
  );
  return {
    state,
    clock,
    call({ target, headers = {}, declared = [], method = "GET", trace = null }) {
      const dest = url.parse(target);
      const opts = {
        d: `${dest.protocol}//${dest.host}`,
        h: declared.slice()
      };
      if (trace) opts.nuvioTrace = trace;
      const requestHeaders = new FakeHeaders({ host: dest.host, ...headers });
      for (const headerString of declared) {
        const [name, ...rest] = String(headerString).split(":");
        requestHeaders.set(name, rest.join(":"));
      }
      return context
        .handleFetchWithRedirects(
          dest,
          { method, headers: {} },
          requestHeaders,
          null,
          opts,
          context.cfgOpts
        )
        .then((result) => ({ result, dest, opts, requestHeaders }));
    }
  };
}

const tizenBundle = await readFile(
  new URL("../services/tizen/runtime/media-http.cjs", import.meta.url),
  "utf8"
);
const webosBundle = await readFile(
  new URL("../services/webos/runtime/media-http.cjs", import.meta.url),
  "utf8"
);

const platforms = [
  {
    name: "tizen",
    bundle: tizenBundle,
    fullSource: tizenPatch(tizenBundle),
    standaloneSource: pinPatch(tizenBundle)
  },
  {
    name: "webos",
    bundle: webosBundle,
    fullSource: patchWebOsMediaRuntimeCode(webosBundle, "media-http.cjs"),
    standaloneSource: pinPatch(webosBundle)
  }
];
for (const platform of platforms) {
  platform.fullHandler = extractHandler(platform.fullSource);
  platform.standaloneHandler = extractHandler(platform.standaloneSource);
}

test("both vendored media proxy bundles accept the redirect pinning patch", () => {
  for (const platform of platforms) {
    assert.match(platform.fullSource, /NUVIO_PROXY_REDIRECT_PINNING/);
    assert.match(platform.fullSource, /NUVIO_PROXY_KEEPALIVE/);
    assert.match(platform.fullSource, /keepAlive:!0/);
    assert.doesNotThrow(() => new Function(platform.fullSource));
    assert.doesNotThrow(() => new Function(platform.standaloneSource));
    assert.equal(pinPatch(platform.bundle), platform.standaloneSource);
    assert.equal(pinPatch(platform.standaloneSource), platform.standaloneSource);
  }
  assert.equal(tizenPatch(tizenBundle), platforms[0].fullSource);
  assert.equal(patchWebOsMediaRuntimeCode(webosBundle, "media-http.cjs"), platforms[1].fullSource);
});

for (const platform of platforms) {
  test(`${platform.name}: progressive range opens use the pinned redirect target`, async () => {
    const hits = { redirector: 0, cdn: 0 };
    const harness = createHarness(platform.fullHandler, (target, options) => {
      if (target === "https://redirector.test/play") {
        hits.redirector += 1;
        return createResponse(302, { location: "https://cdn.test/cdn-v1/movie.mkv" });
      }
      if (target === "https://cdn.test/cdn-v1/movie.mkv") {
        hits.cdn += 1;
        return createResponse(206, {
          "content-type": "video/mp4",
          "content-range": "bytes 0-15/1000"
        });
      }
      throw new Error(`Unexpected fetch ${target}`);
    });

    const first = await harness.call({
      target: "https://redirector.test/play",
      headers: { "user-agent": "NuvioPlayer/1.0", range: "bytes=0-15" }
    });
    assert.equal(first.result.status, 206);
    assert.equal(url.format(first.dest), "https://cdn.test/cdn-v1/movie.mkv");
    assert.equal(first.opts.d, "https://cdn.test");
    assert.equal(hits.redirector, 1);
    assert.equal(hits.cdn, 1);

    const second = await harness.call({
      target: "https://redirector.test/play",
      headers: { "user-agent": "NuvioPlayer/1.0", range: "bytes=400-499" }
    });
    assert.equal(second.result.status, 206);
    assert.equal(hits.redirector, 1, "second open must not hit the redirector");
    assert.equal(hits.cdn, 2);
    assert.equal(second.dest.host, "cdn.test");
    const pinnedCall = harness.state.fetchCalls.at(-1);
    assert.equal(pinnedCall.target, "https://cdn.test/cdn-v1/movie.mkv");
    assert.equal(pinnedCall.headers.get("host"), "cdn.test");
    assert.equal(pinnedCall.headers.get("range"), "bytes=400-499");

    await harness.call({
      target: "https://redirector.test/play",
      headers: { "user-agent": "NuvioPlayer/1.0", range: "bytes=800-" }
    });
    assert.equal(hits.redirector, 1);
    assert.equal(hits.cdn, 3);
    assert.deepEqual(
      harness.state.fetchCalls.map((call) => call.target),
      [
        "https://redirector.test/play",
        "https://cdn.test/cdn-v1/movie.mkv",
        "https://cdn.test/cdn-v1/movie.mkv",
        "https://cdn.test/cdn-v1/movie.mkv"
      ]
    );
  });

  test(`${platform.name}: a failed pinned open falls back and repins the new target`, async () => {
    let target = "https://cdn.test/cdn-v1/movie.mkv";
    let failV1 = false;
    const hits = { redirector: 0, v1: 0, v2: 0 };
    const harness = createHarness(platform.fullHandler, (fetchUrl) => {
      if (fetchUrl === "https://redirector.test/play") {
        hits.redirector += 1;
        return createResponse(302, { location: target });
      }
      if (fetchUrl.startsWith("https://cdn.test/cdn-v1/")) {
        hits.v1 += 1;
        if (failV1) return createResponse(503, { "content-type": "text/plain" });
        return createResponse(206, { "content-type": "video/mp4" });
      }
      if (fetchUrl.startsWith("https://cdn.test/cdn-v2/")) {
        hits.v2 += 1;
        return createResponse(206, { "content-type": "video/mp4" });
      }
      throw new Error(`Unexpected fetch ${fetchUrl}`);
    });

    await harness.call({
      target: "https://redirector.test/play",
      headers: { "user-agent": "NuvioPlayer/1.0", range: "bytes=0-" }
    });
    assert.deepEqual(hits, { redirector: 1, v1: 1, v2: 0 });

    failV1 = true;
    target = "https://cdn.test/cdn-v2/movie.mkv";
    const fallback = await harness.call({
      target: "https://redirector.test/play",
      headers: { "user-agent": "NuvioPlayer/1.0", range: "bytes=500-" }
    });
    assert.equal(fallback.result.status, 206);
    assert.equal(url.format(fallback.dest), "https://cdn.test/cdn-v2/movie.mkv");
    assert.equal(fallback.opts.d, "https://cdn.test");
    assert.deepEqual(hits, { redirector: 2, v1: 2, v2: 1 });
    assert.ok(
      harness.state.bodies.some((body) => body.destroyed),
      "failed pinned response body must be destroyed before retry"
    );
    const fallbackFetch = harness.state.fetchCalls.find(
      (call, index) => index > 2 && call.target === "https://redirector.test/play"
    );
    assert.equal(fallbackFetch.headers.get("host"), "redirector.test");
    assert.equal(fallbackFetch.headers.get("range"), "bytes=500-");

    const third = await harness.call({
      target: "https://redirector.test/play",
      headers: { "user-agent": "NuvioPlayer/1.0", range: "bytes=900-" }
    });
    assert.equal(third.result.status, 206);
    assert.equal(hits.redirector, 2, "new target must be pinned");
    assert.equal(hits.v2, 2);
    assert.equal(harness.state.fetchCalls.at(-1).target, "https://cdn.test/cdn-v2/movie.mkv");
  });

  test(`${platform.name}: timeout falls back while cancellation preserves the pin`, async () => {
    let failMode = "";
    const hits = { redirector: 0, v1: 0, v2: 0 };
    const harness = createHarness(platform.fullHandler, (fetchUrl) => {
      if (fetchUrl === "https://redirector.test/play") {
        hits.redirector += 1;
        return createResponse(302, {
          location:
            hits.redirector === 1
              ? "https://cdn.test/cdn-v1/movie.mkv"
              : "https://cdn.test/cdn-v2/movie.mkv"
        });
      }
      if (fetchUrl === "https://cdn.test/cdn-v1/movie.mkv") {
        hits.v1 += 1;
        if (failMode === "timeout") {
          failMode = "";
          const error = new Error("network timeout");
          error.code = "ETIMEDOUT";
          return Promise.reject(error);
        }
        if (failMode === "cancel") {
          failMode = "";
          const error = new Error("The user aborted a request.");
          error.name = "AbortError";
          error.type = "aborted";
          return Promise.reject(error);
        }
        if (failMode === "canceled-message") {
          failMode = "";
          return Promise.reject(new Error("Canceled"));
        }
        return createResponse(206, { "content-type": "video/mp4" });
      }
      if (fetchUrl === "https://cdn.test/cdn-v2/movie.mkv") {
        hits.v2 += 1;
        return createResponse(206, { "content-type": "video/mp4" });
      }
      throw new Error(`Unexpected fetch ${fetchUrl}`);
    });

    await harness.call({ target: "https://redirector.test/play" });
    assert.deepEqual(hits, { redirector: 1, v1: 1, v2: 0 });

    failMode = "cancel";
    await assert.rejects(
      harness.call({ target: "https://redirector.test/play" }),
      (error) => error.name === "AbortError"
    );
    assert.deepEqual(hits, { redirector: 1, v1: 2, v2: 0 }, "cancellation must not retry");

    failMode = "canceled-message";
    await assert.rejects(harness.call({ target: "https://redirector.test/play" }), /Canceled/);
    assert.deepEqual(hits, { redirector: 1, v1: 3, v2: 0 }, "cancellation must not retry");

    const stillPinned = await harness.call({ target: "https://redirector.test/play" });
    assert.equal(stillPinned.result.status, 206);
    assert.deepEqual(hits, { redirector: 1, v1: 4, v2: 0 }, "pin survives cancellation");

    failMode = "timeout";
    const fallback = await harness.call({ target: "https://redirector.test/play" });
    assert.equal(fallback.result.status, 206);
    assert.equal(url.format(fallback.dest), "https://cdn.test/cdn-v2/movie.mkv");
    assert.deepEqual(hits, { redirector: 2, v1: 5, v2: 1 });

    await harness.call({ target: "https://redirector.test/play" });
    assert.deepEqual(hits, { redirector: 2, v1: 5, v2: 2 });
  });

  test(`${platform.name}: playlist requests and responses are never pinned`, async () => {
    const harness = createHarness(platform.fullHandler, (fetchUrl) => {
      if (fetchUrl === "https://redirector.test/master.m3u8") {
        return createResponse(302, { location: "https://cdn.test/cdn/master.m3u8" });
      }
      if (fetchUrl === "https://cdn.test/cdn/master.m3u8") {
        return createResponse(200, { "content-type": "application/vnd.apple.mpegurl" });
      }
      if (fetchUrl === "https://redirector.test/manifest") {
        return createResponse(302, { location: "https://cdn.test/cdn/live" });
      }
      if (fetchUrl === "https://cdn.test/cdn/live") {
        return createResponse(200, { "content-type": "application/vnd.apple.mpegurl" });
      }
      throw new Error(`Unexpected fetch ${fetchUrl}`);
    });

    const playlist = await harness.call({ target: "https://redirector.test/master.m3u8" });
    assert.equal(playlist.result.status, 200);
    assert.equal(url.format(playlist.dest), "https://cdn.test/cdn/master.m3u8");
    assert.equal(playlist.opts.d, "https://cdn.test");
    await harness.call({ target: "https://redirector.test/master.m3u8" });

    const manifestRedirect = await harness.call({ target: "https://redirector.test/manifest" });
    assert.equal(manifestRedirect.result.status, 200);
    await harness.call({ target: "https://redirector.test/manifest" });

    assert.deepEqual(
      harness.state.fetchCalls.map((call) => call.target),
      [
        "https://redirector.test/master.m3u8",
        "https://cdn.test/cdn/master.m3u8",
        "https://redirector.test/master.m3u8",
        "https://cdn.test/cdn/master.m3u8",
        "https://redirector.test/manifest",
        "https://cdn.test/cdn/live",
        "https://redirector.test/manifest",
        "https://cdn.test/cdn/live"
      ]
    );
  });

  test(`${platform.name}: adaptive child requests sharing the trace are never pinned`, async () => {
    let redirectorHits = 0;
    let segmentRedirects = 0;
    const harness = createHarness(platform.fullHandler, (fetchUrl) => {
      if (fetchUrl === "https://redirector.test/master.m3u8") {
        redirectorHits += 1;
        return createResponse(302, { location: "https://cdn.test/cdn/master.m3u8" });
      }
      if (fetchUrl === "https://cdn.test/cdn/master.m3u8") {
        return createResponse(200, { "content-type": "application/vnd.apple.mpegurl" });
      }
      if (fetchUrl === "https://cdn.test/cdn/seg-1.ts") {
        segmentRedirects += 1;
        return createResponse(302, { location: "https://edge.test/seg-1.ts" });
      }
      if (fetchUrl === "https://edge.test/seg-1.ts") {
        return createResponse(200, { "content-type": "video/mp2t" });
      }
      throw new Error(`Unexpected fetch ${fetchUrl}`);
    });

    const trace = "c".repeat(32);
    const playlist = await harness.call({
      target: "https://redirector.test/master.m3u8",
      trace
    });
    assert.equal(playlist.result.status, 200);
    assert.equal(playlist.opts.d, "https://cdn.test");
    for (let index = 0; index < 2; index += 1) {
      const segment = await harness.call({
        target: "https://cdn.test/cdn/seg-1.ts",
        trace
      });
      assert.equal(segment.result.status, 200);
      assert.equal(url.format(segment.dest), "https://edge.test/seg-1.ts");
    }
    assert.equal(redirectorHits, 1);
    assert.equal(segmentRedirects, 2, "segment requests must keep resolving their own redirect");
  });

  test(`${platform.name}: auth headers block cross-origin pinning but allow same-origin pinning`, async () => {
    let crossRedirects = 0;
    let sameRedirects = 0;
    const harness = createHarness(platform.fullHandler, (fetchUrl) => {
      if (fetchUrl === "https://redirector.test/play") {
        crossRedirects += 1;
        return createResponse(302, { location: "https://cdn.test/movie.mkv" });
      }
      if (fetchUrl === "https://cdn.test/movie.mkv") {
        return createResponse(206, { "content-type": "video/mp4" });
      }
      if (fetchUrl === "https://redirector.test/play-same") {
        sameRedirects += 1;
        return createResponse(302, { location: "/cdn/movie.mkv" });
      }
      if (fetchUrl === "https://redirector.test/cdn/movie.mkv") {
        return createResponse(206, { "content-type": "video/mp4" });
      }
      throw new Error(`Unexpected fetch ${fetchUrl}`);
    });

    const declared = ["Authorization:Bearer secret"];
    const cross = await harness.call({ target: "https://redirector.test/play", declared });
    assert.equal(cross.result.status, 206);
    assert.equal(cross.opts.d, "https://cdn.test");
    await harness.call({ target: "https://redirector.test/play", declared });
    assert.equal(crossRedirects, 2, "cross-origin auth redirect must not be pinned");

    await harness.call({ target: "https://redirector.test/play-same", declared });
    await harness.call({ target: "https://redirector.test/play-same", declared });
    assert.equal(sameRedirects, 1, "same-origin redirect can be pinned");
  });

  test(`${platform.name}: pins are scoped per playback and bounded by TTL and size`, async () => {
    let redirectorHits = 0;
    const traceA = "a".repeat(32);
    const traceB = "b".repeat(32);
    const harness = createHarness(platform.fullHandler, (fetchUrl) => {
      if (fetchUrl.startsWith("https://redirector.test/play")) {
        redirectorHits += 1;
        return createResponse(302, {
          location:
            redirectorHits === 1
              ? "https://cdn.test/cdn-v1/movie.mkv"
              : "https://cdn.test/cdn-v2/movie.mkv"
        });
      }
      if (fetchUrl.startsWith("https://cdn.test/cdn-v1/")) {
        return createResponse(206, { "content-type": "video/mp4" });
      }
      if (fetchUrl.startsWith("https://cdn.test/cdn-v2/")) {
        return createResponse(206, { "content-type": "video/mp4" });
      }
      throw new Error(`Unexpected fetch ${fetchUrl}`);
    });

    const playbackA = { target: "https://redirector.test/play", trace: traceA };
    const playbackB = { target: "https://redirector.test/play", trace: traceB };
    await harness.call(playbackA);
    await harness.call(playbackA);
    assert.equal(redirectorHits, 1);
    assert.equal(harness.state.fetchCalls.at(-1).target, "https://cdn.test/cdn-v1/movie.mkv");

    await harness.call(playbackB);
    assert.equal(redirectorHits, 2);
    assert.equal(harness.state.fetchCalls.at(-1).target, "https://cdn.test/cdn-v2/movie.mkv");
    await harness.call(playbackB);
    assert.equal(redirectorHits, 2);
    await harness.call(playbackA);
    assert.equal(redirectorHits, 2);
    assert.equal(harness.state.fetchCalls.at(-1).target, "https://cdn.test/cdn-v1/movie.mkv");

    harness.clock.advance(300001);
    await harness.call(playbackA);
    assert.equal(redirectorHits, 3, "expired pin must be resolved again");
    assert.equal(harness.state.fetchCalls.at(-1).target, "https://cdn.test/cdn-v2/movie.mkv");

    let uniqueRedirects = 0;
    const bounded = createHarness(platform.fullHandler, (fetchUrl) => {
      if (fetchUrl.startsWith("https://redirector.test/item/")) {
        uniqueRedirects += 1;
        const id = fetchUrl.slice("https://redirector.test/item/".length);
        return createResponse(302, { location: `https://cdn.test/store/${id}` });
      }
      if (fetchUrl.startsWith("https://cdn.test/store/")) {
        return createResponse(206, { "content-type": "video/mp4" });
      }
      throw new Error(`Unexpected fetch ${fetchUrl}`);
    });
    const item = (index) => ({ target: `https://redirector.test/item/${index}` });
    for (let index = 0; index < 65; index += 1) {
      await bounded.call(item(index));
    }
    assert.equal(uniqueRedirects, 65);
    await bounded.call(item(0));
    assert.equal(uniqueRedirects, 66, "oldest pin should be evicted when cache is full");
    await bounded.call(item(64));
    assert.equal(uniqueRedirects, 66, "most recent pin remains cached");
  });
}

test("standalone redirect pinning patch pins progressive opens on both bundles", async () => {
  for (const platform of platforms) {
    const hits = { redirector: 0, cdn: 0 };
    const harness = createHarness(platform.standaloneHandler, (fetchUrl) => {
      if (fetchUrl === "https://redirector.test/play") {
        hits.redirector += 1;
        return createResponse(302, { location: "https://cdn.test/cdn-v1/movie.mkv" });
      }
      if (fetchUrl === "https://cdn.test/cdn-v1/movie.mkv") {
        hits.cdn += 1;
        return createResponse(206, { "content-type": "video/mp4" });
      }
      throw new Error(`Unexpected fetch ${fetchUrl}`);
    });
    await harness.call({ target: "https://redirector.test/play" });
    const second = await harness.call({ target: "https://redirector.test/play" });
    assert.equal(second.result.status, 206);
    assert.equal(hits.redirector, 1);
    assert.equal(hits.cdn, 2);
  }
});

test("proxy connects to IPv4 first, like Android's IPv4FirstDns", async () => {
  const reusePatch = require("../services/tizen/runtime/playback-connection-reuse-patch.cjs");
  const answers = [
    { address: "2001:db8::1", family: 6 },
    { address: "192.0.2.1", family: 4 },
    { address: "192.0.2.2", family: 4 }
  ];
  const context = vm.createContext({
    https: {
      Agent: function (options) {
        this.options = options;
      }
    },
    require: () => ({
      lookup: (host, options, callback) =>
        host === "missing.test" ? callback(new Error("ENOTFOUND")) : callback(null, answers)
    })
  });
  const source = reusePatch("var httpsAgent=new https.Agent({rejectUnauthorized:!1});");
  const { lookup, autoSelectFamilyAttemptTimeout } = vm.runInContext(
    `${source};httpsAgent`,
    context
  ).options;
  const resolve = (host, options) =>
    new Promise((done) =>
      lookup(host, options, (error, ...values) => done(error ? "error" : values))
    );

  assert.equal(JSON.stringify(await resolve("dual.test", {})), '["192.0.2.1",4]');
  assert.deepEqual(
    (await resolve("dual.test", { all: true }))[0].map((entry) => entry.address),
    ["192.0.2.1", "192.0.2.2", "2001:db8::1"]
  );
  assert.equal(await resolve("missing.test", {}), "error");
  assert.equal(autoSelectFamilyAttemptTimeout, 2500);
});

test("redirect pinning survives packaging tools that rename functions", async () => {
  const { transform } = await import("esbuild");
  const file = "../services/tizen/runtime/playback-redirect-pinning-patch.cjs";
  const minified = await transform(await readFile(new URL(file, import.meta.url), "utf8"), {
    minify: true
  });
  const packaged = { exports: {} };
  new Function("module", "exports", minified.code)(packaged, packaged.exports);
  const runtime = await readFile(
    new URL("../services/webos/runtime/media-http.cjs", import.meta.url),
    "utf8"
  );
  const patched = packaged.exports(runtime);
  const start = patched.indexOf("/* NUVIO_PROXY_REDIRECT_PINNING */");
  const handler = patched.slice(start, patched.indexOf("module.exports={getRouter", start));
  assert.equal(vm.runInNewContext(`${handler};typeof handleFetchWithRedirects`), "function");
});
