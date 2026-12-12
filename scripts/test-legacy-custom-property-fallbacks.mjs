import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import legacyCustomPropertyFallbacks from "./legacyCustomPropertyFallbacks.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Chromium 38 (webOS 3.x) has no custom properties: a declaration that uses
// var() is dropped. postcss-custom-properties only resolves :root values, so
// variables defined on components (or set from JavaScript) left Home cards
// 8 px tall and the player focus ring without colour on an LG webOS 3.9 TV.
async function run(css) {
  const result = await postcss([legacyCustomPropertyFallbacks()]).process(css, {
    from: undefined
  });
  return result.css.replace(/\s+/g, " ").trim();
}

test("a var() defined on the same or a related rule gets a static twin before it", async () => {
  const css = await run(`
    .player { --ring: #fff; }
    .player .button { outline-color: var(--ring); }
    .card { --gap: 12px; margin: var(--gap) 0; }
  `);
  assert.match(css, /\.player \.button \{ outline-color: #fff; outline-color: var\(--ring\); \}/);
  assert.match(css, /margin: 12px 0; margin: var\(--gap\) 0;/);
});

test("declarations that already have a static twin are left alone", async () => {
  const css = await run(`
    :root { --c: red; }
    .a { color: red; color: var(--c); }
  `);
  assert.equal((css.match(/color: red/g) || []).length, 1);
});

test("definitions on other ancestors are scoped to engines without custom properties", async () => {
  const css = await run(`
    .shell { --w: 200px; }
    .shell.compact { --w: 100px; }
    .shell .card { width: var(--w); }
  `);
  assert.match(css, /\.shell \.card \{ width: 200px; width: var\(--w\); \}/);
  assert.match(
    css,
    /@supports not \(--nuvio-legacy-probe: 0\) \{ \.shell\.compact \.card \{ width: 100px; \} \}/
  );
});

test("a var() fallback is used when no definition exists, and unknown vars stay untouched", async () => {
  const css = await run(`
    .a { padding: var(--missing, 4px); }
    .b { color: var(--unknown); }
  `);
  assert.match(css, /padding: 4px; padding: var\(--missing, 4px\);/);
  assert.match(css, /\.b \{ color: var\(--unknown\); \}/);
});

test("the built stylesheet sizes Home poster cards without custom properties", async () => {
  const bundle = await readFile(path.join(rootDir, "dist", "css", "bundle.css"), "utf8");
  const root = postcss.parse(bundle);
  let frameHeights = 0;
  let missing = 0;
  root.walkDecls((decl) => {
    if (decl.prop.startsWith("--") || !decl.value.includes("var(--")) return;
    const previous = decl.prev();
    const hasTwin =
      previous?.type === "decl" && previous.prop === decl.prop && !previous.value.includes("var(");
    if (!hasTwin) missing++;
    if (
      hasTwin &&
      decl.prop === "height" &&
      /home-poster-frame/.test(decl.parent.selector) &&
      /\d+px/.test(previous.value)
    ) {
      frameHeights++;
    }
  });
  assert.ok(frameHeights > 0, "Home poster frames need a static legacy height");
  assert.ok(missing < 60, `${missing} var() declarations have no static fallback`);
});
