import { cp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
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
  html.replace("<head>", '<head>\n    <script>window.__NUVIO_PLATFORM__ = "vidaa";</script>')
);
// A portable test build must never include a developer's local configuration.
await writeFile(
  dir + "/web/nuvio.env.js",
  buildRuntimeEnvScript({ NUVIO_SUPABASE_URL: "https://offline.invalid" })
);
await cp(root + "vidaa/service.cjs", dir + "/service.cjs");
console.log("VIDAA lab build: node vidaa/dist/service.cjs");
