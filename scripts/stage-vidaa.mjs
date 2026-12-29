import { cp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildRuntimeEnvScript } from "./envProperties.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const dir = root + "vidaa/dist";
await rm(dir, { recursive: true, force: true });
await mkdir(dir, { recursive: true });
for (const name of [
  "assets",
  "chunks",
  "css",
  "res",
  "app.bundle.js",
  "app.bundle.legacy.js",
  "core-js.bundle.js",
  "core-js.legacy.bundle.js",
  "boot-guard.js",
  "youtube-proxy.html"
]) {
  await cp(root + "dist/" + name, dir + "/web/" + name, { recursive: true });
}
const html = await readFile(root + "dist/index.html", "utf8");
if (!html.includes("<head>")) throw new Error("Missing HTML head");
await writeFile(
  dir + "/web/index.html",
  html.replace(
    "<head>",
    `<head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; object-src 'none'; form-action 'none'; base-uri 'none'">
    <script>window.__NUVIO_PLATFORM__ = "vidaa";</script>
    <script src="preview.js"></script>`
  )
);
// A portable test build must never include a developer's local configuration.
await writeFile(
  dir + "/web/nuvio.env.js",
  buildRuntimeEnvScript({ NUVIO_SUPABASE_URL: "https://offline.invalid" })
);
await cp(root + "vidaa/service.cjs", dir + "/service.cjs");
await cp(root + "vidaa/preview.js", dir + "/web/preview.js");
execFileSync("sh", [root + "vidaa/media.sh"], { stdio: "inherit" });
console.log("VIDAA lab build: node vidaa/dist/service.cjs");
