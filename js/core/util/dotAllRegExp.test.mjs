import assert from "node:assert/strict";
import test from "node:test";
import { createRegExp, expandDotAll } from "./dotAllRegExp.js";

test("a rewritten pattern matches the same text as the s flag", () => {
  const sources = [
    "a.b",
    "^(?=.*4k)(?!.*remux).*$",
    "a\\.b",
    "a\\\\.b",
    "[.]b",
    "[^.\\]]b.",
    "[\\]].",
    "(a.)+?b"
  ];
  const texts = [
    "a\nb",
    "a.b",
    "a\\\nb",
    "4k\nweb",
    "4k\nremux",
    ".b",
    "xb\n",
    "]\n",
    "a\na\nb",
    ""
  ];
  for (const source of sources) {
    for (const text of texts) {
      assert.deepEqual(
        new RegExp(expandDotAll(source), "i").exec(text)?.slice(),
        new RegExp(source, "is").exec(text)?.slice(),
        `${source} on ${JSON.stringify(text)}`
      );
    }
  }
});

test("engines without the s flag still match across lines", async () => {
  const NativeRegExp = globalThis.RegExp;
  globalThis.RegExp = function RegExp(source, flags) {
    if (String(flags || "").includes("s")) throw new SyntaxError("Invalid flags");
    return new NativeRegExp(source, flags);
  };
  try {
    const old = await import("./dotAllRegExp.js?chromium56");
    assert.equal(old.createRegExp("4k.*web", "is").test("4K\nWEB"), true);
    assert.equal(old.createRegExp("4k.*web", "i").test("4K\nWEB"), false);
  } finally {
    globalThis.RegExp = NativeRegExp;
  }
  assert.equal(createRegExp("4k.*web", "is").test("4K\nWEB"), true);
});
