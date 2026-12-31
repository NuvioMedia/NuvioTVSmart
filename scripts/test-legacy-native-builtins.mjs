// The legacy (Chromium 38) core-js bundle keeps some native built-ins instead of
// the core-js versions. On a webOS 3 TV the core-js Array, String and RegExp
// methods were 20-480x slower than the native ones and sit on the app's hottest
// paths. Keeping them native is only safe while the app does not rely on what
// core-js adds there, which this test guards:
// - RegExp / String regex methods: named groups, lookbehind, \p{}, y/u/v flags
//   (js/core/util/dotAllRegExp.js replaces the s flag of patterns built at runtime);
// - Array methods: Symbol.species and Symbol.isConcatSpreadable.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NATIVE_MODULES = [
  "es.array.concat",
  "es.array.filter",
  "es.array.map",
  "es.array.slice",
  "es.array.splice",
  "es.array.push",
  "es.array.unshift",
  "es.array.index-of",
  "es.array.last-index-of",
  "es.array.reduce",
  "es.array.reduce-right",
  "es.string.trim",
  "es.regexp.exec",
  "es.regexp.test",
  "es.string.replace",
  "es.string.split",
  "es.string.match",
  "es.string.search"
];
// Built at runtime inside try/catch, with a fallback for engines without the flag.
const ALLOWED_RUNTIME_FLAGS = new Set([
  "js/core/streams/pluginBingeGroup.js:u",
  "js/core/util/dotAllRegExp.js:s"
]);

async function listSources(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await listSources(full)));
    } else if (/\.js$/.test(entry.name) && !/\.test\.js$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function walk(node, visit) {
  if (!node || typeof node.type !== "string") {
    return;
  }
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "start" || key === "end") {
      continue;
    }
    const value = node[key];
    if (Array.isArray(value)) {
      value.forEach((child) => walk(child, visit));
    } else if (value && typeof value.type === "string") {
      walk(value, visit);
    }
  }
}

test("the legacy core-js bundle keeps these built-ins native", async () => {
  const script = await readFile(path.join(rootDir, "scripts/build.mjs"), "utf8");
  const start = script.indexOf("const LEGACY_CORE_JS_EXCLUDED_MODULES");
  const list = script.slice(start, script.indexOf("];", start));
  for (const name of NATIVE_MODULES) {
    assert.ok(list.includes(`"${name}"`), `${name} missing from LEGACY_CORE_JS_EXCLUDED_MODULES`);
  }
});

test("the modern core-js bundle keeps trim, replace and exec native before Chromium 64", async () => {
  const { runInNewContext } = await import("node:vm");
  const source = await readFile(path.join(rootDir, "dist", "core-js.bundle.js"), "utf8");
  const context = { DOMException };
  // An engine without the s flag and whose trim() also removes U+180E.
  runInNewContext(
    `const NativeRegExp = RegExp;
     RegExp = function RegExp(pattern, flags) {
       if (String(flags || "").includes("s")) throw new SyntaxError("Invalid flags");
       return new NativeRegExp(pattern, flags);
     };
     RegExp.prototype = NativeRegExp.prototype;
     NativeRegExp.prototype.constructor = RegExp;
     const nativeTrim = String.prototype.trim;
     String.prototype.trim = function trim() {
       return nativeTrim.call(this).split("\\u180e").join("");
     };
     before = [String.prototype.trim, String.prototype.replace,
       NativeRegExp.prototype[Symbol.replace], NativeRegExp.prototype.exec];`,
    context
  );
  runInNewContext(source, context);
  assert.deepEqual(
    Array.from(
      runInNewContext(
        `[String.prototype.trim, String.prototype.replace, NativeRegExp.prototype[Symbol.replace],
          NativeRegExp.prototype.exec].map((method, index) => method === before[index])`,
        context
      )
    ),
    [true, true, true, true]
  );
});

