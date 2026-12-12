import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";
import postcss from "postcss";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("dist ships a modern and an ES5 application bundle", async () => {
  const [modern, legacy] = await Promise.all([
    readFile(path.join(rootDir, "dist", "app.bundle.js"), "utf8"),
    readFile(path.join(rootDir, "dist", "app.bundle.legacy.js"), "utf8")
  ]);

  assert.ok(modern.length > 0);
  assert.ok(legacy.length > 0);
  // Chromium 38 has no fetch; only the legacy bundle carries the polyfill.
  assert.match(legacy, /Network request failed/);
  assert.doesNotMatch(modern, /Network request failed/);
  // esbuild refuses to lower const/class/async to ES5; a successful transform
  // proves the legacy output contains no syntax the old engines cannot parse.
  await transform(legacy, { loader: "js", target: "es5" });

  const [modernCoreJs, legacyCoreJs] = await Promise.all([
    readFile(path.join(rootDir, "dist", "core-js.bundle.js"), "utf8"),
    readFile(path.join(rootDir, "dist", "core-js.legacy.bundle.js"), "utf8")
  ]);
  assert.ok(modernCoreJs.length > 0);
  assert.ok(legacyCoreJs.length > 0);
  // core-js treats Chromium 38's Symbol as broken, so its es.json.parse runs a
  // JavaScript parser on every call (~2.4 s for one translation file on a
  // webOS 3 TV, against ~20 ms native). The legacy bundle keeps native JSON.parse.
  assert.doesNotMatch(legacyCoreJs, /Unterminated object at: /);
});

test("dist index asks the boot guard for the matching bundles", async () => {
  const index = await readFile(path.join(rootDir, "dist", "index.html"), "utf8");
  assert.match(index, /writeCoreJsScript\(/);
  assert.match(index, /writeAppBundleScript\(/);
  assert.doesNotMatch(index, /src="app\.bundle\.js/);
  assert.doesNotMatch(index, /src="core-js\.bundle\.js/);
});

test("legacy CSS emits static custom-property fallbacks and a grid fallback", async () => {
  const css = await readFile(path.join(rootDir, "dist", "css", "bundle.css"), "utf8");
  const root = postcss.parse(css, { from: "dist/css/bundle.css" });

  let hasCustomPropertyFallback = false;
  root.walkDecls((decl) => {
    if (hasCustomPropertyFallback || !decl.value.includes("var(--bg-color)")) {
      return;
    }
    const previous = decl.prev();
    hasCustomPropertyFallback =
      previous?.type === "decl" && previous.prop === decl.prop && !previous.value.includes("var(");
  });
  assert.equal(hasCustomPropertyFallback, true);
  assert.match(css, /padding-left:96px;padding-right:48px;padding-inline:96px 48px/);
  assert.match(css, /html\.no-css-grid[^{]*\{[^}]*display:\s*flex/);
});
