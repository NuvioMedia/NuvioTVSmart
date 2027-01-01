import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The constrained profile must keep motion cheap without creating work of its
// own: no all-property transitions, no route shells parked on a compositor
// layer after the fade, and no promoted layers on JS-scrolled Home rows.

const read = (name) => readFileSync(new URL(`../css/${name}`, import.meta.url), "utf8");

function rules(css) {
  const output = [];
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const matcher = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = matcher.exec(source))) {
    output.push({
      selectors: match[1]
        .split(",")
        .map((selector) => selector.replace(/\s+/g, " ").trim())
        .filter(Boolean),
      body: match[2]
    });
  }
  return output;
}

const findRule = (cssRules, selector) =>
  cssRules.find((rule) => rule.selectors.includes(selector)) || null;

const components44 = rules(read("components-44.css"));
const universal = findRule(components44, ".performance-constrained *");
assert.ok(universal, "components-44 keeps the constrained runtime rule");
assert.doesNotMatch(
  universal.body,
  /transition-(?:property|duration|delay)/,
  "the universal constrained rule must not create transitions on every element"
);

const focusRule = findRule(components44, ".performance-constrained .focusable");
assert.ok(focusRule, "constrained focus feedback keeps its 140 ms clamp");
const focusProperties = focusRule.body.match(/transition-property\s*:\s*([^;]+);/)?.[1] || "";
const focusPropertyList = focusProperties
  .replace(/!important/g, "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
assert.ok(!focusPropertyList.includes("all"), "focus transitions list properties explicitly");
for (const property of ["transform", "opacity", "background-color", "border-color", "box-shadow"]) {
  assert.ok(focusPropertyList.includes(property), `the focus transition list keeps ${property}`);
}
assert.match(focusRule.body, /transition-duration:\s*140ms\s*!important;/);

const streamCards = findRule(components44, ".performance-constrained .stream-route-card.focusable");
assert.ok(streamCards, "stream cards opt out of the focus transition");
assert.match(streamCards.body, /transition:\s*none\s*!important;/);

const components18 = rules(read("components-18.css"));
const legacyNav = findRule(components18, ".home-sidebar.performance-constrained .home-nav-item");
assert.ok(legacyNav, "the legacy sidebar keeps its instant nav items");
assert.match(legacyNav.body, /transition:\s*none\s*!important;/);

const components60 = rules(read("components-60.css"));
const posterShimmerFreeze = components60.find((rule) =>
  rule.selectors.includes(
    ".performance-constrained .home-poster-card-loading .home-poster-frame::before"
  )
);
assert.ok(
  posterShimmerFreeze,
  "constrained runtimes freeze the poster frame pseudo-element shimmer"
);
assert.match(posterShimmerFreeze.body, /animation:\s*none\s*!important;/);
assert.ok(
  posterShimmerFreeze.selectors.includes(".performance-constrained .home-poster-skeleton-line"),
  "constrained runtimes freeze the skeleton lines"
);

const fade = components60.find((rule) =>
  rule.selectors.some((selector) => selector.endsWith(".tizen-fade-enter"))
);
assert.ok(fade, "the Tizen route fade is still defined");
assert.doesNotMatch(fade.body, /will-change/, "the fade must not park the shell on a layer");
assert.doesNotMatch(
  fade.body,
  /\b(?:both|forwards)\b/,
  "the fade must not forward-fill and keep the shell promoted"
);
assert.match(fade.body, /animation:\s*tizenFadeEnter\s+150ms\s+ease-out\s+backwards;/);

const components49 = rules(read("components-49.css"));
const trackReset = findRule(
  components49,
  ".performance-constrained .home-screen-shell .home-track"
);
assert.ok(trackReset, "constrained Home tracks reset every layout, not only modern");
assert.doesNotMatch(trackReset.body, /transform:\s*translateZ/);
assert.match(trackReset.body, /transform:\s*none;/);
assert.match(trackReset.body, /overflow-x:\s*hidden;/);
assert.match(trackReset.body, /overflow-y:\s*hidden;/);
assert.ok(
  !components49.some((rule) =>
    rule.selectors.some(
      (selector) =>
        selector.startsWith(".performance-constrained") &&
        selector.includes(".home-layout-modern .home-track")
    )
  ),
  "the constrained track reset must not stay scoped to the modern layout"
);

const components45 = rules(read("components-45.css"));
const logoFilterReset = findRule(
  components45,
  ".performance-constrained .home-screen-shell .home-poster-landscape-logo"
);
assert.ok(
  logoFilterReset,
  "constrained runtimes clear the drop-shadow filter on landscape fallback logos"
);
assert.match(logoFilterReset.body, /filter:\s*none\s*!important;/);
