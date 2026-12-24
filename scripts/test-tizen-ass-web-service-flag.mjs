import assert from "node:assert/strict";
import test from "node:test";

// Samsung TVs can report web.service=false although the packaged service starts.
// Embedded ASS and TX3G tracks must stay selectable there (#2455).
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.document = { createElement: () => ({}) };
globalThis.__NUVIO_PLATFORM__ = "tizen";
let platformVersion = "7.0";
globalThis.tizen = {
  systeminfo: {
    getCapability: (name) => (name.includes("platform.version") ? platformVersion : false)
  }
};

const { getEmbeddedSubtitleSupportState } =
  await import("../js/ui/screens/player/playerScreenHelpers-04-format-subtitle-codec-label.js");
const { TizenCapabilities, resetTizenCapabilitiesCache } =
  await import("../js/platform/tizen/tizenCapabilities.js");

const supported = (track) => getEmbeddedSubtitleSupportState(track).supported;

test("web.service=false does not disable embedded ASS or TX3G tracks", () => {
  resetTizenCapabilitiesCache();
  assert.equal(TizenCapabilities.get().webServiceSupported, false);
  assert.equal(supported({ codec: "S_TEXT/ASS" }), true);
  assert.equal(supported({ codec: "tx3g" }), true);
  assert.equal(supported({ codec: "S_TEXT/ASS", supported: false }), false);
});

test("a package without the service and Tizen 3 keep the tracks disabled", () => {
  globalThis.__NUVIO_TIZEN_ENGINEFS_SERVICE_ENABLED__ = false;
  resetTizenCapabilitiesCache();
  assert.equal(supported({ codec: "S_TEXT/ASS" }), false);
  delete globalThis.__NUVIO_TIZEN_ENGINEFS_SERVICE_ENABLED__;
  platformVersion = "3.0";
  resetTizenCapabilitiesCache();
  assert.equal(supported({ codec: "S_TEXT/ASS" }), false);
});
