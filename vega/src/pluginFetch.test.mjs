import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: [new URL("pluginFetch.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "esm",
  plugins: [
    {
      name: "base64",
      setup(builder) {
        builder.onResolve({ filter: /^base-64$/ }, ({ path }) => ({ path, namespace: "stub" }));
        builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: "export const decode = atob;"
        }));
      }
    }
  ]
});
const { pluginFetch, cancelPluginFetch } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

class FakeXhr {
  static last;
  headers = "";
  constructor() {
    FakeXhr.last = this;
  }
  open() {}
  setRequestHeader() {}
  send() {}
  abort() {
    this.aborted = true;
    this.onerror?.();
  }
  getAllResponseHeaders = () => this.headers;
  getResponseHeader = (name) => new RegExp(`${name}: (.*)`).exec(this.headers)?.[1] ?? null;
  answer(status, length) {
    Object.assign(this, { status, readyState: 2, responseURL: "https://example.test/final" });
    if (length != null) this.headers = `content-length: ${length}`;
    this.onreadystatechange();
  }
  load(text) {
    this.onprogress({ loaded: text.length });
    this.response = new Blob([text]);
    this.onload();
  }
}
globalThis.XMLHttpRequest = FakeXhr;
globalThis.FileReader = class {
  error = null;
  async readAsDataURL(blob) {
    const bytes = Buffer.from(await blob.arrayBuffer());
    if (globalThis.__unreadable) this.error = new Error("unreadable");
    else this.result = `data:application/octet-stream;base64,${bytes.toString("base64")}`;
    this.onloadend();
  }
};
const read = () => new Promise((resolve) => setTimeout(resolve, 5));

function start(id, options = {}) {
  const replies = [];
  const payload = { url: "https://example.test/", method: "GET", headers: {}, bodyKind: "none" };
  pluginFetch(id, { ...payload, maxResponseBytes: 10, ...options }, (r) => replies.push(r));
  return { replies, xhr: FakeXhr.last };
}

test("a response within the limit arrives whole", async () => {
  const { replies, xhr } = start("a");
  xhr.answer(200, 10);
  xhr.load("0123456789");
  await read();
  assert.equal(replies.length, 1);
  assert.equal(atob(replies[0].bodyBase64), "0123456789");
  assert.equal(replies[0].truncated, false);
  assert.equal(replies[0].url, "https://example.test/final");
});

test("a response over the limit stops while it downloads", () => {
  const announced = start("b");
  announced.xhr.answer(200, 5_000_000_000);
  const growing = start("c");
  growing.xhr.answer(200);
  growing.xhr.onprogress({ loaded: 9 });
  assert.equal(growing.xhr.aborted, undefined);
  growing.xhr.onprogress({ loaded: 11 });
  growing.xhr.onprogress({ loaded: 12 });
  for (const { replies, xhr } of [announced, growing]) {
    assert.equal(xhr.aborted, true);
    assert.deepEqual(
      replies.map(({ status, truncated, bodyBase64 }) => [status, truncated, bodyBase64]),
      [[200, true, ""]]
    );
  }
});

test("HEAD answers keep their length and a cancelled request stays silent", async () => {
  const head = start("d", { method: "HEAD" });
  head.xhr.answer(200, 5_000_000_000);
  head.xhr.load("");
  assert.equal(head.replies[0].headers["content-length"], "5000000000");
  const cancelled = start("e");
  cancelPluginFetch("e");
  assert.equal(cancelled.xhr.aborted, true);
  assert.equal(cancelled.replies.length, 0);
  const late = start("f");
  late.xhr.answer(200, 5);
  late.xhr.load("12345");
  cancelPluginFetch("f");
  await read();
  assert.equal(late.replies.length, 0);
});

test("an answer that cannot be read is a network error", async (t) => {
  globalThis.__unreadable = true;
  t.after(() => delete globalThis.__unreadable);
  const { replies, xhr } = start("g");
  xhr.answer(200, 5);
  xhr.load("12345");
  await read();
  assert.deepEqual(
    replies.map(({ status }) => status),
    [0]
  );
});
