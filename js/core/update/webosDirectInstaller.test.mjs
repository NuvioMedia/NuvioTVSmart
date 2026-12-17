import assert from "node:assert/strict";
import test from "node:test";
import { installWebOsDirectUpdate } from "./webosDirectInstaller.js";

function fakeRequest(responses) {
  const calls = [];
  return {
    calls,
    async request(options) {
      calls.push(options);
      const next = responses.shift();
      if (!next) throw new Error("unexpected request");
      return { payload: next };
    }
  };
}

test("direct webOS update streams progress through the companion service", async () => {
  const request = fakeRequest([
    { returnValue: true },
    { returnValue: true, state: "downloading", progress: 40 },
    { returnValue: true, state: "verifying", progress: 100 },
    { returnValue: true, state: "installing", progress: 100 },
    { returnValue: true, state: "installed", progress: 100 }
  ]);
  const progress = [];
  let clock = 0;
  await installWebOsDirectUpdate(
    { url: "https://github.com/NuvioMedia/x.ipk", sha256: "a".repeat(64) },
    (value) => progress.push(value),
    {
      request: request.request,
      pollIntervalMs: 1,
      sleepFn: async () => {
        clock += 1;
      },
      nowFn: () => clock
    }
  );
  assert.deepEqual(request.calls[0], {
    method: "startAppUpdate",
    parameters: {
      url: "https://github.com/NuvioMedia/x.ipk",
      sha256: "a".repeat(64)
    },
    timeoutMs: 8000
  });
  assert.equal(request.calls[1].method, "appUpdateStatus");
  assert.deepEqual(progress, [
    { installing: false, percent: 40 },
    { installing: false, percent: 100 },
    { installing: true, percent: null }
  ]);
});

test("direct webOS update reports refusal and failed installation errors", async () => {
  const refused = fakeRequest([{ returnValue: false, errorText: "Invalid update URL" }]);
  await assert.rejects(
    () =>
      installWebOsDirectUpdate({ url: "bad", sha256: "a".repeat(64) }, () => {}, {
        request: refused.request
      }),
    /Invalid update URL/
  );

  const failed = fakeRequest([
    { returnValue: true, state: "downloading", progress: 0 },
    { returnValue: true, state: "failed", errorText: "Update checksum mismatch" }
  ]);
  await assert.rejects(
    () =>
      installWebOsDirectUpdate(
        { url: "https://github.com/NuvioMedia/x.ipk", sha256: "a".repeat(64) },
        () => {},
        { request: failed.request, pollIntervalMs: 1, sleepFn: async () => {} }
      ),
    /checksum mismatch/
  );
});