test("the modern core-js bundle keeps JSON.stringify native without JSON.rawJSON", async () => {
  const { runInNewContext } = await import("node:vm");
  const source = await readFile(path.join(rootDir, "dist", "core-js.bundle.js"), "utf8");
  const context = { DOMException };
  runInNewContext(`delete JSON.rawJSON; delete JSON.isRawJSON; before = JSON.stringify;`, context);
  runInNewContext(source, context);
  assert.equal(runInNewContext(`JSON.stringify === before`, context), true);
  assert.equal(runInNewContext(`typeof JSON.rawJSON`, context), "undefined");
});

test("the RegExp constructor polyfill stays for patterns written by users", async () => {
  const script = await readFile(path.join(rootDir, "scripts/build.mjs"), "utf8");
  const start = script.indexOf("const LEGACY_CORE_JS_EXCLUDED_MODULES");
  const list = script.slice(start, script.indexOf("];", start));
  // Badge filters written by users can hold named groups, which it rewrites.
  assert.ok(!list.includes('"es.regexp.constructor"'));
});

test("app source uses no regex or array feature the native Chromium 38 versions lack", async () => {
  const problems = [];
  for (const file of await listSources(path.join(rootDir, "js"))) {
    const rel = path.relative(rootDir, file).split(path.sep).join("/");
    const ast = parse(await readFile(file, "utf8"), {
      sourceType: "module",
      errorRecovery: true,
      plugins: ["jsx"]
    });
    walk(ast.program, (node) => {
      if (node.type === "RegExpLiteral") {
        if (/[suyv]/.test(node.flags)) {
          problems.push(`${rel}: /${node.pattern}/${node.flags}`);
        }
        if (/\(\?<[A-Za-z]|\(\?<[=!]|\\[pPk][{<]/.test(node.pattern)) {
          problems.push(`${rel}: /${node.pattern}/ uses named groups, lookbehind or \\p`);
        }
      }
      if (
        (node.type === "NewExpression" || node.type === "CallExpression") &&
        node.callee?.name === "RegExp" &&
        node.arguments[1]?.type === "StringLiteral" &&
        /[suyv]/.test(node.arguments[1].value) &&
        !ALLOWED_RUNTIME_FLAGS.has(`${rel}:${node.arguments[1].value}`)
      ) {
        problems.push(`${rel}: new RegExp(…, "${node.arguments[1].value}")`);
      }
      if (
        node.type === "MemberExpression" &&
        node.object?.name === "Symbol" &&
        ["species", "isConcatSpreadable"].includes(node.property?.name)
      ) {
        problems.push(`${rel}: Symbol.${node.property.name}`);
      }
    });
  }
  assert.deepEqual(problems, []);
});

test("the legacy core-js bundle still polyfills the neighbours of the kept built-ins", async () => {
  // core-js-compat treats `exclude` entries as prefixes: excluding
  // "es.string.replace" would also drop es.string.replace-all, which Chromium 38
  // does not have. Run the built bundle where these methods are missing.
  const { runInNewContext } = await import("node:vm");
  const source = await readFile(path.join(rootDir, "dist", "core-js.legacy.bundle.js"), "utf8");
  const context = { globalThis: null };
  context.globalThis = context;
  runInNewContext(
    `delete String.prototype.replaceAll;
     delete String.prototype.matchAll;
     delete String.prototype.trimStart;
     delete String.prototype.trimEnd;`,
    context
  );
  runInNewContext(source, context);
  assert.equal(runInNewContext(`"a-b-c".replaceAll("-", " ")`, context), "a b c");
  assert.equal(runInNewContext(`typeof "".matchAll`, context), "function");
  assert.equal(runInNewContext(`" x ".trimStart() + "|" + " x ".trimEnd()`, context), "x | x");
});

test("the legacy bundle avoids unsupported MessagePort transfers on webOS 4", async () => {
  const { runInNewContext } = await import("node:vm");
  const source = await readFile(path.join(rootDir, "dist", "core-js.legacy.bundle.js"), "utf8");
  let transfers = 0;
  class MessageChannel {
    port1 = {
      postMessage(_, list) {
        if (list?.length) transfers++;
      }
    };
    port2 = this.port1;
  }
  runInNewContext(source, { MessageChannel, structuredClone: undefined });
  assert.equal(transfers, 0);
});
