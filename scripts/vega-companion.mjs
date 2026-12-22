import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Bundles the services the shell shares with the other TVs, with stand-ins for
// the Node modules they require.
const companion = (name) => fileURLToPath(new URL(`../vega/companion/${name}`, import.meta.url));

export function buildCompanion(options = {}) {
  return build({
    entryPoints: [companion("index.js")],
    outfile: companion("bundle.js"),
    bundle: true,
    format: "cjs",
    target: "es2020",
    define: { process: "undefined" },
    inject: [companion("node.js")],
    alias: {
      http: companion("http.js"),
      https: companion("http.js"),
      net: companion("node.js"),
      os: companion("node.js"),
      url: companion("node.js"),
      zlib: companion("node.js"),
      fs: companion("node.js"),
      path: companion("node.js")
    },
    ...options
  });
}
