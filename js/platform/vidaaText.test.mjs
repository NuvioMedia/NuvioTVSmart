import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { Platform } = await import("./index.js");
const { readableVidaaText } = await import("./vidaa/vidaaText.js");

test("letters missing from the TV font are replaced, icons are kept", (t) => {
  t.after(() => {
    delete globalThis.__NUVIO_PLATFORM__;
    Platform.current = null;
  });
  globalThis.__NUVIO_PLATFORM__ = "vidaa";
  Platform.current = null;
  assert.equal(readableVidaaText("\u{1D5D4}\u{1D5D5} \u1d00\u1d04"), "AB ac");
  assert.equal(readableVidaaText("\u{1F172}\u{1F130}\u{24B7} \u{2124}\u{1D43}"), "CAB Za");
  assert.equal(
    readableVidaaText("DTS\u2122 21\u2103 \u00e9\u0130"),
    "DTS\u2122 21\u2103 \u00e9\u0130"
  );
  assert.equal(
    readableVidaaText("\u{1F3A5} 4K \u{1F1EB}\u{1F1F7}"),
    "\u{1F3A5} 4K \u{1F1EB}\u{1F1F7}"
  );
});

test("other platforms keep the original text", () => {
  globalThis.__NUVIO_PLATFORM__ = "browser";
  Platform.current = null;
  assert.equal(readableVidaaText("\u1d00"), "\u1d00");
});
