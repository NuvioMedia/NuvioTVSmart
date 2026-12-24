import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css52 = readFileSync(new URL("../css/components-52.css", import.meta.url), "utf8");

function parseRules(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("}")
    .map((chunk) => {
      const idx = chunk.indexOf("{");
      if (idx === -1) return null;
      return {
        selector: chunk.slice(0, idx).replace(/\s+/g, " ").trim(),
        body: chunk
          .slice(idx + 1)
          .replace(/\s+/g, " ")
          .trim()
      };
    })
    .filter(Boolean);
}

const rules = parseRules(css52);

function findRule(selector) {
  const index = rules.findIndex((r) => r.selector === selector);
  return { index, rule: index === -1 ? null : rules[index] };
}

test("detail trailer background keeps details visible", () => {
  // Generic autoplay/manual hide rules that background mode must override.
  const genericHeroIndex = rules.findIndex(
    (r) => r.selector === ".detail-trailer-active .detail-hero-body"
  );
  assert.notEqual(genericHeroIndex, -1, "generic .detail-trailer-active .detail-hero-body rule exists");

  const heroBody = findRule(".series-detail-shell.detail-trailer-background .detail-hero-body");
  assert.ok(heroBody.rule, "background mode has a .detail-hero-body rule");
  assert.ok(
    heroBody.index > genericHeroIndex,
    "background .detail-hero-body rule comes after the generic hide rule"
  );
  for (const decl of [
    /max-height:\s*1100px/,
    /opacity:\s*1(?![\d.])/,
    /visibility:\s*visible/,
    /pointer-events:\s*auto/,
    /padding:\s*8px\s+24px\s+0/,
    /margin:\s*-8px\s+-24px\s+0/,
    /transition:\s*none/
  ]) {
    assert.match(heroBody.rule.body, decl, `background hero body declares ${decl}`);
  }

  const spinner = findRule(".series-detail-shell.detail-trailer-background .detail-trailer-loading-spinner");
  assert.ok(spinner.rule, "background mode has a loading spinner rule");
  assert.match(spinner.rule.body, /display:\s*none/, "background mode hides the loading spinner");

  const backdrop = findRule(
    ".series-detail-shell.detail-trailer-background:not(.detail-trailer-ready):not(.detail-scrolled) .series-detail-backdrop"
  );
  assert.ok(backdrop.rule, "background mode keeps the backdrop until the trailer is ready");
  assert.match(backdrop.rule.body, /opacity:\s*1(?![\d.])/, "backdrop stays opaque while loading");

  const vignette = findRule(
    ".series-detail-shell.detail-trailer-background:not(.detail-scrolled) .series-detail-vignette"
  );
  assert.ok(vignette.rule, "background mode keeps the vignette visible when not scrolled");
  assert.match(vignette.rule.body, /opacity:\s*1(?![\d.])/, "vignette stays opaque");

  const layer = findRule(
    ".series-detail-shell.detail-trailer-background.detail-trailer-ready.detail-scrolled .detail-trailer-layer"
  );
  assert.ok(layer.rule, "background mode dims the trailer layer when scrolled");
  assert.match(layer.rule.body, /opacity:\s*0?\.15(?![\d.])/, "scrolled trailer layer opacity is 0.15");
});
