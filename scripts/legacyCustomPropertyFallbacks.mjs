// PostCSS plugin: static fallbacks for custom properties on engines without
// them (Chromium < 49, webOS 3.x). postcss-custom-properties only resolves
// variables declared on :root; this covers variables declared on components.
//
// For each `prop: ...var(--x)...` declaration without a static twin, insert a
// resolved copy right before it. Engines with custom properties keep using
// the var() declaration that follows, so their result does not change.
//
// The definition is picked in this order: the same rule, a rule sharing a
// class or id with the using rule, :root/html/body, the var() fallback, then
// the first definition in the stylesheet. Other definitions on ancestors are
// emitted as `ancestor using-selector` rules inside
// `@supports not (--nuvio-legacy-probe: 0)`, which only engines without
// custom properties apply. Per-element values set from JavaScript cannot be
// known here: those need a default definition in the stylesheet.

const ROOT_SELECTOR = /^(?::root|html|body)$/i;
const VAR_PATTERN = /var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/;
const LEGACY_ONLY_CONDITION = "not (--nuvio-legacy-probe: 0)";

function selectorTokens(selector) {
  return new Set(String(selector).match(/[.#][\w-]+/g) || []);
}

function sharesToken(tokensA, tokensB) {
  for (const token of tokensA) {
    if (tokensB.has(token)) return true;
  }
  return false;
}

function hasStaticTwin(decl) {
  const previous = decl.prev();
  return (
    previous?.type === "decl" && previous.prop === decl.prop && !previous.value.includes("var(")
  );
}

// `.shell.compact` + `.shell .card` -> `.shell.compact .card` when the using
// selector starts with a compound the ancestor already covers; otherwise
// `.ancestor .using`.
function scopeSelector(ancestor, own) {
  const ancestorText = ancestor.trim();
  const ownText = own.trim();
  if (!/\s/.test(ancestorText) && !/[>+~]/.test(ownText)) {
    const [first, ...rest] = ownText.split(/\s+/);
    const firstTokens = selectorTokens(first);
    const ancestorTokens = selectorTokens(ancestorText);
    const covered =
      firstTokens.size > 0 &&
      /^[.#][\w.#-]*$/.test(first) &&
      [...firstTokens].every((token) => ancestorTokens.has(token));
    if (covered && rest.length) return `${ancestorText} ${rest.join(" ")}`;
  }
  return `${ancestorText} ${ownText}`;
}

export default function legacyCustomPropertyFallbacks() {
  return {
    postcssPlugin: "nuvio-legacy-custom-property-fallbacks",
    OnceExit(root, { AtRule }) {
      const definitions = new Map();
      root.walkDecls(/^--/, (decl) => {
        const rule = decl.parent;
        if (rule?.type !== "rule") return;
        if (!definitions.has(decl.prop)) definitions.set(decl.prop, []);
        definitions.get(decl.prop).push({
          rule,
          tokens: selectorTokens(rule.selector),
          value: decl.value.trim(),
          isRoot: rule.selectors.some((selector) => ROOT_SELECTOR.test(selector.trim()))
        });
      });

      function pickDefinition(name, rule, hasFallback) {
        const candidates = definitions.get(name);
        if (!candidates?.length) return null;
        const sameRule = candidates.filter((entry) => entry.rule === rule);
        if (sameRule.length) return sameRule[sameRule.length - 1];
        const tokens = rule ? selectorTokens(rule.selector) : new Set();
        const related = candidates.find(
          (entry) => !entry.isRoot && sharesToken(entry.tokens, tokens)
        );
        if (related) return related;
        const rootDefinition = candidates.find((entry) => entry.isRoot);
        if (rootDefinition) return rootDefinition;
        return hasFallback ? null : candidates[0];
      }

      function resolve(value, rule, override = null, depth = 0) {
        if (depth > 12) return null;
        let output = value;
        for (let guard = 0; VAR_PATTERN.test(output); guard++) {
          if (guard > 50) return null;
          const [whole, name, fallback] = output.match(VAR_PATTERN);
          const definition =
            override?.name === name
              ? override.entry
              : pickDefinition(name, rule, fallback !== undefined);
          let replacement = definition
            ? resolve(definition.value, definition.rule, null, depth + 1)
            : null;
          if (replacement === null && fallback !== undefined) {
            replacement = resolve(fallback.trim(), rule, null, depth + 1);
          }
          if (replacement === null) return null;
          output = output.replace(whole, replacement);
        }
        return output;
      }

      const scopedBlocks = [];
      root.walkDecls((decl) => {
        if (decl.prop.startsWith("--") || !decl.value.includes("var(") || hasStaticTwin(decl)) {
          return;
        }
        const rule = decl.parent?.type === "rule" ? decl.parent : null;
        const value = resolve(decl.value, rule);
        if (value === null || !value.trim()) return;
        decl.cloneBefore({ value, important: decl.important });
        if (!rule) return;

        const names = new Set(
          (decl.value.match(/var\(\s*--[\w-]+/g) || []).map((m) => m.slice(4).trim())
        );
        const scopedRules = [];
        for (const name of names) {
          const chosen = pickDefinition(name, rule, true);
          if (chosen?.rule === rule) continue;
          for (const entry of definitions.get(name) || []) {
            if (entry === chosen || entry.isRoot || entry.rule === rule) continue;
            const scopedValue = resolve(decl.value, rule, { name, entry });
            if (scopedValue === null || scopedValue === value) continue;
            const selectors = [];
            for (const ancestor of entry.rule.selectors) {
              if (ancestor.includes("::") || ancestor.includes(":has(")) continue;
              for (const own of rule.selectors) selectors.push(scopeSelector(ancestor, own));
            }
            if (!selectors.length) continue;
            const scopedRule = rule.clone({ selectors, nodes: [] });
            scopedRule.append({ prop: decl.prop, value: scopedValue, important: decl.important });
            scopedRules.push(scopedRule);
          }
        }
        if (scopedRules.length) scopedBlocks.push({ after: rule, rules: scopedRules });
      });

      // Insert after the walk so the new rules are not visited again.
      for (const { after, rules } of scopedBlocks.reverse()) {
        const block = new AtRule({ name: "supports", params: LEGACY_ONLY_CONDITION });
        rules.forEach((scopedRule) => block.append(scopedRule));
        after.after(block);
      }
    }
  };
}

legacyCustomPropertyFallbacks.postcss = true;
