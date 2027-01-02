import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const workerSource = await readFile(
  new URL("../dist/assets/runtime/plugin-worker.js", import.meta.url),
  "utf8"
);
const quickJsSource = await readFile(
  new URL("../dist/assets/libs/quickjs-emscripten.global.js", import.meta.url),
  "utf8"
);

const base64 = (text) => Buffer.from(text, "utf8").toString("base64");
const replies = {
  "/json": {
    ok: true,
    status: 200,
    statusText: "OK",
    url: "https://example.test/json",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: "",
    bodyBase64: base64(JSON.stringify({ id: 603, title: "Màtrix 漢" }))
  },
  "/charset": {
    ok: true,
    status: 200,
    statusText: "OK",
    url: "https://example.test/charset",
    headers: { "content-type": "text/plain; charset=iso-8859-1" },
    bodyBase64: Buffer.from([0xe9]).toString("base64")
  },
  "/empty": {
    ok: true,
    status: 204,
    statusText: "No Content",
    url: "https://example.test/empty",
    headers: {},
    bodyBase64: "",
    truncated: false
  },
  "/invalid": {
    ok: true,
    status: 200,
    statusText: "OK",
    url: "https://example.test/invalid",
    headers: { "content-type": "application/json" },
    bodyBase64: base64("not json")
  },
  "/text": {
    ok: true,
    status: 200,
    statusText: "OK",
    url: "https://example.test/text",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: 7 })
  }
};

test("plugin fetch reads binary-only Base64 responses for text, json and bytes", async () => {
  let finish;
  const done = new Promise((resolve) => {
    finish = resolve;
  });
  const sandbox = {
    console,
    WebAssembly,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    atob,
    btoa,
    postMessage: (message) => {
      if (message.type === "fetch") {
        const path = new URL(message.payload.url).pathname;
        setTimeout(() => {
          sandbox.onmessage({
            data: {
              type: "fetchResult",
              requestId: message.requestId,
              payload: replies[path]
            }
          });
        }, 0);
      } else if (message.type === "result" || message.type === "error") {
        finish(message);
      }
    }
  };
  const context = vm.createContext(sandbox);
  vm.runInContext("self = this", context);
  sandbox.importScripts = () => vm.runInContext(quickJsSource, context);
  vm.runInContext(workerSource, context);

  sandbox.onmessage({
    data: {
      type: "execute",
      filename: "base64-response-test.js",
      code: `module.exports.getStreams = async function(){
        var out = [];
        var r = await fetch("https://example.test/json");
        var data = await r.json();
        out.push("json:" + data.id + ":" + data.title);
        out.push("text:" + (JSON.parse(await r.text()).id === 603));
        out.push("bytes:" + (new Uint8Array(await r.arrayBuffer())[0] === 123));
        var c = await fetch("https://example.test/charset");
        out.push("charset:" + (await c.text()));
        var e = await fetch("https://example.test/empty");
        out.push("empty:" + (await e.text()) + ":" + (await e.json()));
        var i = await fetch("https://example.test/invalid");
        out.push("invalid:" + (await i.json()));
        var t = await fetch("https://example.test/text");
        out.push("body:" + (await t.json()).id);
        return out.map(function(value){ return { name: value }; });
      };`,
      timeoutMs: 10000
    }
  });

  let timer;
  try {
    const message = await Promise.race([
      done,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Base64 response test timed out")), 15000);
      })
    ]);
    assert.equal(message.type, "result", message.error);
    assert.deepEqual(
      Array.from(message.results, (entry) => entry.name),
      [
        "json:603:Màtrix 漢",
        "text:true",
        "bytes:true",
        "charset:é",
        "empty::null",
        "invalid:null",
        "body:7"
      ]
    );
  } finally {
    clearTimeout(timer);
  }
});
