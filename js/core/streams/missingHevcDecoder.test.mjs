import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { needsMissingHevcDecoder } from "./missingHevcDecoder.js";
import { selectAutoPlayStream } from "./streamAutoPlaySelector.js";

afterEach(() => {
  delete globalThis.__NUVIO_VEGA_HEVC__;
});

const hevc = {
  addonName: "A",
  name: "2160p",
  description: "Movie.2019.2160p.BluRay.Remux.DV.HDR.HEVC.mkv",
  url: "https://example.test/hevc.mkv"
};
const avc = {
  addonName: "A",
  name: "1080p",
  description: "Movie.2019.1080p.WEB-DL.H.264.mkv",
  url: "https://example.test/avc.mkv"
};

test("only a device that reports no HEVC decoder rejects HEVC", () => {
  assert.equal(needsMissingHevcDecoder(hevc), false);
  globalThis.__NUVIO_VEGA_HEVC__ = true;
  assert.equal(needsMissingHevcDecoder(hevc), false);
  globalThis.__NUVIO_VEGA_HEVC__ = false;
  assert.equal(needsMissingHevcDecoder(hevc), true);
  assert.equal(needsMissingHevcDecoder(avc), false);
});

test("HDR releases without a codec count as HEVC, other codecs do not", () => {
  globalThis.__NUVIO_VEGA_HEVC__ = false;
  assert.equal(needsMissingHevcDecoder({ name: "Movie 2160p HDR10 WEB-DL" }), true);
  assert.equal(needsMissingHevcDecoder({ name: "Movie 2160p HDR AV1" }), false);
  assert.equal(needsMissingHevcDecoder({ name: "Movie 1080p WEB-DL" }), false);
  assert.equal(needsMissingHevcDecoder(null), false);
});

test("auto-play skips to the first source the device can decode", () => {
  globalThis.__NUVIO_VEGA_HEVC__ = false;
  assert.equal(selectAutoPlayStream([hevc, avc], { mode: "FIRST_STREAM" }), avc);
  assert.equal(selectAutoPlayStream([hevc], { mode: "FIRST_STREAM" }), null);
});
