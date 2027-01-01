import test from "node:test";
import assert from "node:assert/strict";
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { formatHtmlSubtitleFontSize: size } =
  await import("./playerScreenHelpers-09-format-bytes.js");
test("subtitle font size follows HD, Full HD and UHD viewport changes", () => {
  for (const [width, height, expected] of [
    [1280, 720, 32],
    [1920, 1080, 48],
    [3840, 2160, 95],
    [1280, 960, 32]
  ]) {
    Object.assign(globalThis, { innerWidth: width, innerHeight: height });
    assert.equal(size(100), expected + "px");
    assert.equal(size(400), size(200));
  }
});
