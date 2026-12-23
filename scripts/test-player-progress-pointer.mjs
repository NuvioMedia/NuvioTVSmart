import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The player UI root ignores the pointer; every interactive part has to opt back in.
// The progress bar did not, so on webOS the Magic Remote hit the <video> instead of the
// bar and the click-to-seek path (seekProgressFromPointer) was unreachable.
const css29 = readFileSync(new URL("../css/components-29.css", import.meta.url), "utf8");
const css31 = readFileSync(new URL("../css/components-31.css", import.meta.url), "utf8");

function ruleBody(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : null;
}

const rootBody = ruleBody(css29, ".player-ui-root");
assert.ok(rootBody, "components-29.css defines .player-ui-root");
assert.match(rootBody, /pointer-events:\s*none/, ".player-ui-root ignores the pointer");

const shellBody = ruleBody(css31, ".player-progress-shell");
assert.ok(shellBody, "components-31.css defines .player-progress-shell");
assert.doesNotMatch(
  shellBody,
  /pointer-events:\s*auto/,
  "the hidden bar stays transparent to the pointer"
);

const visibleShellBody = ruleBody(
  css31,
  ".player-controls-overlay:not(.hidden):not(.pause-overlay-active) .player-progress-shell"
);
assert.ok(visibleShellBody, "components-31.css defines the visible progress bar opt-in");
assert.match(
  visibleShellBody,
  /pointer-events:\s*auto/,
  ".player-progress-shell opts back in to pointer events while the controls are visible"
);

// The track dialogs, the subtitle sync panel (#2421) and the party panel (#2430) follow the same rule.
for (const [file, selector] of [
  ["components-34.css", ".player-modal"],
  ["components-69.css", ".player-subtitle-sync-panel"],
  ["components-62.css", ".player-party-scrim"],
  ["components-62.css", ".player-party-panel"]
]) {
  const body = ruleBody(readFileSync(new URL(`../css/${file}`, import.meta.url), "utf8"), selector);
  assert.ok(body, `${file} defines ${selector}`);
  assert.match(body, /pointer-events:\s*auto/, `${selector} opts back in to pointer events`);
}

console.log("player pointer test passed");
