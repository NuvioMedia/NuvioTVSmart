import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { cp, readFile, readdir, rm, writeFile } from "node:fs/promises";

const companion = (name) => fileURLToPath(new URL(`../vega/companion/${name}`, import.meta.url));
await build({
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
    url: companion("node.js"),
    zlib: companion("node.js"),
    fs: companion("node.js"),
    path: companion("node.js")
  }
});

const dist = new URL("../dist/", import.meta.url);
const assets = new URL("../vega/assets/", import.meta.url);
const html = await readFile(new URL("index.html", dist), "utf8");
const marker = "<head>";
if (!html.includes(marker)) throw new Error("Missing Smart document head");

// The Vega packager retains deleted assets across incremental builds.
for (const arch of ["armv7", "aarch64"]) {
  await rm(new URL(`../vega/build/private/vega/${arch}/Release/assets/`, import.meta.url), {
    recursive: true,
    force: true
  });
}
await rm(assets, { recursive: true, force: true });
await cp(dist, assets, { recursive: true, filter: (path) => !path.endsWith("/appinfo.json") });
await cp(
  new URL("../services/webos/runtime/dts/COPYING.LGPLv2.1", import.meta.url),
  new URL("FFmpeg-COPYING.LGPLv2.1", assets)
);
const syncWorker = new URL("assets/runtime/subtitle-autosync-worker.js", assets);
const syncSource = await readFile(syncWorker, "utf8");
await writeFile(
  syncWorker,
  `globalThis.__NUVIO_SUBTITLE_AUTOSYNC_WORKER_URL__ = URL.createObjectURL(new Blob([${JSON.stringify(syncSource)}], {type:"text/javascript"}));`
);
await writeFile(
  new URL("index.html", assets),
  html.replace(
    marker,
    marker +
      '\n    <script>window.__NUVIO_PLATFORM__ = "vega";</script><script src="assets/runtime/subtitle-autosync-worker.js"></script>'
  )
);

// A file:// page cannot start packaged workers, so ship the plugin worker and its
// QuickJS library as one script that publishes a Blob URL. Vega has wasm BigInt
// support and never needs the lowered MVP module.
const workerSources = [
  "assets/libs/quickjs-emscripten.global.js",
  "assets/runtime/plugin-worker.js"
];
const workerParts = await Promise.all(
  workerSources.map((name) => readFile(new URL(name, assets), "utf8"))
);
await writeFile(
  new URL("assets/runtime/plugin-worker-blob.js", assets),
  `globalThis.__NUVIO_PLUGIN_WORKER_URL__ = URL.createObjectURL(new Blob([${JSON.stringify(
    workerParts.join("\n;\n")
  )}], { type: "text/javascript" }));\n`
);
for (const name of [...workerSources, "assets/libs/quickjs-mvp.wasm"]) {
  await rm(new URL(name, assets));
}

// fetch() cannot read packaged files from a file:// page (see vegaFetch.js).
const fetchedFile = new URL("assets/libs/libbitsub_bg.wasm", assets);
await writeFile(
  new URL("assets/libs/libbitsub_bg.wasm.js", assets),
  `document.currentScript.base64 = "${await readFile(fetchedFile, "base64")}";\n`
);
await rm(fetchedFile);

// CSS masks cannot load files from a file:// page, so inline the player icons.
const playerChunk = new URL("chunks/player.js", assets);
let playerCode = await readFile(playerChunk, "utf8");
for (const [quoted, path] of new Set(
  playerCode.match(/"assets\/icons\/ic_player_\w+\.svg"/g)
).entries()) {
  const icon = await readFile(new URL(JSON.parse(path), assets), "base64");
  playerCode = playerCode.replaceAll(quoted, `"data:image/svg+xml;base64,${icon}"`);
}
await writeFile(playerChunk, playerCode);

// Nuvio Engine verifies HTTPS trackers against this list.
await cp(new URL("../services/plugin-ca.pem", import.meta.url), new URL("trackers-ca.pem", assets));

const locales = new URL("res/i18n/", assets);
for (const name of await readdir(locales)) {
  if (!name.endsWith(".json")) continue;
  const file = new URL(name, locales);
  const messages = JSON.parse(await readFile(file, "utf8"));
  await writeFile(
    new URL(name.replace(/\.json$/, ".js"), locales),
    "document.currentScript.messages = " + JSON.stringify(messages) + ";\n"
  );
  await rm(file);
}

await import("./vega-web-package.mjs");
