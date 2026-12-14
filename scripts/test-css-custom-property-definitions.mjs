import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function listFiles(dir, extension) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full, extension);
    return entry.name.endsWith(extension) ? [full] : [];
  });
}

const cssSource = listFiles(path.join(root, "css"), ".css")
  .map((file) => readFileSync(file, "utf8"))
  .join("\n")
  .replace(/\/\*[\s\S]*?\*\//g, "");
const jsSource = listFiles(path.join(root, "js"), ".js")
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");

// A variable is defined by a CSS declaration or by name in the app code, which
// sets it at runtime (themeManager, ASS subtitles, ambient mode, poster sizes).
function isDefined(name) {
  // assjs writes --ass-* on each dialogue element.
  if (name.startsWith("--ass-")) return true;
  if (new RegExp(`${name}\\s*:`).test(cssSource)) return true;
  return new RegExp(`["'\`]${name}["'\`]`).test(jsSource);
}

test("every CSS custom property used without a fallback is defined", () => {
  const used = new Set();
  for (const match of cssSource.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) used.add(match[1]);
  const undefinedNames = [...used].filter((name) => !isDefined(name)).sort();
  // An undefined var() drops the declaration: text falls back to the inherited
  // or UA color, and Chromium 38 legacy fallbacks have nothing to resolve.
  assert.deepEqual(undefinedNames, []);
});
