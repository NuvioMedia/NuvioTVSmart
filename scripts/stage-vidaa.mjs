import { writeVidaaManifest } from "./vidaa-manifest.mjs";
import { build } from "esbuild";
import { stageEngine } from "./vidaa-engine.mjs";
import { readEnvProperties } from "./envProperties.mjs";
import { cp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildRuntimeEnvScript } from "./envProperties.mjs";
import { buildVidaaUiPlaneBootScript, buildVidaaUiPlaneCss } from "./vidaa-ui-plane.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const dir = root + "services/vidaa/runtime";
const { env } = await readEnvProperties({ rootDir: root });
if (!env.NUVIO_SUPABASE_URL || !env.NUVIO_SUPABASE_ANON_KEY) {
  throw Error(
    "Set NUVIO_LOCAL_PROPERTIES to the configured Smart properties file before packaging VIDAA."
  );
}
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
for (const name of ["bundle.css", "bundle-rtl.css"]) {
  const file = dir + "/web/css/" + name;
  await writeFile(
    file,
    await buildVidaaUiPlaneCss(await readFile(file, "utf8"), { from: file, to: file })
  );
}
const html = await readFile(root + "dist/index.html", "utf8");
if (!html.includes("<head>")) throw new Error("Missing HTML head");
const viewport = /<meta\s+name="viewport"\s+content="[^"]*"\s*\/?>/;
if (!viewport.test(html)) throw new Error("Missing viewport meta");
const vidaaHtml = html
  .replace(
    viewport,
    '<meta name="viewport" content="width=1920, height=1080, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />'
  )
  .replace(
    "<head>",
    '<head><script>window.__NUVIO_PLATFORM__="vidaa";</script><script>' +
      buildVidaaUiPlaneBootScript() +
      "</script>"
  );
await writeFile(dir + "/web/index.html", vidaaHtml);
await writeFile(dir + "/web/nuvio.env.js", buildRuntimeEnvScript(env), { mode: 0o600 });
await cp(root + "services/vidaa/update.html", dir + "/web/update.html");
await cp(root + "services/vidaa/update-tool.cjs", dir + "/update-tool.cjs");
await cp(root + "services/vidaa/update-lock.cjs", dir + "/update-lock.cjs");
// One self-contained entry: VIDAA's app manager resolves require() differently from Node.
await build({
  entryPoints: [root + "services/vidaa/tv-service.cjs"],
  platform: "node",
  target: "node20",
  format: "cjs",
  bundle: true,
  outfile: dir + "/service.cjs"
});
await stageEngine(root, dir);
await build({
  entryPoints: [root + "services/vidaa/subtitle-worker.cjs"],
  platform: "node",
  target: "node20",
  format: "cjs",
  bundle: true,
  outfile: dir + "/subtitle-worker.cjs"
});
await cp(root + "node_modules/ipaddr.js/LICENSE", dir + "/ipaddr.LICENSE");
await writeVidaaManifest(dir, JSON.parse(await readFile(root + "package.json", "utf8")).version);
console.log("Private local build: node services/vidaa/runtime/service.cjs");
