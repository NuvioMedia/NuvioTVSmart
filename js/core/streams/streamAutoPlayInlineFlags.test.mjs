import assert from "node:assert/strict";
import test from "node:test";
import { compileAutoPlayRegex, isRegexSelectionConfigured } from "./streamAutoPlaySelector.js";

test("Android inline regex flags compile like Kotlin's (?is)", () => {
  const regex = compileAutoPlayRegex(
    "(?is)^(?!.*\\b(hdr|hdr10|dv|dolby|vision|hevc|remux|2160p)\\b).+$"
  );
  assert.equal(regex.flags, "is");
  assert.ok(regex.test("Movie 1080p x264\nTorrentio"));
  assert.ok(!regex.test("Movie 2160p\nHDR"));
  assert.ok(isRegexSelectionConfigured("(?is)^(?!.*\\bcam\\b).+$"));
  assert.ok(!isRegexSelectionConfigured("(unclosed"));
});
