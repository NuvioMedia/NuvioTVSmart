import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("dist/css/bundle.css emits compound html.no-flex-gap.no-css-grid selectors instead of descendant html", async () => {
  const bundleCss = await readFile(path.join(rootDir, "dist", "css", "bundle.css"), "utf8");
  assert.doesNotMatch(
    bundleCss,
    /html\.no-flex-gap\s+html\b/,
    "flexGapFallbackPlugin must not nest html inside html.no-flex-gap"
  );
  assert.match(
    bundleCss,
    /html\.no-flex-gap\.no-css-grid\b/,
    "combined no-css-grid + no-flex-gap fallbacks must use compound html selectors"
  );
});

test("the episode row without flex gap is spaced once, by the same value as flex gap", async () => {
  const css = await readFile(path.join(rootDir, "dist", "css", "bundle.css"), "utf8");
  assert.doesNotMatch(css, /\.series-episode-track>\*\{margin-right/);
  assert.match(
    css,
    /html\.no-flex-gap \.series-episode-track>\*\+\*[^{}]*\{margin-left:32px;margin-left:var\(--episode-track-gap\)\}/
  );
  assert.match(
    css,
    /html\.no-flex-gap \.series-episode-track\.is-virtualized>\*\+\*\{margin-left:0\}/
  );
});

test("server library rows wrap with a complete no-flex-gap fallback", async () => {
  const css = await readFile(path.join(rootDir, "dist", "css", "bundle.css"), "utf8");
  assert.match(css, /\.library-view-mode-row\.library-server-libraries\{[^}]*flex-wrap:wrap/);
  assert.match(
    css,
    /\.no-flex-gap \.library-view-mode-row\.library-server-libraries>\*\+\*\{[^}]*margin-left:0/
  );
  assert.match(
    css,
    /\.no-flex-gap \.library-view-mode-row\.library-server-libraries>\*\{[^}]*margin-right:16px;margin-bottom:16px/
  );
});
