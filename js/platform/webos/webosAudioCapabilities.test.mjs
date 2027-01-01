import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { Platform } = await import("../index.js");
const { WebOsLunaService } = await import("./webosLunaService.js");
const { detectWebOsAudioCapabilities } = await import("./webosAudioCapabilities.js");

Platform.isWebOS = () => true;
WebOsLunaService.isAvailable = () => true;

test("DTS restored on a rooted TV is found when the Homebrew service starts slowly (#2291)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  WebOsLunaService.request = (_, { method }) =>
    method === "getConfigs"
      ? Promise.resolve({ configs: { "tv.model.edidType": "truehd" } })
      : new Promise((resolve) => {
          setTimeout(resolve, 9000, {
            stdoutString: "NUVIO_DTS_RESTORE init=1 rank=1 libav=1 plus_init=0 dtsdec=0 truehd=0\n"
          });
        });
  const detection = detectWebOsAudioCapabilities({ forceRefresh: true });
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(9000);
  const capabilities = await detection;
  assert.deepEqual(capabilities.unsupportedAudioCodecs, []);
  assert.equal(capabilities.dts.source, "dts_restore");
});
