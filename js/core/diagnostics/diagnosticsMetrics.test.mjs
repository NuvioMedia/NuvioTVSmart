import assert from "node:assert/strict";
import { test } from "node:test";

import { estimateDecodedImageBytes, formatMegabytes } from "./diagnosticsMetrics.js";

test("counts only complete images at four bytes per pixel", () => {
  const images = [
    { complete: true, naturalWidth: 100, naturalHeight: 50 },
    { complete: false, naturalWidth: 100, naturalHeight: 50 },
    { complete: true, naturalWidth: 0, naturalHeight: 50 },
    { complete: true, naturalWidth: 10, naturalHeight: 10 }
  ];
  assert.equal(estimateDecodedImageBytes(images), 100 * 50 * 4 + 10 * 10 * 4);
  assert.equal(estimateDecodedImageBytes(null), 0);
  assert.equal(estimateDecodedImageBytes([]), 0);
});

test("formats bytes as megabytes with one decimal", () => {
  assert.equal(formatMegabytes(1024 * 1024), "1.0");
  assert.equal(formatMegabytes(0), "0.0");
  assert.equal(formatMegabytes(undefined), "0.0");
});
