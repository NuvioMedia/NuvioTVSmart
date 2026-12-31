import { cp, mkdir, readFile, rm, writeFile, readdir } from "node:fs/promises";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { transformAsync } from "@babel/core";
import coreJsCompat from "core-js-compat";
import postcss from "postcss";
import postcssCustomProperties from "postcss-custom-properties";
import legacyCustomPropertyFallbacks from "./legacyCustomPropertyFallbacks.mjs";
import cssnano from "cssnano";
import { buildRtlCss } from "./rtlCss.mjs";
import autoprefixer from "autoprefixer";
import { readAppMetadata, syncVersionFiles } from "./appMetadata.mjs";
import { compatibilityPolicy } from "./compatibilityPolicy.mjs";
import { writeRuntimeEnvScriptFile } from "./envProperties.mjs";
import { buildI18nBundles } from "./buildI18nBundles.mjs";
import { assSubtitleRuntimeSource } from "./assSubtitleRuntime.mjs";
import { buildJassubRuntime } from "./jassubRuntime.mjs";
import {
  ROUTE_CHUNK_DEFINITIONS,
  ROUTE_CHUNK_DESCRIPTOR_MODULE,
  ROUTE_CHUNK_LEGACY_DESCRIPTOR_MODULE,
  buildImportMap,
  collectSharedModuleExportNeeds,
  createSharedModuleExposePlugin,
  createSharedModuleImportPlugin,
  normalizeMetafileInputs,
  toChunkModuleId
} from "./routeChunks.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const requireConfiguredRuntimeEnv = /^(1|true|yes|on)$/i.test(
  String(process.env.NUVIO_REQUIRE_LOCAL_PROPERTIES || "")
);
const debugBundle = /^(1|true|yes|on)$/i.test(String(process.env.NUVIO_DEBUG_BUNDLE || ""));
const legacyViewport = {
  width: 1920,
  height: 1080,
  remPx: 20
};
const rgbVariableFallbacks = {
  "--bg-color-rgb": "13 13 13",
  "--bg-elevated-rgb": "26 26 26",
  "--card-bg-rgb": "34 34 34",
  "--secondary-color-rgb": "245 245 245",
  "--focus-color-rgb": "255 255 255"
};

function splitTopLevelSpaces(value) {
  const parts = [];
  let current = "";
  let depth = 0;

  for (const char of value) {
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth = Math.max(0, depth - 1);
    }

    if (/\s/.test(char) && depth === 0) {
      if (current.trim()) {
        parts.push(current.trim());
        current = "";
      }
      continue;
    }

    current += char;
  }

  if (current.trim()) {
    parts.push(current.trim());
  }

  return parts;
}

function splitFunctionArgs(value) {
  const args = [];
  let current = "";
  let depth = 0;

  for (const char of value) {
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth = Math.max(0, depth - 1);
    }

    if (char === "," && depth === 0) {
      args.push(current.trim());
      current = "";
      continue;
    }

    current += char;
  }

  if (current.trim()) {
    args.push(current.trim());
  }

  return args;
}

