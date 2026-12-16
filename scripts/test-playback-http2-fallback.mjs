import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const patch = require("../services/tizen/runtime/playback-http2-fallback-patch.cjs");

class FakeHeaders {
  constructor(entries = {}) {
    this.map = new Map();
    for (const [key, value] of Object.entries(entries)) this.set(key, value);
  }
  set(key, value) {
    this.map.set(String(key).toLowerCase(), String(value));
  }
  get(key) {
    return this.map.get(String(key).toLowerCase());
  }
  has(key) {
    return this.map.has(String(key).toLowerCase());
  }
  forEach(callback) {
    for (const [key, value] of this.map) callback(value, key);
  }
}

function body() {
  const stream = new EventEmitter();
  stream.destroyed = false;
  stream.destroy = () => {
    stream.destroyed = true;
  };
  return stream;
}

function createHttp2Mock(available = true) {
  const calls = [];
  const sessions = [];
  const mock = {
    available,
    calls,
    respond(call, status, headers = {}) {
      const stream = call.stream;
      setTimeout(() => {
        stream.emit("response", { ":status": status, ...headers });
        stream.emit("end");
      }, 0);
    }
  };
  mock.module = {
    connect(origin, options) {
      const session = new EventEmitter();
      session.closed = false;
      session.timeoutCb = null;
      session.close = () => {
        session.closed = true;
      };
      session.setTimeout = (_ms, callback) => {
        session.timeoutCb = callback;
      };
      session.request = (headers) => {
        const stream = new EventEmitter();
        stream.headers = headers;
        stream.ended = false;
        stream.end = () => {
          stream.ended = true;
        };
        calls.push({ origin, options, headers, stream, session });
        sessions.push(session);
        return stream;
      };
      sessions.push(session);
      return session;
    }
  };
  mock.sessions = sessions;
  return mock;
}

async function loadHandler() {
  const bundle = await readFile(new URL("../services/tizen/runtime/media-http.cjs", import.meta.url), "utf8");
  const patched = patch(bundle);
  assert.equal(patch(patched), patched, "patch must be idempotent");
  const start = patched.indexOf("var nuvioHttp2Hosts={}");
  const end = patched.indexOf("module.exports={getRouter", start);
  assert.ok(start >= 0 && end > start);
  return { source: patched.slice(start, end), bundle };
}

