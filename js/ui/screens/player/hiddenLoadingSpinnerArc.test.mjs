import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("hidden player and trailer loading spinners pause the arc animation without dropping to a full ring", async () => {
  const [css06, css30, css40, css44, css59] = await Promise.all([
    readFile(new URL("../../../../css/components-06.css", import.meta.url), "utf8"),
    readFile(new URL("../../../../css/components-30.css", import.meta.url), "utf8"),
    readFile(new URL("../../../../css/components-40.css", import.meta.url), "utf8"),
    readFile(new URL("../../../../css/components-44.css", import.meta.url), "utf8"),
    readFile(new URL("../../../../css/components-59.css", import.meta.url), "utf8")
  ]);

  assert.match(
    css06,
    /\.nuvio-loading-indicator-arc\s*\{[^}]*animation:\s*nuvioLoadingIndicatorArc\s+2000ms\s+linear\s+infinite;/
  );
  assert.match(
    css30,
    /\.player-loading-spinner\.hidden\s+\.nuvio-loading-indicator-arc,\s*\.player-loading-overlay\.hidden\s+\.nuvio-loading-indicator-arc,\s*\.player-loading-spinner\.hidden\s+\.has-loader-sprite::before\s*\{[^}]*animation-play-state:\s*paused;/
  );
  // Like Android: a fade would freeze half way when the page blocks after a seek.
  assert.match(css30, /\.player-loading-spinner\s*\{[^}]*transition:\s*none;/);
  assert.match(
    css40,
    /\.detail-trailer-ready\s+\.detail-trailer-loading-spinner\s+\.nuvio-loading-indicator-arc\s*\{[^}]*animation:\s*none;/
  );
  assert.match(
    css59,
    /#playerUiRoot\.post-play-visible\s+\.player-loading-overlay\s+\.nuvio-loading-indicator-arc,\s*#playerUiRoot\.post-play-visible\s+\.player-loading-spinner\s+\.nuvio-loading-indicator-arc\s*\{[^}]*animation:\s*none;/
  );
  assert.match(
    css44,
    /\.performance-constrained\s+\.player-loading-spinner\.hidden\s+\.nuvio-loading-indicator-arc,\s*\.performance-constrained\s+\.player-loading-overlay\.hidden\s+\.nuvio-loading-indicator-arc\s*\{[^}]*animation-play-state:\s*paused\s*!important;/
  );
  assert.match(
    css44,
    /\.performance-constrained[\s\S]*\.detail-trailer-ready[\s\S]*\.detail-trailer-loading-spinner[\s\S]*\.nuvio-loading-indicator-arc/
  );
  assert.match(
    css44,
    /\.performance-constrained[\s\S]*#playerUiRoot\.post-play-visible[\s\S]*\.player-loading-spinner[\s\S]*\.nuvio-loading-indicator-arc/
  );
});
