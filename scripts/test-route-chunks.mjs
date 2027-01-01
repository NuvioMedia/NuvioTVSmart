import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import vm from "node:vm";
import { build } from "esbuild";
import JSZip from "jszip";
import * as RouteChunkDescriptors from "../js/ui/navigation/routeChunkDescriptors.js";
import {
  ROUTE_CHUNK_DEFINITIONS,
  buildImportMap,
  collectSharedModuleExportNeeds,
  createSharedModuleExposePlugin,
  createSharedModuleImportPlugin,
  getRouteChunkRegistrations,
  normalizeMetafileInputs
} from "./routeChunks.mjs";

const execFileAsync = promisify(execFile);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(rootDir, "dist");
const FUNCTION_WRAPPER = /^\(function\(\)\{/m;

async function buildSplitFixture() {
  const fixtureDir = await realpath(await mkdtemp(path.join(os.tmpdir(), "nuvio-classic-chunks-")));
  const srcDir = path.join(fixtureDir, "src");
  await mkdir(srcDir, { recursive: true });
  await Promise.all([
    writeFile(
      path.join(srcDir, "state.js"),
      `export let counter = 0;
export function increment(step = 1) { counter += step; return counter; }
export const identity = { name: "shared-identity" };
export const UNUSED_SENTINEL = "UNUSED_SENTINEL_SHOULD_BE_TREESHAKEN";
globalThis.__stateEvals = (globalThis.__stateEvals || 0) + 1;
const defaultTag = () => "default-tag";
export default defaultTag;
`
    ),
    writeFile(
      path.join(srcDir, "star.js"),
      `export const starValue = 41;
export function starFn() { return "star-fn"; }
globalThis.__starEvals = (globalThis.__starEvals || 0) + 1;
`
    ),
    writeFile(
      path.join(srcDir, "reexport.js"),
      `export * from "./star.js";
export { identity as renamedIdentity } from "./state.js";
globalThis.__reexportEvals = (globalThis.__reexportEvals || 0) + 1;
`
    ),
    writeFile(
      path.join(srcDir, "cjs.js"),
      `globalThis.__cjsEvals = (globalThis.__cjsEvals || 0) + 1;
module.exports = { cjsIdentity: { name: "cjs" }, flag: true };
`
    ),
    writeFile(
      path.join(srcDir, "eager.js"),
      `import { counter, increment, identity } from "./state.js";
import cjs from "./cjs.js";
import { renamedIdentity, starValue, starFn } from "./reexport.js";
globalThis.__eager = {
  identity,
  cjs,
  initialCounter: counter,
  getCounter: () => counter,
  increment,
  renamedIdentity,
  starValue,
  starFn
};
`
    ),
    writeFile(
      path.join(srcDir, "feature.js"),
      `import defaultTag, { counter, increment, identity } from "./state.js";
import cjs, { flag } from "./cjs.js";
import { renamedIdentity, starValue, starFn } from "./reexport.js";
globalThis.__chunkScreen = {
  mount() {},
  getCounter: () => counter,
  increment,
  identity,
  defaultTag,
  cjs,
  flag,
  renamedIdentity,
  starValue,
  starFn
};
`
    )
  ]);

  const eagerEntry = path.join(srcDir, "eager.js");
  const featureEntry = path.join(srcDir, "feature.js");
  const common = {
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: ["chrome56"],
    minify: true,
    metafile: true,
    absWorkingDir: fixtureDir
  };
  const [eagerAnalysis, featureAnalysis] = await Promise.all([
    build({ ...common, entryPoints: [eagerEntry], outfile: "eager.js" }),
    build({ ...common, entryPoints: [featureEntry], outfile: "feature.js" })
  ]);
  const eagerInputs = normalizeMetafileInputs(eagerAnalysis.metafile);
  const featureInputs = normalizeMetafileInputs(featureAnalysis.metafile);
  const sharedModuleIds = new Set(
    [...featureInputs.keys()].filter((moduleId) => eagerInputs.has(moduleId))
  );
  assert.ok(sharedModuleIds.has("src/state.js"));
  assert.ok(sharedModuleIds.has("src/cjs.js"));
  const eagerImportMap = buildImportMap(eagerAnalysis.metafile);
  const featureImportMap = buildImportMap(featureAnalysis.metafile);
  const neededExportsByModule = await collectSharedModuleExportNeeds({
    rootDir: fixtureDir,
    sharedModuleIds,
    chunkInputs: featureInputs,
    importMap: featureImportMap
  });
  const exposedModuleIds = new Set(neededExportsByModule.keys());
  const [eagerResult, featureResult] = await Promise.all([
    build({
      ...common,
      entryPoints: [eagerEntry],
      outfile: "eager.js",
      plugins: [
        await createSharedModuleExposePlugin({
          rootDir: fixtureDir,
          exposedModuleIds,
          importMap: eagerImportMap,
          neededExportsByModule
        })
      ]
    }),
    build({
      ...common,
      entryPoints: [featureEntry],
      outfile: "feature.js",
      plugins: [
        createSharedModuleImportPlugin({
          rootDir: fixtureDir,
          sharedModuleIds,
          exposedModuleIds,
          importMap: featureImportMap
        })
      ]
    })
  ]);

  return {
    fixtureDir,
    eagerCode: eagerResult.outputFiles[0].text,
    featureCode: featureResult.outputFiles[0].text
  };
}

test("classic route chunks share one module instance with eager and keep live bindings", async () => {
  const { fixtureDir, eagerCode, featureCode } = await buildSplitFixture();
  try {
    assert.equal(
      eagerCode.includes("UNUSED_SENTINEL_SHOULD_BE_TREESHAKEN"),
      false,
      "shared modules should only expose the exports the route chunk actually imports"
    );
    assert.equal(
      (eagerCode.match(/\b__stateEvals\s*=/g) || []).length,
      1,
      "the shared state module must be bundled once in the eager script"
    );
    assert.equal(
      featureCode.includes("__stateEvals"),
      false,
      "the route chunk must not evaluate a duplicate copy of the shared state module"
    );

    const sandbox = { console };
    vm.createContext(sandbox);
    vm.runInContext(eagerCode, sandbox, { filename: "eager.js" });
    vm.runInContext(featureCode, sandbox, { filename: "feature.js" });

    assert.equal(sandbox.__stateEvals, 1);
    assert.equal(sandbox.__starEvals, 1);
    assert.equal(sandbox.__reexportEvals, 1);
    assert.equal(sandbox.__cjsEvals, 1);
    assert.equal(sandbox.__chunkScreen.identity, sandbox.__eager.identity);
    assert.equal(sandbox.__chunkScreen.renamedIdentity, sandbox.__eager.identity);
    assert.equal(sandbox.__chunkScreen.cjs, sandbox.__eager.cjs);
    assert.equal(sandbox.__chunkScreen.flag, true);
    assert.equal(sandbox.__chunkScreen.starValue, 41);
    assert.equal(sandbox.__chunkScreen.starFn(), "star-fn");
    assert.equal(sandbox.__chunkScreen.defaultTag(), "default-tag");

    assert.equal(sandbox.__chunkScreen.getCounter(), 0);
    sandbox.__chunkScreen.increment(2);
    assert.equal(sandbox.__chunkScreen.getCounter(), 2);
    assert.equal(sandbox.__eager.getCounter(), 2, "live bindings stay in sync across bundles");
    sandbox.__eager.increment(3);
    assert.equal(sandbox.__chunkScreen.getCounter(), 5);
  } finally {
    await rm(fixtureDir, { recursive: true, force: true });
  }
});

test("built modern artifacts split every route chunk from eager as classic scripts", async () => {
  const [eagerSource, legacySource, loaderSource] = await Promise.all([
    readFile(path.join(distDir, "app.bundle.js"), "utf8"),
    readFile(path.join(distDir, "app.bundle.legacy.js"), "utf8"),
    readFile(path.join(rootDir, "js/ui/navigation/routeChunkLoader.js"), "utf8")
  ]);
  assert.ok(eagerSource.length > 0);
  assert.ok(legacySource.length > 0);
  assert.doesNotThrow(
    () => new vm.Script(eagerSource, { filename: "dist/app.bundle.js" }),
    "the eager modern bundle must remain a classic script"
  );

  assert.match(eagerSource, FUNCTION_WRAPPER, "the arrow wrapper is parsed twice on Chromium 56");

  const chunkSources = new Map();
  let chunkBytes = 0;
  for (const definition of ROUTE_CHUNK_DEFINITIONS) {
    const chunkSource = await readFile(path.join(distDir, definition.output), "utf8");
    chunkSources.set(definition.output, chunkSource);
    chunkBytes += Buffer.byteLength(chunkSource);
    assert.match(chunkSource, FUNCTION_WRAPPER, `${definition.output} needs the function wrapper`);
    assert.ok(
      Buffer.byteLength(chunkSource) > 2000,
      `route chunk ${definition.routeName} should contain route-only code`
    );
    assert.doesNotThrow(
      () => new vm.Script(chunkSource, { filename: `dist/${definition.output}` }),
      `route chunk ${definition.output} must load as a classic script from file://`
    );
    for (const registration of getRouteChunkRegistrations(definition)) {
      const creatorName = `create${registration.routeName[0].toUpperCase()}${registration.routeName.slice(1)}Route`;
      const createRoute = RouteChunkDescriptors[creatorName];
      assert.equal(typeof createRoute, "function", `${creatorName} should be exported`);
      const descriptor = createRoute();
      assert.equal(descriptor.__nuvioChunkedRoute, true);
      assert.equal(descriptor.routeName, registration.routeName);
      assert.equal(descriptor.chunkSrc, definition.output);
      assert.equal(descriptor.exportName, registration.exportName);
      const registrationPattern = new RegExp(
        `register\\("${registration.routeName}",\\{${registration.exportName}:`
      );
      assert.match(chunkSource, registrationPattern);
      assert.doesNotMatch(
        eagerSource,
        new RegExp(`register\\("${registration.routeName}"`),
        `${registration.routeName} must not be registered by the eager bundle`
      );
    }
  }

  const playerOnlyMarker = "PlayerScreen: P2P resolve failed";
  const chunkSource = chunkSources.get("chunks/player.js");
  assert.equal(eagerSource.includes(playerOnlyMarker), false);
  assert.equal(chunkSource.includes(playerOnlyMarker), true);
  assert.equal(legacySource.includes(playerOnlyMarker), true, "legacy bundle stays single-file");
  assert.match(chunkSource, /register\("player",\{PlayerScreen:/);
  assert.match(eagerSource, /__NUVIO_SHARED_MODULES__/);
  assert.match(chunkSource, /__NUVIO_SHARED_MODULES__/);
  assert.doesNotMatch(loaderSource, /type\s*=\s*["']module/);
  assert.doesNotMatch(loaderSource, /\bimport\s*\(/);
  assert.match(loaderSource, /createElement\("script"\)/);

  // Every hoisted overlap and shared registry entry stays in the eager graph;
  // the chunks still reference the shared registry rather than bundling it.
  assert.match(eagerSource, /\["js\/ui\/screens\/detail\/seasonNavigation\.js"\]=/);
  assert.match(
    chunkSources.get("chunks/detail.js"),
    /__NUVIO_SHARED_REQUIRE__\("js\/ui\/screens\/detail\/seasonNavigation\.js"\)/
  );
  assert.match(
    chunkSources.get("chunks/player.js"),
    /__NUVIO_SHARED_REQUIRE__\("js\/ui\/screens\/detail\/seasonNavigation\.js"\)/
  );

  // Compare against the equivalent unsplit modern bundle for this tree.
  const unsplitImports = [
    ...ROUTE_CHUNK_DEFINITIONS.map((definition) => `import "./${definition.entry}";`),
    'import "./js/app.js";'
  ].join("\n");
  const baseline = await build({
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: ["chrome56"],
    minify: true,
    absWorkingDir: rootDir,
    stdin: {
      resolveDir: rootDir,
      sourcefile: "unsplit-baseline.js",
      loader: "js",
      contents: `${unsplitImports}\n`
    },
    define: {
      "process.env.NODE_ENV": '"production"',
      __NUVIO_APP_VERSION__: JSON.stringify("1.6.3")
    }
  });
  const baselineBytes = baseline.outputFiles[0].text.length;
  const eagerBytes = Buffer.byteLength(eagerSource);
  assert.ok(
    eagerBytes < baselineBytes * 0.55,
    `eager bundle should shrink meaningfully (${eagerBytes} vs baseline ${baselineBytes})`
  );
  assert.ok(
    eagerBytes + chunkBytes <= baselineBytes * 1.05,
    `total modern JS should stay close to the unsplit baseline (${eagerBytes + chunkBytes} vs ${baselineBytes})`
  );
});

test("route chunk packaging and self-update wiring is present", async () => {
  const [tizenPackage, webOsPackage, vegaPackage, syncWrapper, selfUpdate] = await Promise.all([
    readFile(path.join(rootDir, "scripts/package-tizen.mjs"), "utf8"),
    readFile(path.join(rootDir, "scripts/package-webos.mjs"), "utf8"),
    readFile(path.join(rootDir, "scripts/vega-web-package.mjs"), "utf8"),
    readFile(path.join(rootDir, "scripts/sync-wrapper.mjs"), "utf8"),
    readFile(path.join(rootDir, "js/core/update/tizenSelfUpdate.js"), "utf8")
  ]);
  assert.match(tizenPackage, /copyDistFolder\("chunks"\)/);
  assert.match(tizenPackage, /distDir, "chunks"/);
  assert.match(webOsPackage, /distDir, "chunks"/);
  assert.match(webOsPackage, /cp\(distDir, appStageDir, \{ recursive: true \}\)/);
  assert.match(vegaPackage, /path\.startsWith\("chunks\/"\)/);
  assert.match(syncWrapper, /syncFolder\(targetDir, "chunks"\)/);
  assert.match(selfUpdate, /MODERN_CHUNK_PREFIX = "chunks\/"/);
  assert.match(selfUpdate, /legacyRuntime && path\.indexOf\(MODERN_CHUNK_PREFIX\) === 0/);
});

test("Tizen WGT includes the route chunk and update manifest", async () => {
  const tempOut = await mkdtemp(path.join(os.tmpdir(), "nuvio-wgt-chunks-"));
  try {
    await execFileAsync(
      process.execPath,
      [
        path.join(rootDir, "scripts/package-tizen.mjs"),
        "--outdir",
        tempOut,
        "--no-enginefs-service",
        "--no-plugin-service"
      ],
      { cwd: rootDir, maxBuffer: 16 * 1024 * 1024 }
    );
    const outputs = (await readdir(tempOut)).filter((name) => name.endsWith(".wgt"));
    assert.equal(outputs.length, 1);
    const zip = await JSZip.loadAsync(await readFile(path.join(tempOut, outputs[0])));
    assert.ok(zip.file("app.bundle.js"));
    assert.ok(zip.file("app.bundle.legacy.js"));
    const manifest = JSON.parse(await zip.file("update.json").async("string"));
    for (const definition of ROUTE_CHUNK_DEFINITIONS) {
      assert.ok(zip.file(definition.output), `WGT should include ${definition.output}`);
      assert.ok(
        manifest.files[definition.output],
        `update manifest should include ${definition.output}`
      );
    }
    assert.ok(manifest.files["app.bundle.js"]);
    const configXml = await zip.file("config.xml").async("string");
    assert.match(
      configXml,
      /<tizen:metadata\b[^>]*app_ui_type\/base_screen_resolution[^>]*value="extensive"/
    );
    const indexHtml = await zip.file("index.html").async("string");
    assert.match(indexHtml, /<meta name="viewport" content="width=device-width,/);
    assert.match(indexHtml, /tizen-ultrawide/);
  } finally {
    await rm(tempOut, { recursive: true, force: true });
  }
});
