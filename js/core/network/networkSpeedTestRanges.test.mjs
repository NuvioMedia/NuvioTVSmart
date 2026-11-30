import assert from "node:assert/strict";
import test from "node:test";

const storageMap = new Map();
globalThis.localStorage = {
  getItem: (key) => (storageMap.has(String(key)) ? storageMap.get(String(key)) : null),
  setItem: (key, value) => storageMap.set(String(key), String(value)),
  removeItem: (key) => storageMap.delete(String(key))
};
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  navigator: { language: "en-US", languages: ["en-US"] }
};

const { runStreamSpeedTest } = await import("./networkSpeedTestService.js");

const MiB = 1024 * 1024;
const READ_MS = 1;
const BODY_STEP_BYTES = 1 * MiB;

// Virtual clock so the 4 s measurement windows elapse without real waiting.
const clock = { now: 0 };

function fakeRangeResponse(bytes) {
  let remaining = bytes;
  return {
    ok: true,
    status: 206,
    body: {
      getReader: () => ({
        read: async () => {
          clock.now += READ_MS;
          if (remaining <= 0) {
            return { done: true, value: undefined };
          }
          const size = Math.min(remaining, BODY_STEP_BYTES);
          remaining -= size;
          return { done: false, value: { byteLength: size } };
        },
        cancel: async () => {}
      })
    }
  };
}

test("parallel stream passes read distinct byte ranges instead of re-fetching the same data", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  const requests = [];

  try {
    Date.now = () => clock.now;
    globalThis.fetch = async (_url, options = {}) => {
      const match = /^bytes=(\d+)-(\d+)$/.exec(String(options.headers?.Range || ""));
      if (match) {
        const start = Number(match[1]);
        const length = Number(match[2]) - start + 1;
        requests.push({ start, length });
        return fakeRangeResponse(length);
      }
      requests.push({ start: null, length: null });
      return fakeRangeResponse(4 * MiB);
    };

    const result = await runStreamSpeedTest("https://example.com/video.mp4", {});
    assert.equal(result.error, "");
    assert.ok(result.baselineMbps > 0);
  } finally {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
  }

  for (const connections of [1, 4, 8, 16]) {
    const length = connections * MiB;
    const starts = requests.filter((entry) => entry.length === length).map((entry) => entry.start);
    assert.ok(
      starts.length > connections,
      `${connections}-connection pass must issue more than one range per worker`
    );
    assert.equal(
      new Set(starts).size,
      starts.length,
      `${connections}-connection pass re-requests ranges already fetched by another worker`
    );
    const lastStartByStripe = new Map();
    for (const start of starts) {
      assert.equal(start % length, 0, `range start ${start} is not chunk aligned`);
      const stripe = (start / length) % connections;
      const previous = lastStartByStripe.get(stripe);
      if (previous !== undefined) {
        assert.equal(
          start,
          previous + length * connections,
          `worker ${stripe} did not advance by ${connections} chunks`
        );
      }
      lastStartByStripe.set(stripe, start);
    }
    assert.equal(
      lastStartByStripe.size,
      connections,
      `${connections}-connection pass must use every worker`
    );
  }
});
