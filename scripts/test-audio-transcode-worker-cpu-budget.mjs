import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(
  new URL("../services/webos/runtime/dts/worker.js", import.meta.url),
  "utf8"
);
const FRAME = 2560; // 32 ms of AC3 at 640 kb/s

// Runs the real worker with a fake encoder that spends `startupMs` before its
// first frame and then `load` ms of CPU per ms of audio.
async function convert({ startupMs, load, seconds = 60, cpuBudget, format }) {
  let command = null;
  let clock = 0;
  let output = null;
  const messages = [];
  class FakeRequest {
    open() {}
    send() {
      this.status = 200;
      this.response = new ArrayBuffer(1024);
    }
  }
  const sandbox = {
    performance: { now: () => clock },
    XMLHttpRequest: FakeRequest,
    importScripts() {},
    btoa: (value) => value,
    setTimeout,
    postMessage: (message) => messages.push(message),
    createFFmpegCore: async () => ({
      HEAPU8: new Uint8Array(1),
      setLogger() {},
      reset() {},
      setTimeout() {},
      FS: {
        makedev: (major, minor) => minor,
        mkdev() {},
        registerDevice(id, handlers) {
          if (id === 1) output = handlers;
        }
      },
      exec(...args) {
        command = args.join(" ");
        clock += startupMs;
        for (let ms = 0; ms < seconds * 1000; ms += 32) {
          clock += 32 * load;
          output.write(null, new Uint8Array(FRAME), 0, FRAME);
        }
        return 0;
      }
    })
  };
  vm.runInNewContext(source, sandbox);
  await sandbox.onmessage({
    data: {
      base: "http://127.0.0.1",
      path: "/s",
      g: 1,
      ...(cpuBudget ? { cpuBudget } : {}),
      ...(format ? { format } : {})
    }
  });
  return { ...messages.at(-1), command };
}

test("a slow start does not stop a conversion that keeps up (#2562)", async () => {
  const result = await convert({ startupMs: 1200, load: 0.5 });
  assert.equal(result.error, undefined);
  assert.equal(result.ret, 0);
});

test("a conversion too slow for playback stops early and reports its load", async () => {
  const result = await convert({ startupMs: 1200, load: 0.8 });
  assert.equal(result.error, "Error: cpu-budget 0.80");
  assert.ok(result.outputBytes <= 12 * 80000, "stops within 12 s of audio");
});

test("the Tizen budget still accepts the same load", async () => {
  const result = await convert({ startupMs: 1200, load: 0.8, cpuBudget: 0.95 });
  assert.equal(result.ret, 0);
});

test("only the core of a DTS-HD track is decoded", async () => {
  const options = { startupMs: 0, load: 0.1, seconds: 1 };
  assert.match((await convert(options)).command, /-core_only 1 .*-f dts -i/);
  assert.doesNotMatch((await convert({ ...options, format: "truehd" })).command, /core_only/);
});
