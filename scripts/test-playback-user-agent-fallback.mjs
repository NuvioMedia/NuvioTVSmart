import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import url from "node:url";

const require = createRequire(import.meta.url);
const patch = require("../services/tizen/runtime/playback-user-agent-fallback-patch.cjs");

async function loadHandler(bundle) {
  const source = patch(await readFile(new URL(bundle, import.meta.url), "utf8"));
  const start = source.indexOf("function handleFetchWithRedirects");
  const end = source.indexOf("module.exports={getRouter", start);
  return source.slice(start, end);
}

function run(handlerSource, statuses, userAgent) {
  const sent = [];
  const context = vm.createContext({
    url,
    fetch: async (_target, options) => {
      sent.push(options.headers.get("user-agent"));
      return { status: statuses[sent.length - 1], headers: new Map(), body: { destroy() {} } };
    },
    makeHeaders: () => ({}),
    proxyReqHeaders: [],
    parseHeaderString: () => [],
    Headers
  });
  vm.runInContext(`${handlerSource}\nthis.handle = handleFetchWithRedirects;`, context);
  const headers = new Headers({ "user-agent": userAgent });
  return context
    .handle(url.parse("https://cdn.test/video.mp4"), { method: "GET" }, headers, null, {}, {})
    .then((result) => ({ status: result.status, sent }));
}

for (const bundle of [
  "../services/tizen/runtime/media-http.cjs",
  "../services/webos/runtime/media-http.cjs"
]) {
  test(`${bundle}: a rejected browser agent is retried once with the player agent`, async () => {
    const handler = await loadHandler(bundle);
    assert.deepEqual(await run(handler, [428, 200], "Mozilla/5.0 (SMART-TV)"), {
      status: 200,
      sent: ["Mozilla/5.0 (SMART-TV)", "NuvioPlayer/1.0"]
    });
    assert.deepEqual(await run(handler, [403, 403], "Mozilla/5.0"), {
      status: 403,
      sent: ["Mozilla/5.0", "NuvioPlayer/1.0"]
    });
    assert.deepEqual(await run(handler, [403], "VLC/3.0"), { status: 403, sent: ["VLC/3.0"] });
  });
}
