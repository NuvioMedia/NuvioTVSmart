import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildJassubRuntime } from "./jassubRuntime.mjs";

const rootDir = fileURLToPath(new URL("..", import.meta.url));

test("the JASSUB runtime has separate files and nothing from the internet", async () => {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), "nuvio-jassub-"));
  try {
    await buildJassubRuntime({ rootDir, outputDir });
    const read = (name) => readFile(path.join(outputDir, name), "utf8");
    assert.deepEqual((await readdir(outputDir)).sort(), [
      "LiberationSans-Regular.woff2",
      "jassub-worker.js",
      "jassub-worker.wasm",
      "jassub.LICENSE",
      "jassub.js",
      "worker.js"
    ]);
    for (const name of ["jassub.js", "worker.js", "jassub-worker.js"]) {
      const source = await read(name);
      // The only addresses are the ones in the copyright note of core-js.
      assert.doesNotMatch(source, /https?:\/\/(?!github\.com\/zloirock\/core-js)/, name);
      // rvfc-polyfill and lfa-ponyfill
      assert.doesNotMatch(source, /_rvfcpolyfillmap|googleapis|gstatic/, name);
    }
    // The page loads the first one with a plain script tag.
    assert.doesNotMatch(await read("jassub.js"), /\bimport\b|\bexport\b/);
    assert.match(await read("jassub-worker.js"), /export\s*\{/);
    // Object.hasOwn is newer than the oldest TVs that can run JASSUB.
    assert.match(await read("worker.js"), /core-js/);
  } finally {
    await rm(outputDir, { recursive: true });
  }
});

test("the notice lists the libraries of the installed JASSUB version", async () => {
  const read = (name) => readFile(path.join(rootDir, name), "utf8");
  const notice = await read("assets/libs/jassub/libraries-NOTICE.txt");
  // A new version can bring other libraries, so check the notice before changing it here.
  for (const [name, title] of [
    ["jassub", "JASSUB"],
    ["abslink", "abslink"],
    ["throughput", "throughput"]
  ]) {
    const { version } = JSON.parse(await read(`node_modules/${name}/package.json`));
    assert.ok(notice.includes(`${title} ${version}`), `${name} ${version}`);
  }
  for (const text of [
    "The Regents of the University of California",
    "GNU LESSER GENERAL PUBLIC LICENSE",
    "The FreeType Project LICENSE",
    "Jean-loup Gailly and Mark Adler",
    'so-called "Old MIT" license',
    "the Brotli Authors",
    "Emscripten authors",
    "Rich Felker",
    "Denis Pushkarev",
    "Apache License"
  ]) {
    assert.ok(notice.includes(text), text);
  }
});

test("only Samsung packages carry the JASSUB runtime", async () => {
  const source = (name) => readFile(new URL(name, import.meta.url), "utf8");
  assert.match(
    await source("package-webos.mjs"),
    /rm\(path\.join\(appStageDir, "assets", "libs", "jassub"\)/
  );
  assert.match(
    await source("sync-wrapper.mjs"),
    /rm\(path\.join\(targetDir, "assets", "libs", "jassub"\)/
  );
  assert.match(await source("stage-vega.mjs"), /rm\(new URL\("assets\/libs\/jassub\/", assets\)/);
  assert.doesNotMatch(await source("package-tizen.mjs"), /jassub/);
});
