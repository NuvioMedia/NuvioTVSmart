import { stagePlayerIcons } from "./vega-player-icons.mjs";
import { buildCompanion } from "./vega-companion.mjs";
import { cp, readFile, readdir, rm, writeFile } from "node:fs/promises";

await buildCompanion();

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
await cp(dist, assets, {
  recursive: true,
  filter: (path) => !/\/(appinfo\.json|splash\w*\.jpg)$/.test(path)
});
// libass is only used on Samsung TVs so far.
await rm(new URL("assets/libs/jassub/", assets), { recursive: true });
await cp(
  new URL("../services/webos/runtime/dts/COPYING.LGPLv2.1", import.meta.url),
  new URL("FFmpeg-COPYING.LGPLv2.1", assets)
);
const blobWorkers = {
  "assets/runtime/subtitle-autosync-worker.js": "__NUVIO_SUBTITLE_AUTOSYNC_WORKER_URL__",
  "assets/runtime/artwork-palette-worker.js": "__NUVIO_ARTWORK_PALETTE_WORKER_URL__"
};
for (const [name, global] of Object.entries(blobWorkers)) {
  const file = new URL(name, assets);
  const source = await readFile(file, "utf8");
  await writeFile(
    file,
    `globalThis.${global} = URL.createObjectURL(new Blob([${JSON.stringify(source)}], {type:"text/javascript"}));`
  );
}
await writeFile(
  new URL("index.html", assets),
  html.replace(
    marker,
    `${marker}\n    <script>window.__NUVIO_PLATFORM__ = "vega";</script>${Object.keys(blobWorkers)
      .map((name) => `<script src="${name}"></script>`)
      .join("")}`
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
await stagePlayerIcons(assets);

// The launcher icon named in manifest.toml.
await cp(
  new URL("../vega/shell-icons/app_icon.png", import.meta.url),
  new URL("image/app_icon.png", assets)
);

// Nuvio Engine verifies HTTPS trackers against this list.
await cp(new URL("../services/plugin-ca.pem", import.meta.url), new URL("trackers-ca.pem", assets));

// Vega reads res/i18n only. Without the source strings, a new text does not
// change the shell hash and block UI-only updates.
await rm(new URL("res/values/", assets), { recursive: true });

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
