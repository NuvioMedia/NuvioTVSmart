import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bundleCss = await readFile(path.join(rootDir, "dist", "css", "bundle.css"), "utf8");

function ruleBody(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`${escaped}\\{([^}]*)\\}`).exec(bundleCss);
  assert.ok(match, `expected ${selector} in dist/css/bundle.css`);
  return match[1];
}

test("gap rules keep legacy grid-gap aliases for Tizen 5 Chromium 63", () => {
  for (const [selector, alias, modern] of [
    [".settings-workspace", "grid-gap:32px", "gap:32px"],
    [".settings-layout-grid", "grid-gap:24px", "gap:24px"],
    [".qr-layout", "grid-gap:36px", "gap:36px"],
    [".player-dialog-item", "grid-column-gap:12px", "column-gap:12px"],
    [".player-dialog-style-item", "grid-column-gap:14px", "column-gap:14px"]
  ]) {
    const body = ruleBody(selector);
    assert.ok(body.includes(alias), `${selector} must emit ${alias}`);
    assert.ok(body.includes(modern), `${selector} must keep ${modern}`);
    assert.ok(body.indexOf(alias) < body.indexOf(modern), `${alias} must precede ${modern}`);
  }
});
