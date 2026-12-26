import { cp, mkdir } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";

// JASSUB needs module workers and shared WASM memory, which Chromium 80 has.
const TARGET = ["chrome80"];

// Manual rendering uses neither: one polyfills video frame callbacks, the other
// downloads fonts from the internet.
const unusedDependencies = {
  name: "jassub-unused-dependencies",
  setup(builder) {
    builder.onResolve({ filter: /^(?:rvfc-polyfill|lfa-ponyfill)$/ }, ({ path: name }) => ({
      path: name,
      namespace: "unused"
    }));
    builder.onLoad({ filter: /.*/, namespace: "unused" }, () => ({
      contents: "export const queryRemoteFonts = async () => [];"
    }));
  }
};

/** Builds JASSUB (libass) into one folder, so packages without it can leave it out. */
export async function buildJassubRuntime({ rootDir, outputDir, minify = true }) {
  const packageDir = path.join(rootDir, "node_modules", "jassub");
  const sourceDir = path.join(packageDir, "dist");
  const options = { target: TARGET, minify, legalComments: "none" };
  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    build({
      ...options,
      stdin: {
        contents: 'import JASSUB from "jassub"; globalThis.JASSUB = JASSUB;',
        resolveDir: rootDir,
        sourcefile: "jassub-entry.js"
      },
      bundle: true,
      format: "iife",
      plugins: [unusedDependencies],
      // Only the lookups of default files read it, and the app names every file.
      define: { "import.meta.url": "undefined" },
      outfile: path.join(outputDir, "jassub.js")
    }),
    build({
      ...options,
      stdin: {
        // The worker does not get the polyfills of the page.
        contents:
          'import "core-js/modules/es.object.has-own.js"; import "jassub/dist/worker/worker.js";',
        resolveDir: rootDir,
        sourcefile: "jassub-worker-entry.js"
      },
      bundle: true,
      format: "esm",
      plugins: [unusedDependencies],
      outfile: path.join(outputDir, "worker.js")
    }),
    build({
      ...options,
      entryPoints: [path.join(sourceDir, "wasm", "jassub-worker.js")],
      format: "esm",
      outfile: path.join(outputDir, "jassub-worker.js")
    }),
    cp(
      path.join(sourceDir, "wasm", "jassub-worker.wasm"),
      path.join(outputDir, "jassub-worker.wasm")
    ),
    cp(path.join(sourceDir, "default.woff2"), path.join(outputDir, "LiberationSans-Regular.woff2")),
    cp(path.join(packageDir, "LICENSE"), path.join(outputDir, "jassub.LICENSE"))
  ]);
}
