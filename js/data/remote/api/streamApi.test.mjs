import test from "node:test";
import assert from "node:assert/strict";
import { StreamApi } from "./streamApi.js";
import { markNuvioUserAgentHeaderUnsupported } from "../../../core/network/nuvioClientHeaders.js";

const URL_UNDER_TEST = "https://addon.example/stream/movie/tt1.json";
markNuvioUserAgentHeaderUnsupported(URL_UNDER_TEST);

function mockFetch(t, reply) {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => reply((calls += 1)));
  return () => calls;
}

const dropped = () => {
  throw new TypeError("Failed to fetch");
};
const streams = () => new Response(JSON.stringify({ streams: [{ url: "x" }] }));

test("a dropped connection is retried until the source answers", async (t) => {
  const calls = mockFetch(t, (call) => (call < 3 ? dropped() : streams()));
  const data = await StreamApi.getStreams(URL_UNDER_TEST);
  assert.equal(data.streams.length, 1);
  assert.equal(calls(), 3);
});

test("a source that stays unreachable fails after the last retry", async (t) => {
  const calls = mockFetch(t, dropped);
  await assert.rejects(StreamApi.getStreams(URL_UNDER_TEST), /Failed to fetch/);
  assert.equal(calls(), 3);
});

test("an HTTP error is not retried", async (t) => {
  const calls = mockFetch(t, () => new Response("blocked", { status: 403 }));
  await assert.rejects(StreamApi.getStreams(URL_UNDER_TEST), { status: 403 });
  assert.equal(calls(), 1);
});

test("a cancelled search is not retried", async (t) => {
  const controller = new AbortController();
  const calls = mockFetch(t, () => {
    controller.abort();
    return dropped();
  });
  await assert.rejects(
    StreamApi.getStreams(URL_UNDER_TEST, { signal: controller.signal }),
    /Failed to fetch|abort/i
  );
  assert.equal(calls(), 1);
});

test("a source that fails slowly is not retried", async (t) => {
  let now = 0;
  t.mock.method(Date, "now", () => now);
  const calls = mockFetch(t, () => {
    now += 10_000;
    return dropped();
  });
  await assert.rejects(StreamApi.getStreams(URL_UNDER_TEST), /Failed to fetch/);
  assert.equal(calls(), 1);
});
