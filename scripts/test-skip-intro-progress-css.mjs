import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const cssDir = new URL("../css/", import.meta.url);

test("the skip button countdown is never promoted out of the rounded clip (#2557)", async () => {
  const names = (await readdir(cssDir)).filter((name) => name.endsWith(".css"));
  const css = (
    await Promise.all(names.map((name) => readFile(new URL(name, cssDir), "utf8")))
  ).join("\n");
  const rules = css.split("}").filter((rule) => rule.includes(".player-skip-intro-progress"));
  assert.ok(rules.length > 0);
  for (const rule of rules) {
    assert.doesNotMatch(rule, /will-change\s*:|translateZ|translate3d|backface-visibility/);
  }
});