function findBalancedMathCall(input) {
  const regex = /\b(min|max|clamp)\(/g;
  const match = regex.exec(input);
  if (!match) {
    return null;
  }
  const fn = match[1];
  const openIdx = match.index + fn.length;
  let depth = 1;
  let i = openIdx + 1;
  for (; i < input.length && depth > 0; i += 1) {
    if (input[i] === "(") depth += 1;
    else if (input[i] === ")") depth -= 1;
  }
  if (depth !== 0) {
    return null;
  }
  return {
    fn,
    start: match.index,
    end: i,
    argsText: input.slice(openIdx + 1, i - 1)
  };
}

function toLegacyLengthValue(value) {
  let result = value.trim();
  let guard = 0;

  while (guard < 64) {
    guard += 1;
    const call = findBalancedMathCall(result);
    if (!call) {
      break;
    }
    const args = splitFunctionArgs(call.argsText).map(toLegacyLengthValue);
    const computed = computeLegacyMathValue(call.fn, args);
    const replacement =
      computed ||
      (call.fn === "clamp"
        ? args[2] || args[1] || args[0]
        : chooseStaticMathFallback(call.fn, args));
    if (!replacement) {
      break;
    }
    result = `${result.slice(0, call.start)}${replacement}${result.slice(call.end)}`;
  }

  return result;
}

function parseLengthToPx(value) {
  const match = String(value || "")
    .trim()
    .match(/^(-?\d*\.?\d+)(px|vw|vh|rem)$/i);
  if (!match) {
    return null;
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(amount)) {
    return null;
  }
  if (unit === "px") {
    return amount;
  }
  if (unit === "vw") {
    return (amount * legacyViewport.width) / 100;
  }
  if (unit === "vh") {
    return (amount * legacyViewport.height) / 100;
  }
  if (unit === "rem") {
    return amount * legacyViewport.remPx;
  }
  return null;
}

function formatPx(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return `${String(rounded)
    .replace(/\.0+$/, "")
    .replace(/(\.\d*?)0+$/, "$1")}px`;
}

function computeLegacyMathValue(fn, args) {
  const values = args.map(parseLengthToPx);
  if (values.some((value) => value === null)) {
    return "";
  }

  if (fn === "min") {
    return formatPx(Math.min(...values));
  }
  if (fn === "max") {
    return formatPx(Math.max(...values));
  }
  if (fn === "clamp") {
    const min = values[0];
    const preferred = values[1] ?? min;
    const max = values[2] ?? preferred;
    return formatPx(Math.max(min, Math.min(max, preferred)));
  }
  return "";
}

function chooseStaticMathFallback(fn, args) {
  const parseable = args
    .map((value) => ({ value, px: parseLengthToPx(value) }))
    .filter((entry) => entry.px !== null);
  if (!parseable.length) {
    return args[args.length - 1] || "";
  }
  if (fn === "max") {
    return parseable.reduce((max, entry) => (entry.px > max.px ? entry : max), parseable[0]).value;
  }
  if (fn === "min") {
    return parseable.reduce((min, entry) => (entry.px < min.px ? entry : min), parseable[0]).value;
  }
  return args[2] || args[1] || args[0] || "";
}

function splitRgbChannels(channels) {
  const parts = String(channels || "")
    .trim()
    .split(/\s+/)
    .map((part) => Number(part));
  if (parts.length < 3 || parts.some((part) => !Number.isFinite(part))) {
    return null;
  }
  return parts.slice(0, 3);
}

function toLegacyColorValue(value) {
  let result = String(value || "");

  result = result.replace(
    /\brgba?\(\s*var\((--[\w-]+)\)\s*\/\s*([^)]+?)\s*\)/g,
    (match, variableName, alpha) => {
      const channels = splitRgbChannels(rgbVariableFallbacks[variableName]);
      if (!channels) {
        return match;
      }
      return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${alpha.trim()})`;
    }
  );

  result = result.replace(
    /\brgba?\(\s*(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s+(-?\d*\.?\d+)\s*\/\s*([^)]+?)\s*\)/g,
    (_match, red, green, blue, alpha) => `rgba(${red}, ${green}, ${blue}, ${alpha.trim()})`
  );

  return result;
}

function insertInsetFallbacks(decl) {
  if (decl.prop.toLowerCase() !== "inset") {
    return;
  }

  const values = splitTopLevelSpaces(decl.value);
  if (!values.length || values.length > 4) {
    return;
  }

  const top = values[0];
  const right = values[1] || top;
  const bottom = values[2] || top;
  const left = values[3] || right;
  const fallbacks = [
    ["top", top],
    ["right", right],
    ["bottom", bottom],
    ["left", left]
  ];

  for (const [prop, value] of fallbacks) {
    decl.cloneBefore({ prop, value });
  }
}

function legacyDeclarationFallbackPlugin(seenSupportsRootBlocks = new Set()) {
  const guardedDeclarations = new WeakSet();
  const lastGuardByRule = new WeakMap();
  return {
    postcssPlugin: "nuvio-legacy-declaration-fallbacks",
    Declaration(decl) {
      if (guardedDeclarations.has(decl)) return;
      insertInsetFallbacks(decl);

      const legacyValue = toLegacyColorValue(toLegacyLengthValue(decl.value));
      if (legacyValue && legacyValue !== decl.value) {
        // Custom properties accept unsupported math as tokens. A later var()
        // substitution then invalidates the consuming property, so duplicate
        // declarations alone cannot provide a legacy fallback.
        if (decl.prop.startsWith("--") && /\b(min|max|clamp)\(/.test(decl.value)) {
          // The stylesheet is concatenated, so keep the shared :root guard once.
          if (decl.parent.selector === ":root") {
            const guardKey = `${decl.prop}|${decl.value}`;
            if (seenSupportsRootBlocks.has(guardKey)) {
              decl.value = legacyValue;
              return;
            }
            seenSupportsRootBlocks.add(guardKey);
          }
          const modernDecl = decl.clone();
          guardedDeclarations.add(modernDecl);
          const modernRule = decl.parent.clone({ nodes: [modernDecl] });
          const guard = postcss.atRule({
            name: "supports",
            params:
              "(width: min(1px, 2px)) and (width: max(1px, 2px)) and (width: clamp(1px, 2px, 3px))"
          });
          guard.append(modernRule);
          const previousGuard = lastGuardByRule.get(decl.parent);
          (previousGuard || decl.parent).after(guard);
          lastGuardByRule.set(decl.parent, guard);
          decl.value = legacyValue;
          return;
        }
        const previous = decl.prev();
        if (
          !previous ||
          previous.type !== "decl" ||
          previous.prop !== decl.prop ||
          previous.value !== legacyValue
        ) {
          decl.cloneBefore({ value: legacyValue });
        }
      }
    }
  };
}

legacyDeclarationFallbackPlugin.postcss = true;

function unsupportedSelectorFallbackPlugin() {
  return {
    postcssPlugin: "nuvio-unsupported-selector-fallbacks",
    Rule(rule) {
      if (!rule.selector || !rule.selectors?.length) {
        return;
      }

      const safeSelectors = rule.selectors.filter(
        (selector) =>
          !selector.includes(":focus-visible") &&
          !selector.includes(":has(") &&
          !selector.includes(":focus-within")
      );
      if (!safeSelectors.length || safeSelectors.length === rule.selectors.length) {
        return;
      }

      const fallback = rule.clone({ selectors: safeSelectors });
      rule.before(fallback);
    }
  };
}

unsupportedSelectorFallbackPlugin.postcss = true;

function flexGapFallbackPlugin() {
  return {
    postcssPlugin: "nuvio-flex-gap-fallback",
    Rule(rule) {
      if (
        !rule.selector ||
        (rule.parent?.type === "atrule" && /keyframes$/i.test(rule.parent.name))
      ) {
        return;
      }

      let displayFlex = false;
      let rowGap = null;
      let columnGap = null;
      let flexDirection = "row";
      let flexWrap = "nowrap";

      rule.walkDecls((decl) => {
        const prop = decl.prop.toLowerCase();
        if (prop === "display" && /\b(?:inline-)?flex\b/.test(decl.value)) {
          displayFlex = true;
          return;
        }

        if (prop === "flex-direction") {
          flexDirection = decl.value.toLowerCase();
          return;
        }

        if (prop === "flex-wrap") {
          flexWrap = decl.value.toLowerCase();
          return;
        }

        if (prop === "flex-flow") {
          const value = decl.value.toLowerCase();
          if (value.includes("column")) {
            flexDirection = "column";
          }
          // `nowrap` also contains `wrap`; check it first so row-nowrap rules
          // do not inherit the wrap fallback margins.
          if (value.includes("nowrap")) {
            flexWrap = "nowrap";
          } else if (value.includes("wrap")) {
            flexWrap = "wrap";
          }
          return;
        }

        if (prop === "gap") {
          const values = splitTopLevelSpaces(decl.value).map(toLegacyLengthValue);
          rowGap = values[0] || "0";
          columnGap = values[1] || rowGap;
          return;
        }

        if (prop === "row-gap") {
          rowGap = toLegacyLengthValue(decl.value);
          return;
        }

        if (prop === "column-gap") {
          columnGap = toLegacyLengthValue(decl.value);
        }
      });

      if (!displayFlex || (!rowGap && !columnGap)) {
        return;
      }

      rowGap ||= "0";
      columnGap ||= "0";

      const scopedSelectors = rule.selectors.map((selector) =>
        /^html(?=[.#[:\s]|$)/i.test(selector)
          ? selector.replace(/^html\b/i, "html.no-flex-gap")
          : `html.no-flex-gap ${selector}`
      );
      const isColumnDirection = flexDirection.includes("column");
      const wraps = flexWrap.includes("wrap") && !flexWrap.includes("nowrap");
      const childFallback = postcss.rule({
        selectors: scopedSelectors.map((selector) => `${selector} > * + *`)
      });

      if (isColumnDirection) {
        childFallback.append({ prop: "margin-top", value: rowGap });
      } else if (wraps) {
        childFallback.selectors = scopedSelectors.map((selector) => `${selector} > *`);
        childFallback.append({ prop: "margin-right", value: columnGap });
        childFallback.append({ prop: "margin-bottom", value: rowGap });
      } else {
        childFallback.append({ prop: "margin-left", value: columnGap });
      }

      rule.after(childFallback);
    }
  };
}

flexGapFallbackPlugin.postcss = true;

function gridFallbackPlugin() {
  return {
    postcssPlugin: "nuvio-grid-fallback",
    Rule(rule) {
      if (!rule.selector) {
        return;
      }

      let displayGrid = false;
      let rowGap = null;
      let columnGap = null;

      rule.walkDecls((decl) => {
        const prop = decl.prop.toLowerCase();
        if (prop === "display" && /\bgrid\b/.test(decl.value)) {
          displayGrid = true;
          return;
        }
        if (prop === "gap") {
          const values = splitTopLevelSpaces(decl.value).map(toLegacyLengthValue);
          rowGap = values[0] || "0";
          columnGap = values[1] || rowGap;
          return;
        }
        if (prop === "row-gap") {
          rowGap = toLegacyLengthValue(decl.value);
          return;
        }
        if (prop === "column-gap") {
          columnGap = toLegacyLengthValue(decl.value);
        }
      });

      if (!displayGrid) {
        return;
      }

      rowGap ||= "0";
      columnGap ||= "0";
      const scopedSelectors = rule.selectors.map((selector) => `html.no-css-grid ${selector}`);
      const fallback = postcss.rule({ selectors: scopedSelectors });
      fallback.append({ prop: "display", value: "flex" });
      fallback.append({ prop: "flex-wrap", value: "wrap" });
      const childFallback = postcss.rule({
        selectors: scopedSelectors.map((selector) => `${selector} > *`)
      });
      childFallback.append({ prop: "margin-right", value: columnGap });
      childFallback.append({ prop: "margin-bottom", value: rowGap });

      rule.after(childFallback);
      rule.after(fallback);
    }
  };
}

gridFallbackPlugin.postcss = true;

// Tizen 5 ships Chromium 63: CSS Grid exists, but the unprefixed `gap`
// shorthand/row-gap/column-gap only landed in Chromium 66. Keep the legacy
// grid-gap aliases so grids do not collapse their spacing there. Clone every
// gap declaration: a rule can set the gap while a base selector sets the grid.
function gridGapAliasPlugin() {
  const aliases = {
    gap: "grid-gap",
    "row-gap": "grid-row-gap",
    "column-gap": "grid-column-gap"
  };
  return {
    postcssPlugin: "nuvio-grid-gap-aliases",
    Declaration(decl) {
      const alias = aliases[decl.prop.toLowerCase()];
      if (!alias) {
        return;
      }
      const previous = decl.prev();
      if (
        previous &&
        previous.type === "decl" &&
        previous.prop.toLowerCase() === alias &&
        previous.value === decl.value
      ) {
        return;
      }
      decl.cloneBefore({ prop: alias, value: decl.value });
    }
  };
}

gridGapAliasPlugin.postcss = true;

function logicalPropertyFallbackPlugin() {
  const sides = {
    "padding-inline": ["padding-left", "padding-right"],
    "padding-block": ["padding-top", "padding-bottom"],
    "margin-inline": ["margin-left", "margin-right"],
    "margin-block": ["margin-top", "margin-bottom"],
    "inset-inline": ["left", "right"],
    "inset-block": ["top", "bottom"]
  };
  const startEndSides = {
    "padding-inline-start": "padding-left",
    "padding-inline-end": "padding-right",
    "padding-block-start": "padding-top",
    "padding-block-end": "padding-bottom",
    "margin-inline-start": "margin-left",
    "margin-inline-end": "margin-right",
    "margin-block-start": "margin-top",
    "margin-block-end": "margin-bottom",
    "inset-inline-start": "left",
    "inset-inline-end": "right",
    "inset-block-start": "top",
    "inset-block-end": "bottom"
  };

  return {
    postcssPlugin: "nuvio-logical-property-fallbacks",
    Declaration(decl) {
      const prop = decl.prop.toLowerCase();
      if (decl.value.includes("var(")) {
        return;
      }
      if (prop === "text-align" && /^(start|end)$/i.test(decl.value.trim())) {
        decl.cloneBefore({ value: decl.value.trim().toLowerCase() === "start" ? "left" : "right" });
        return;
      }
      if (startEndSides[prop]) {
        decl.cloneBefore({ prop: startEndSides[prop], value: decl.value });
        return;
      }
      const pair = sides[prop];
      if (!pair) {
        return;
      }
      const values = splitTopLevelSpaces(decl.value);
      if (!values.length || values.length > 2) {
        return;
      }
      decl.cloneBefore({ prop: pair[0], value: values[0] });
      decl.cloneBefore({ prop: pair[1], value: values[1] || values[0] });
    }
  };
}

logicalPropertyFallbackPlugin.postcss = true;

const BUNDLED_CSS_FILE = "bundle.css";

async function buildCSS() {
  console.log("processing CSS with PostCSS (legacy support)...");
  const cssDir = path.join(rootDir, "css");
  const distCssDir = path.join(distDir, "css");
  const outPath = path.join(distCssDir, BUNDLED_CSS_FILE);
  const files = await readdir(cssDir);

  const componentFiles = files
    .filter((file) => /^components-\d+\.css$/.test(file))
    .sort((a, b) => {
      const numA = Number(a.match(/^components-(\d+)\.css$/)[1]);
      const numB = Number(b.match(/^components-(\d+)\.css$/)[1]);
      return numA - numB;
    });

  // Preserve cascade order: tokens/base first, components, then any other stylesheet.
  const orderedFiles = ["base.css", ...componentFiles];
  const orderedSet = new Set([...orderedFiles, "components.css", BUNDLED_CSS_FILE]);
  const extraFiles = files.filter((file) => file.endsWith(".css") && !orderedSet.has(file)).sort();
  const finalOrder = [...orderedFiles, ...extraFiles].filter((file) => files.includes(file));

  const remoteImports = [];
  const seenRemoteImports = new Set();
  const seenSupportsRootBlocks = new Set();
  const bodies = [];

  const remoteImportPattern =
    /@import\s+(?:url\(\s*["']?(https?:\/\/[^"')]+)["']?\s*\)|["'](https?:\/\/[^"']+)["'])\s*[^;]*;/gi;
  const localImportPattern =
    /@import\s+(?:url\(\s*["']?(\.{0,2}\/[^"')]+)["']?\s*\)|["'](\.{0,2}\/[^"']+)["'])\s*[^;]*;/gi;

  for (const file of finalOrder) {
    const raw = await readFile(path.join(cssDir, file), "utf8");

    for (const match of raw.matchAll(remoteImportPattern)) {
      const url = match[1] || match[2];
      if (url && !seenRemoteImports.has(url)) {
        seenRemoteImports.add(url);
        remoteImports.push(`@import url("${url}");`);
      }
    }

    // Strip all @imports: remote ones are hoisted above, local ones are
    // inlined by this concatenation (e.g. components.css manifest).
    const body = raw.replace(remoteImportPattern, "").replace(localImportPattern, "").trim();
    if (body) {
      bodies.push(`/* ${file} */\n${body}`);
    }
  }

  // Process the concatenated stylesheet once so custom properties declared in
  // one file resolve when another file consumes them.
  const result = await postcss([
    // Legacy webOS 3.x (Chromium 38) has no custom properties. Keep the
    // var() declarations for modern engines and emit static fallbacks.
    postcssCustomProperties({ preserve: true }),
    // It only resolves :root values; components define most variables.
    legacyCustomPropertyFallbacks(),
    autoprefixer({
      overrideBrowserslist: [`Chrome ${compatibilityPolicy.legacyChromiumVersion}`],
      grid: "autoplace"
    }),
    legacyDeclarationFallbackPlugin(seenSupportsRootBlocks),
    logicalPropertyFallbackPlugin(),
    unsupportedSelectorFallbackPlugin(),
    flexGapFallbackPlugin(),
    gridFallbackPlugin(),
    gridGapAliasPlugin(),
    cssnano()
  ]).process([...remoteImports, ...bodies].join("\n\n"), {
    from: path.join(cssDir, "base.css"),
    to: outPath
  });

  // Only the single bundled file is part of the build output.
  await rm(distCssDir, { recursive: true, force: true });
  await mkdir(distCssDir, { recursive: true });
  await writeFile(outPath, result.css);
  await writeFile(path.join(distCssDir, "bundle-rtl.css"), await buildRtlCss(result.css));
}

async function copyOptionalRootFile(fileName, { fallback = null, defaultContents = "" } = {}) {
  const targetPath = path.join(distDir, fileName);
  try {
    await cp(path.join(rootDir, fileName), targetPath);
    return fileName;
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }

  if (!fallback) {
    return "";
  }

  try {
    await cp(path.join(rootDir, fallback), targetPath);
    return fallback;
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }

  await writeFile(targetPath, defaultContents, "utf8");
  return "generated-default";
}

// Native in every engine of the modern bundle. Before Chromium 64 core-js swaps
// them for JavaScript versions because of U+180E whitespace, named groups and the
// s flag, which the app does not need from it (see js/core/util/dotAllRegExp.js).
// On a 2018 Samsung TV over a third of the startup CPU time was inside them.
const MODERN_CORE_JS_EXCLUDED_MODULES = [
  "es.string.trim",
  "es.regexp.exec",
  "es.string.replace",
  // JSON.rawJSON, which the app does not use. To support it before Chromium 114
  // core-js runs JSON.stringify through a JavaScript callback for every value.
  "es.json.stringify",
  "es.json.raw-json",
  "es.json.is-raw-json"
];

// Built-ins the legacy (Chromium 38) core-js bundle leaves native. Chromium 38
// already has all of them; core-js would swap them for JavaScript versions only
// for spec corners the app does not use, and those versions sit on the hottest
// paths. Measured on a webOS 3.9 TV, core-js vs native: Array#map 92x slower,
// Array#concat 480x, String#replace 48x, String#trim 20x, and JSON.parse 137x
// (core-js treats Chromium 38's Symbol as broken, so it never takes its native
// JSON fast path: ~2.4 s for one translation file at startup).
// scripts/test-legacy-native-builtins.mjs guards that the app source needs none
// of what these modules add.
const LEGACY_CORE_JS_EXCLUDED_MODULES = [
  // The app does not use these APIs. Their transfer probe posts an
  // unsupported ArrayBuffer through MessagePort on webOS 4.
  "es.array-buffer.transfer",
  "es.array-buffer.transfer-to-fixed-length",
  "web.structured-clone",
  // Symbol.species / Symbol.isConcatSpreadable support.
  "es.array.concat",
  "es.array.filter",
  "es.array.map",
  "es.array.slice",
  "es.array.splice",
  // Array length overflow corners (>= 2^32 - 1 elements).
  "es.array.push",
  "es.array.unshift",
  // -0 handling and the Chrome 79 reduce bug, which does not affect Chromium 38.
  "es.array.index-of",
  "es.array.last-index-of",
  "es.array.reduce",
  "es.array.reduce-right",
  // JSON.parse source text access (context.source in a reviver).
  "es.json.parse",
  // U+180E whitespace handling.
  "es.string.trim",
  // Named groups, lookbehind and the y/u flags; the constructor stays so a
  // named group in a user pattern keeps working on Chromium 38.
  "es.regexp.exec",
  "es.regexp.test",
  "es.string.replace",
  "es.string.split",
  "es.string.match",
  "es.string.search"
];

async function buildCoreJsBundle({
  chromiumVersion = compatibilityPolicy.chromiumVersion,
  fileName = "core-js.bundle.js",
  excludedModules = []
} = {}) {
  console.log(`building core-js bundle (Chromium ${chromiumVersion})...`);
  // Filter by exact name: core-js-compat treats `exclude` entries as prefixes,
  // so "es.string.replace" there would also drop es.string.replace-all.
  const requiredModules = coreJsCompat({
    modules: ["core-js/stable"],
    targets: { chrome: String(chromiumVersion) }
  }).list.filter((moduleName) => !excludedModules.includes(moduleName));
  if (requiredModules.length === 0) {
    throw new Error("Core-js compatibility query returned no required modules.");
  }
  await build({
    stdin: {
      contents: requiredModules
        .map((moduleName) => `import "core-js/modules/${moduleName}.js";`)
        .join("\n"),
      resolveDir: rootDir,
      sourcefile: "core-js-entry.js"
    },
    outfile: path.join(distDir, fileName),
    bundle: true,
    format: "iife",
    minify: !debugBundle,
    target: [`chrome${chromiumVersion}`],
    legalComments: "none"
  });
}

async function buildAssSubtitleLibrary() {
  await build({
    stdin: {
      contents: await assSubtitleRuntimeSource(rootDir),
      resolveDir: rootDir,
      sourcefile: "ass-runtime.js"
    },
    bundle: true,
    format: "iife",
    outfile: path.join(distDir, "assets", "libs", "ass.min.js"),
    minify: !debugBundle,
    target: [`chrome${compatibilityPolicy.chromiumVersion}`],
    legalComments: "none"
  });
}

async function buildPluginRuntimeAssets() {
  console.log("building isolated JavaScript plugin runtime...");
  await mkdir(path.join(distDir, "assets", "libs"), { recursive: true });
  await mkdir(path.join(distDir, "assets", "runtime"), { recursive: true });
  const cryptoJsSource = await readFile(
    path.join(rootDir, "node_modules", "crypto-js", "crypto-js.js"),
    "utf8"
  );
  await build({
    entryPoints: [
      path.join(rootDir, "node_modules", "quickjs-emscripten", "dist", "index.global.js")
    ],
    outfile: path.join(distDir, "assets", "libs", "quickjs-emscripten.global.js"),
    bundle: false,
    target: [`chrome${compatibilityPolicy.chromiumVersion}`],
    minify: !debugBundle,
    legalComments: "none"
  });
  await build({
    entryPoints: [path.join(rootDir, "js", "core", "player", "pluginWorker.js")],
    outfile: path.join(distDir, "assets", "runtime", "plugin-worker.js"),
    bundle: true,
    platform: "browser",
    format: "iife",
    target: [`chrome${compatibilityPolicy.chromiumVersion}`],
    minify: !debugBundle,
    legalComments: "none",
    define: {
      __NUVIO_CRYPTO_JS_SOURCE__: JSON.stringify(cryptoJsSource)
    }
  });
  await cp(
    path.join(rootDir, "node_modules", "quickjs-emscripten", "LICENSE"),
    path.join(distDir, "assets", "libs", "quickjs-emscripten.LICENSE")
  );
  await cp(
    path.join(rootDir, "node_modules", "crypto-js", "LICENSE"),
    path.join(distDir, "assets", "libs", "crypto-js.LICENSE")
  );
  await buildQuickJsMvpWasm();
}

// The QuickJS WASM embedded in quickjs-emscripten needs sign-ext, non-trapping
// float-to-int and bulk memory (Chrome 74/75), and passes i64 to its imports,
// which needs wasm BigInt integration (Chrome 85). Older engines (Tizen 5.0-6.0,
// webOS 5/6) get this lowered copy with f64 imports instead.
async function buildQuickJsMvpWasm() {
  const { default: binaryen } = await import("binaryen");
  const source = await readFile(
    path.join(
      rootDir,
      "node_modules",
      "@jitl",
      "quickjs-wasmfile-release-sync",
      "dist",
      "emscripten-module.wasm"
    )
  );
  await assertSameAsEmbeddedQuickJsWasm(source);
  const module = binaryen.readBinary(source);
  const F = binaryen.Features;
  module.setFeatures(
    F.MVP | F.MutableGlobals | F.SignExt | F.NontrappingFPToInt | F.BulkMemory | F.BulkMemoryOpt
  );
  module.runPasses([
    "signext-lowering",
    "llvm-nontrapping-fptoint-lowering",
    "llvm-memory-copy-fill-lowering"
  ]);
  passI64ImportsAsF64(binaryen, module);
  module.setFeatures(F.MVP);
  if (!module.validate()) throw new Error("QuickJS MVP WASM lowering failed validation");
  const output = module.emitBinary();
  module.dispose();
  await writeFile(path.join(distDir, "assets", "libs", "quickjs-mvp.wasm"), output);
}

// Engines before wasm BigInt integration (Chrome 85) throw when an import takes
// an i64. The glue reads those arguments (localtime's time_t, fd_seek's offset)
// with Number(), so each import gets an f64 instead behind a converting stub.
function passI64ImportsAsF64(binaryen, module) {
  const imports = [];
  for (let i = 0; i < module.getNumFunctions(); i++) {
    const info = binaryen.getFunctionInfo(module.getFunctionByIndex(i));
    if (info.module && binaryen.expandType(info.params).includes(binaryen.i64)) imports.push(info);
  }
  for (const info of imports) {
    if (info.results === binaryen.i64) throw new Error(`QuickJS import ${info.base} returns i64`);
    const params = binaryen.expandType(info.params);
    const target = `${info.name}$f64`;
    module.addFunctionImport(
      target,
      info.module,
      info.base,
      binaryen.createType(params.map((type) => (type === binaryen.i64 ? binaryen.f64 : type))),
      info.results
    );
    module.removeFunction(info.name);
    const args = params.map((type, index) =>
      type === binaryen.i64
        ? module.f64.convert_s.i64(module.local.get(index, type))
        : module.local.get(index, type)
    );
    module.addFunction(
      info.name,
      info.params,
      info.results,
      [],
      module.call(target, args, info.results)
    );
  }
}

// The worker hands the lowered file to the embedded glue as wasmModule, so its
// imports must match: fail the build if the two packages ever drift apart.
async function assertSameAsEmbeddedQuickJsWasm(expected) {
  const { execFileSync } = await import("node:child_process");
  // A CommonJS child runs the browser bundle as-is and reports the bytes it
  // instantiates, without touching this build's globals.
  const script = `
    const fs = require("fs");
    globalThis.self = globalThis;
    const instantiate = WebAssembly.instantiate;
    WebAssembly.instantiate = (b, ...r) => {
      if (ArrayBuffer.isView(b)) process.stdout.write(Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("base64"));
      return instantiate.call(WebAssembly, b, ...r);
    };
    require("vm").runInThisContext(fs.readFileSync(process.argv[1], "utf8"));
    QJS.newQuickJSWASMModule(QJS.RELEASE_SYNC);
  `;
  const embedded = Buffer.from(
    execFileSync(
      process.execPath,
      [
        "-e",
        script,
        path.join(rootDir, "node_modules", "quickjs-emscripten", "dist", "index.global.js")
      ],
      {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024
      }
    ),
    "base64"
  );
  if (!embedded.equals(expected)) {
    throw new Error(
      "quickjs-emscripten embedded WASM differs from @jitl/quickjs-wasmfile-release-sync"
    );
  }
}

async function buildSubtitleAutoSyncWorker() {
  console.log("building subtitle AutoSync worker...");
  await mkdir(path.join(distDir, "assets", "runtime"), { recursive: true });
  await build({
    entryPoints: [path.join(rootDir, "js", "core", "player", "subtitleAutoSyncWorker.js")],
    outfile: path.join(distDir, "assets", "runtime", "subtitle-autosync-worker.js"),
    bundle: true,
    platform: "browser",
    format: "iife",
    target: [`chrome${compatibilityPolicy.chromiumVersion}`],
    minify: !debugBundle,
    legalComments: "none"
  });
}

// ES5 for every engine: the TVs on the legacy bundle gain the most from leaving the main thread.
async function buildArtworkPaletteWorker() {
  await build({
    entryPoints: [path.join(rootDir, "js", "ui", "components", "artworkPaletteWorker.js")],
    outfile: path.join(distDir, "assets", "runtime", "artwork-palette-worker.js"),
    bundle: true,
    platform: "browser",
    format: "iife",
    target: ["es5"],
    supported: ES5_SUPPORTED,
    plugins: [legacyBabelPlugin()],
    minify: !debugBundle,
    legalComments: "none"
  });
}

// Chromium 56 compiles "(function(){" right away, but parses the arrow wrapper
// esbuild emits twice: once to skip it and again when it is called.
async function useFunctionWrapper(bundlePath) {
  const source = await readFile(bundlePath, "utf8");
  const wrapped = source.replace(/^\(\(\) ?=> ?\{/m, "(function(){");
  if (wrapped === source) {
    throw new Error(`No arrow wrapper found in ${path.relative(rootDir, bundlePath)}`);
  }
  await writeFile(bundlePath, wrapped);
}

async function buildBundle() {
  const { version } = await readAppMetadata();
  const define = {
    "process.env.NODE_ENV": '"production"',
    __NUVIO_APP_VERSION__: JSON.stringify(version)
  };
  const commonOptions = {
    bundle: true,
    minify: !debugBundle,
    format: "iife",
    sourcemap: debugBundle,
    target: [`chrome${compatibilityPolicy.chromiumVersion}`],
    metafile: true,
    absWorkingDir: rootDir,
    define
  };
  const appEntry = path.join(rootDir, "js/app.js");
  const appBundlePath = path.join(distDir, "app.bundle.js");
  const chunkDefinitions = ROUTE_CHUNK_DEFINITIONS.map((definition) => ({
    ...definition,
    entryPath: path.join(rootDir, definition.entry),
    outputPath: path.join(distDir, definition.output)
  }));

  console.log("starting bundle build...");
  const [appAnalysis, ...chunkAnalyses] = await Promise.all([
    build({
      ...commonOptions,
      entryPoints: [appEntry],
      outfile: appBundlePath,
      write: false
    }),
    ...chunkDefinitions.map((definition) =>
      build({
        ...commonOptions,
        entryPoints: [definition.entryPath],
        outfile: definition.outputPath,
        write: false
      })
    )
  ]);

  const baseEagerInputs = normalizeMetafileInputs(appAnalysis.metafile);
  const chunkInputsList = chunkAnalyses.map((analysis) =>
    normalizeMetafileInputs(analysis.metafile)
  );
  const chunkImportMaps = chunkAnalyses.map((analysis) => buildImportMap(analysis.metafile));
  const chunkOwners = new Map();
  for (let index = 0; index < chunkInputsList.length; index += 1) {
    for (const moduleId of chunkInputsList[index].keys()) {
      if (baseEagerInputs.has(moduleId)) {
        continue;
      }
      const owners = chunkOwners.get(moduleId) || new Set();
      owners.add(index);
      chunkOwners.set(moduleId, owners);
    }
  }
  // Modules shared by multiple lazy routes but not reached by the eager entry
  // must not be bundled into each route chunk independently: that would create
  // duplicate state/listeners. Promote only those overlap modules into the
  // eager graph so they keep one identity through the shared registry.
  const hoistedModuleIds = [...chunkOwners.entries()]
    .filter(([, owners]) => owners.size > 1)
    .map(([moduleId]) => moduleId)
    .sort();
  const eagerEntryOptions = hoistedModuleIds.length
    ? {
        stdin: {
          resolveDir: rootDir,
          sourcefile: "nuvio-eager-entry.js",
          loader: "js",
          // The app comes first so its modules keep their usual evaluation order.
          contents: ["js/app.js", ...hoistedModuleIds]
            .map((moduleId) => `import ${JSON.stringify(`./${moduleId}`)};\n`)
            .join("")
        }
      }
    : { entryPoints: [appEntry] };
  let eagerAnalysis = appAnalysis;
  if (hoistedModuleIds.length) {
    eagerAnalysis = await build({
      ...commonOptions,
      ...eagerEntryOptions,
      outfile: appBundlePath,
      write: false
    });
  }
  const eagerInputs = normalizeMetafileInputs(eagerAnalysis.metafile);
  const sharedModuleIds = new Set();
  for (const chunkInputs of chunkInputsList) {
    for (const moduleId of chunkInputs.keys()) {
      if (eagerInputs.has(moduleId)) {
        sharedModuleIds.add(moduleId);
      }
    }
  }
  for (const moduleId of sharedModuleIds) {
    if (!moduleId.endsWith(".js")) {
      throw new Error(`Route chunk shared module is not a JavaScript file: ${moduleId}`);
    }
  }

  const chunkNeeds = await Promise.all(
    chunkInputsList.map((chunkInputs, index) =>
      collectSharedModuleExportNeeds({
        rootDir,
        sharedModuleIds,
        chunkInputs,
        importMap: chunkImportMaps[index]
      })
    )
  );
  const neededExportsByModule = new Map();
  for (const needsByModule of chunkNeeds) {
    for (const [moduleId, needs] of needsByModule) {
      if (needs === null || neededExportsByModule.get(moduleId) === null) {
        neededExportsByModule.set(moduleId, null);
        continue;
      }
      const merged = neededExportsByModule.get(moduleId) || new Set();
      for (const name of needs) {
        merged.add(name);
      }
      neededExportsByModule.set(moduleId, merged);
    }
  }
  const exposedModuleIds = new Set(neededExportsByModule.keys());

  const exposePlugin = await createSharedModuleExposePlugin({
    rootDir,
    exposedModuleIds,
    importMap: buildImportMap(eagerAnalysis.metafile),
    neededExportsByModule
  });
  const appResult = await build({
    ...commonOptions,
    ...eagerEntryOptions,
    outfile: appBundlePath,
    plugins: [exposePlugin]
  });
  if (
    Object.keys(appResult.metafile.inputs).some((input) => input.includes("node_modules/core-js/"))
  ) {
    throw new Error("Application bundle must not contain core-js modules.");
  }

  await mkdir(path.join(distDir, "chunks"), { recursive: true });
  const chunkResults = await Promise.all(
    chunkDefinitions.map((definition, index) =>
      build({
        ...commonOptions,
        entryPoints: [definition.entryPath],
        outfile: definition.outputPath,
        plugins: [
          createSharedModuleImportPlugin({
            rootDir,
            sharedModuleIds,
            exposedModuleIds,
            importMap: chunkImportMaps[index]
          })
        ]
      })
    )
  );

  await Promise.all(
    [appBundlePath, ...chunkDefinitions.map(({ outputPath }) => outputPath)].map(useFunctionWrapper)
  );

  const finalChunkOwners = new Map();
  for (let index = 0; index < chunkDefinitions.length; index += 1) {
    const definition = chunkDefinitions[index];
    const result = chunkResults[index];
    const chunkInputs = normalizeMetafileInputs(result.metafile);
    // Registry proxies share a virtual module id per externalized module in
    // every chunk that imports it; they are glue, not duplicated module bodies.
    const chunkModuleIds = [...chunkInputs.keys()].filter(
      (moduleId) => !moduleId.startsWith("nuvio-shared:")
    );
    const duplicated = chunkModuleIds.filter((moduleId) => eagerInputs.has(moduleId));
    if (duplicated.length) {
      throw new Error(
        `Route chunk "${definition.routeName}" duplicated eager modules: ${duplicated.slice(0, 10).join(", ")}`
      );
    }
    const routeOnlyModules = chunkModuleIds.filter((moduleId) => !eagerInputs.has(moduleId));
    if (routeOnlyModules.length <= 1) {
      throw new Error(
        `Route chunk "${definition.routeName}" has no route-only code; check that eager modules do not still import its screen.`
      );
    }
    for (const moduleId of routeOnlyModules) {
      const previous = finalChunkOwners.get(moduleId);
      if (previous !== undefined) {
        throw new Error(
          `Route chunks "${previous}" and "${definition.routeName}" duplicated non-eager module "${moduleId}".`
        );
      }
      finalChunkOwners.set(moduleId, definition.routeName);
    }
    if (
      !Object.keys(result.metafile.outputs || {}).some((output) =>
        output.endsWith(definition.output)
      )
    ) {
      throw new Error(
        `Route chunk "${definition.routeName}" was not emitted at ${definition.output}`
      );
    }
  }

  console.log(
    `bundle build complete (${sharedModuleIds.size} shared modules analyzed, ${exposedModuleIds.size} exposed to ${chunkDefinitions.length} route chunks${hoistedModuleIds.length ? `, ${hoistedModuleIds.length} route-overlap modules hoisted into eager` : ""})`
  );
}

const ES5_SUPPORTED = {
  arrow: false,
  "const-and-let": false,
  "template-literal": false,
  "object-extensions": false
};

function legacyBabelPlugin() {
  const babelOptions = {
    babelrc: false,
    configFile: false,
    sourceType: "unambiguous",
    presets: [
      [
        "@babel/preset-env",
        {
          targets: { chrome: String(compatibilityPolicy.legacyChromiumVersion) },
          bugfixes: true,
          modules: false,
          useBuiltIns: false
        }
      ]
    ],
    plugins: [
      "@babel/plugin-transform-runtime",
      "@babel/plugin-transform-optional-chaining",
      "@babel/plugin-transform-nullish-coalescing-operator"
    ]
  };

  return {
    name: "nuvio-legacy-babel",
    setup(build) {
      build.onLoad({ filter: /\.js$/ }, async (args) => {
        const source = await readFile(args.path, "utf8");
        const result = await transformAsync(source, {
          ...babelOptions,
          filename: args.path
        });
        return { contents: result.code, loader: "js" };
      });
    }
  };
}

function legacyRouteChunkPlugin() {
  const runtimeDescriptors = path.resolve(rootDir, ROUTE_CHUNK_DESCRIPTOR_MODULE);
  const legacyDescriptors = path.resolve(rootDir, ROUTE_CHUNK_LEGACY_DESCRIPTOR_MODULE);
  return {
    name: "nuvio-legacy-route-chunks",
    setup(build) {
      build.onResolve({ filter: /\.js$/ }, (args) => {
        if (
          !args.importer ||
          args.kind === "entry-point" ||
          toChunkModuleId(rootDir, args.importer) !== "js/ui/navigation/router.js"
        ) {
          return null;
        }
        const resolved = path.resolve(path.dirname(args.importer), args.path);
        return resolved === runtimeDescriptors ? { path: legacyDescriptors } : null;
      });
    }
  };
}

async function buildLegacyBundle() {
  const { version } = await readAppMetadata();
  const guardSource = await readFile(path.join(rootDir, "boot-guard.js"), "utf8");
  if (
    !guardSource.includes(
      `var MODERN_BUNDLE_MIN_CHROMIUM = ${compatibilityPolicy.chromiumVersion};`
    )
  ) {
    throw new Error(
      "boot-guard.js bundle threshold must match compatibilityPolicy.chromiumVersion."
    );
  }

  console.log("starting legacy ES5 bundle build...");
  await build({
    entryPoints: [path.join(rootDir, "js/app.legacy.js")],
    outfile: path.join(distDir, "app.bundle.legacy.js"),
    bundle: true,
    minify: !debugBundle,
    format: "iife",
    sourcemap: debugBundle,
    target: ["es5"],
    supported: ES5_SUPPORTED,
    plugins: [legacyBabelPlugin(), legacyRouteChunkPlugin()],
    define: {
      "process.env.NODE_ENV": '"production"',
      __NUVIO_APP_VERSION__: JSON.stringify(version)
    },
    legalComments: "none"
  });
  console.log("legacy bundle build complete");
}
async function runBuild() {
  try {
    console.log("cleaning dist directory...");
    await rm(distDir, { recursive: true, force: true });
    await mkdir(distDir, { recursive: true });

    console.log("building version files...");
    await syncVersionFiles();
    await buildCSS();

    console.log("copying static assets...");
    const copiedAppInfoSource = await copyOptionalRootFile("appinfo.json");
    await Promise.all([
      cp(path.join(rootDir, "assets"), path.join(distDir, "assets"), { recursive: true }),
      cp(path.join(rootDir, "res"), path.join(distDir, "res"), { recursive: true }),
      cp(path.join(rootDir, "boot-guard.js"), path.join(distDir, "boot-guard.js")),
      cp(path.join(rootDir, "docs", "youtube-proxy.html"), path.join(distDir, "youtube-proxy.html"))
    ]);
    await buildI18nBundles({ rootDir, distDir });
    await buildCoreJsBundle({ excludedModules: MODERN_CORE_JS_EXCLUDED_MODULES });
    await buildCoreJsBundle({
      chromiumVersion: compatibilityPolicy.legacyChromiumVersion,
      fileName: "core-js.legacy.bundle.js",
      excludedModules: LEGACY_CORE_JS_EXCLUDED_MODULES
    });
    await Promise.all([
      cp(
        path.join(rootDir, "node_modules", "hls.js", "dist", "hls.min.js"),
        path.join(distDir, "assets", "libs", "hls.min.js")
      ),
      cp(
        path.join(rootDir, "node_modules", "hls.js", "LICENSE"),
        path.join(distDir, "assets", "libs", "hls.js.LICENSE")
      ),
      cp(
        path.join(rootDir, "node_modules", "dashjs", "dist", "legacy", "umd", "dash.all.min.js"),
        path.join(distDir, "assets", "libs", "dash.all.min.js")
      ),
      cp(
        path.join(rootDir, "node_modules", "dashjs", "LICENSE.md"),
        path.join(distDir, "assets", "libs", "dashjs.LICENSE.md")
      ),
      cp(
        path.join(rootDir, "node_modules", "assjs", "LICENSE"),
        path.join(distDir, "assets", "libs", "assjs.LICENSE")
      )
    ]);
    await buildAssSubtitleLibrary();
    await buildJassubRuntime({
      rootDir,
      outputDir: path.join(distDir, "assets", "libs", "jassub"),
      minify: !debugBundle
    });
    await buildPluginRuntimeAssets();
    await buildSubtitleAutoSyncWorker();
    await buildArtworkPaletteWorker();
    await cp(
      path.join(rootDir, "node_modules", "libbitsub", "pkg", "libbitsub_bg.wasm"),
      path.join(distDir, "assets", "libs", "libbitsub_bg.wasm")
    );
    await cp(
      path.join(rootDir, "node_modules", "libbitsub", "LICENSE"),
      path.join(distDir, "assets", "libs", "libbitsub.LICENSE")
    );

    if (!copiedAppInfoSource) {
      console.warn("WARNING: skipping appinfo.json because it is not present in the repo root.");
    }

    // js bundle processing (final step to ensure all transformations are applied correctly and we end up with a single, minified bundle file)
    await buildBundle();
    await buildLegacyBundle();

    const sourceIndex = await readFile(path.join(rootDir, "index.html"), "utf8");
    // The build ships a single concatenated stylesheet. Rewrite any legacy
    // per-file css/<name>.css references to the bundled output so dist
    // always points at the one file, even if the source still lists several.
    let injectedBundledCss = false;
    const bundledIndex = sourceIndex.replace(
      /[ \t]*<link\s+rel="stylesheet"\s+href="css\/[^"]*"(?:\s*\/?)>[ \t]*\r?\n?/gi,
      () => {
        if (!injectedBundledCss) {
          injectedBundledCss = true;
          return `    <link rel="stylesheet" href="css/${BUNDLED_CSS_FILE}" />\n`;
        }
        return "";
      }
    );
    await writeFile(path.join(distDir, "index.html"), bundledIndex);

    console.log("configuring runtime env from local.properties...");
    const envResult = await writeRuntimeEnvScriptFile(path.join(distDir, "nuvio.env.js"), {
      rootDir
    });
    const envSourceBaseName = path.basename(envResult.sourcePath || "");
    const usingFallbackEnv =
      !envResult.sourcePath || envSourceBaseName === "local.example.properties";
    if (requireConfiguredRuntimeEnv && usingFallbackEnv) {
      throw new Error(
        "Configured runtime env is required for this build. Provide local.properties."
      );
    }
    if (!envResult.sourcePath) {
      console.warn("WARNING: generated default runtime env (unconfigured).");
    } else if (envSourceBaseName === "local.example.properties") {
      console.warn("WARNING: using local.example.properties as fallback.");
    }

    console.log(`\nbuild finished successfully in: ${distDir}`);
  } catch (error) {
    console.error("\nbuild failed:");
    console.error(error);
    process.exit(1);
  }
}

// Resolve the entry path so a build started through a symlinked checkout still runs.
const isMainModule =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;

export { findBalancedMathCall, toLegacyLengthValue };

if (isMainModule) {
  runBuild();
}
