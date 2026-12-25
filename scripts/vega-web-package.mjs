import { createHash } from "node:crypto";
import { readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import JSZip from "jszip";

const root = new URL("../", import.meta.url);
const assets = new URL("vega/assets/", root);
const read = (file) => readFile(new URL(file, root));
const version = JSON.parse(await read("package.json")).version;

const zip = new JSZip();
const date = new Date("2024-01-01T00:00:00Z");
const add = (name, data) => zip.file(name, data, { date, createFolders: false });
const hash = createHash("sha256");
function include(name, bytes) {
  hash.update(name).update("\0").update(createHash("sha256").update(bytes).digest());
}

// Native code, packaged resources and the loader form the compatibility boundary.
// Generated web bundles and translations change independently of this boundary.
for (const dir of [
  "vega/src",
  "vega/engine/kepler",
  "vega/engine/src",
  "vega/engine/local",
  "vega/engine/compat"
]) {
  const files = await readdir(new URL(dir + "/", root), { recursive: true, withFileTypes: true });
  for (const file of files
    .filter((x) => x.isFile() && !/\.test\.mjs$|_test\.go$/.test(x.name))
    .map((x) => join(x.parentPath, x.name))
    .sort()) {
    include(relative(fileURLToPath(root), file), await readFile(file));
  }
}
for (const name of [
  "vega/index.js",
  "vega/app.json",
  "vega/package.json",
  "vega/manifest.toml",
  "vega/package-lock.json",
  "vega/engine/package-lock.json",
  "vega/engine/CMakeLists.txt",
  "vega/companion/bundle.js",
  "scripts/prepare-vega-engine.sh",
  "scripts/prepare-vega-audio.sh",
  "scripts/prepare-vega-local.sh",
  "scripts/prepare-vega-shaka.sh"
])
  include(name, await read(name));
const loader = await build({
  entryPoints: ["vega/update/bootstrap.js"],
  bundle: true,
  format: "iife",
  write: false,
  minify: true,
  target: "chrome95"
});
include("loader", loader.outputFiles[0].contents);
const entries = (await readdir(assets, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
  .map((entry) => relative(fileURLToPath(assets), join(entry.parentPath, entry.name)));
for (const path of entries.sort()) {
  if (
    path === "app.bundle.js" ||
    path.startsWith("chunks/") ||
    path === "css/bundle.css" ||
    path === "css/bundle-rtl.css" ||
    /^res\/i18n\/[\w-]+\.js$/.test(path)
  ) {
    add(path, await readFile(new URL(path, assets)));
  } else if (!path.startsWith("res/i18n/") && !path.includes(".legacy.")) {
    include(path, await readFile(new URL(path, assets)));
  }
}
const shell = hash.digest("hex").slice(0, 32);
const meta = { version, shell };
add("manifest.json", JSON.stringify(meta));
const index = new URL("index.html", assets);
const html = await readFile(index, "utf8");
const marker = /<script>\s*window\.NuvioBootGuard\.writeAppBundleScript\(true\);\s*<\/script>/;
if (!marker.test(html)) throw Error("Vega boot entry missing");
await writeFile(index, html.replace(marker, '<script defer src="vega-update.js"></script>'));
await writeFile(
  new URL("vega-update.js", assets),
  "window.__NUVIO_VEGA_BUILD__=" + JSON.stringify(meta) + ";\n" + loader.outputFiles[0].text
);
const output = new URL("vega/build/", root);
await mkdir(output, { recursive: true });
for (const name of await readdir(output))
  if (/^NuvioTV-Vega-UI-.*\.zip$/.test(name)) await rm(new URL(name, output));
const bytes = await zip.generateAsync({
  type: "nodebuffer",
  compression: "DEFLATE",
  compressionOptions: { level: 6 }
});
if (bytes.length > 12 * 1024 * 1024) throw Error("Vega UI archive exceeds update size limit");
await writeFile(new URL("NuvioTV-Vega-UI-" + version + "-" + shell + ".zip", output), bytes);
console.log("Vega web assets", version, shell, bytes.length);