function createHarness(handlerSource, { http2, fetchImpl }) {
  const pendingFetch = [];
  const fetchCalls = [];
  const context = vm.createContext({
    url: require("node:url"),
    Headers: FakeHeaders,
    Promise,
    opts: {},
    cfgOpts: { DestinationHeader: "h" },
    ensureArray: (value) => (Array.isArray(value) ? value : value ? [value] : []),
    proxyReqHeaders: [],
    parseHeaderString: (value) => value.split(":"),
    makeHeaders: () => ({}),
    http2Available: http2?.available !== false,
    require: (id) => {
      if (id === "http2") {
        if (http2?.available === false) throw new Error("no http2");
        return http2?.module;
      }
      return require(id);
    },
    fetch: (target, options) => {
      fetchCalls.push({ target, options });
      if (fetchImpl) return fetchImpl(target, options);
      return new Promise((resolve) => pendingFetch.push({ target, options, resolve }));
    }
  });
  vm.runInContext(`${handlerSource}\nthis.handleFetchWithRedirects = handleFetchWithRedirects;`, context);
  return {
    fetchCalls,
    pendingFetch,
    resolveNext(status, headers = {}) {
      const next = pendingFetch.shift();
      assert.ok(next, "expected a pending fetch");
      const stream = body();
      next.resolve({ status, headers: new FakeHeaders(headers), body: stream });
      return stream;
    },
    call({ url = "https://cdn.test/video.mp4", headers = {}, declared = [], method = "GET" } = {}) {
      const options = { h: declared };
      return context.handleFetchWithRedirects(
        require("node:url").parse(url),
        { method },
        new FakeHeaders(headers),
        null,
        options,
        { DestinationHeader: "h" }
      );
    }
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test("both vendored media proxy bundles accept the HTTP/2 fallback patch", async () => {
  for (const path of [
    "../services/tizen/runtime/media-http.cjs",
    "../services/webos/runtime/media-http.cjs"
  ]) {
    const bundle = await readFile(new URL(path, import.meta.url), "utf8");
    const patched = patch(bundle);
    assert.match(patched, /NUVIO_PROXY_HTTP2_FALLBACK/);
    assert.equal(patch(patched), patched);
  }
});

test("HTTPS 426 retries once over HTTP/2 and remembers the host", async () => {
  const http2 = createHttp2Mock();
  const { source } = await loadHandler();
  const harness = createHarness(source, { http2 });

  const request = harness.call({ headers: { "user-agent": "NuvioPlayer/1.0" } });
  const originalBody = harness.resolveNext(426);
  await tick();
  assert.equal(http2.calls.length, 1);
  assert.equal(http2.calls[0].origin, "https://cdn.test");
  assert.equal(http2.calls[0].options.rejectUnauthorized, false);
  assert.equal(http2.calls[0].headers[":path"], "/video.mp4");
  assert.equal(http2.calls[0].headers[":method"], "GET");
  assert.equal(http2.calls[0].headers["user-agent"], "NuvioPlayer/1.0");
  http2.respond(http2.calls[0], 200, { "content-type": "video/mp4" });

  const result = await request;
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("content-type"), "video/mp4");
  assert.equal(originalBody.destroyed, true);
  assert.equal(http2.sessions.at(-1).closed, true);

  const second = harness.call();
  await tick();
  assert.equal(harness.fetchCalls.length, 1, "remembered host skips HTTP/1.1");
  assert.equal(http2.calls.length, 2);
  http2.respond(http2.calls[1], 200);
  assert.equal((await second).status, 200);
});

test("403 retries over HTTP/2 only when addon proxy headers are declared", async () => {
  const http2 = createHttp2Mock();
  const { source } = await loadHandler();

  const withHeaders = createHarness(source, { http2 });
  const retried = withHeaders.call({ declared: ["referer:https://addon.test"] });
  const blockedBody = withHeaders.resolveNext(403);
  await tick();
  assert.equal(http2.calls.length, 1);
  http2.respond(http2.calls[0], 206);
  const retriedResult = await retried;
  assert.equal(retriedResult.status, 206);
  assert.equal(blockedBody.destroyed, true);

  const withoutHeaders = createHarness(source, { http2 });
  const plain = withoutHeaders.call({ declared: [] });
  const plainBody = withoutHeaders.resolveNext(403);
  assert.equal((await plain).status, 403);
  assert.equal(plainBody.destroyed, false);
  assert.equal(withoutHeaders.fetchCalls.length, 1);
});

test("a failed HTTP/2 retry returns the original HTTP/1.1 response unchanged", async () => {
  const http2 = createHttp2Mock();
  const { source } = await loadHandler();
  const harness = createHarness(source, { http2 });

  const request = harness.call();
  const originalBody = harness.resolveNext(426);
  await tick();
  http2.respond(http2.calls[0], 503);
  const result = await request;
  assert.equal(result.status, 426);
  assert.equal(result.body, originalBody);
  assert.equal(originalBody.destroyed, false);

  const retry = harness.call();
  harness.resolveNext(426);
  await tick();
  assert.equal(http2.calls.length, 2, "failed host is not remembered");
  http2.respond(http2.calls[1], 200);
  assert.equal((await retry).status, 200);
});

test("cleartext URLs and runtimes without HTTP/2 keep the original response", async () => {
  const http2 = createHttp2Mock();
  const { source } = await loadHandler();

  const cleartext = createHarness(source, { http2 });
  const httpRequest = cleartext.call({ url: "http://cdn.test/video.mp4" });
  cleartext.resolveNext(426);
  assert.equal((await httpRequest).status, 426);
  assert.equal(http2.calls.length, 0);

  const unavailable = createHarness(source, { http2: { available: false } });
  const fallbackRequest = unavailable.call();
  unavailable.resolveNext(426);
  assert.equal((await fallbackRequest).status, 426);
});
