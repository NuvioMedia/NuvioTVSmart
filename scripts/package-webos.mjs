import { access, cp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { readAppMetadata, syncVersionFiles } from "./appMetadata.mjs";
import { compatibilityPolicy } from "./compatibilityPolicy.mjs";
import { runWebOsToolsBinary } from "./aresCli.mjs";
import { pruneCssFileForPlatform } from "./pruneCssForPlatform.mjs";
import { buildWebOsUiPlaneBootScript, buildWebOsUiPlaneCss } from "./webosUiPlaneCss.mjs";

const { prepatchWebOsMediaRuntimeCode } = createRequire(import.meta.url)(
  "../services/webos/src/serverHost.js"
);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

const cacheDir = path.join(rootDir, ".cache");
const stagingDir = path.join(cacheDir, "webos-package");
const appStageDir = path.join(stagingDir, "app");
const serviceStageDir = path.join(stagingDir, "space.nuvio.webos.service");
const pluginServiceStageDir = path.join(stagingDir, "space.nuvio.webos.plugin.service");

const appName = "Nuvio";
// LG recommends uploading two packages: 1920x1080 for UHD models and 1280x720
// for Full HD models, whose graphics canvas stops at 1280x720.
const DEFAULT_RESOLUTION = "1920x1080";
const SUPPORTED_RESOLUTIONS = new Set([DEFAULT_RESOLUTION, "1280x720"]);
const webOsServiceId = "space.nuvio.webos.service";
const webOsPluginServiceId = "space.nuvio.webos.plugin.service";
const webOsServiceSourceDir = path.join(rootDir, "services", "webos");
const webOsPluginServiceSourceDir = path.join(rootDir, "services", "webos", "plugin");
const webOsRuntimeScriptPath = "assets/libs/webOSTV.js";

async function assertDistExists() {
  try {
    await access(path.join(distDir, "app.bundle.js"), fsConstants.R_OK);
    await access(path.join(distDir, "app.bundle.legacy.js"), fsConstants.R_OK);
    await access(path.join(distDir, "core-js.legacy.bundle.js"), fsConstants.R_OK);
    await access(path.join(distDir, "appinfo.json"), fsConstants.R_OK);
  } catch {
    throw new Error(`Build output not found at ${distDir}. Run "npm run build" first.`);
  }
  const chunkEntries = await readdir(path.join(distDir, "chunks")).catch(() => []);
  if (!chunkEntries.some((name) => name.endsWith(".js"))) {
    throw new Error(
      `Route chunks not found in ${path.join(distDir, "chunks")}. Run "npm run build" first.`
    );
  }
}

async function pathExists(filePath) {
  try {
    await access(filePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function validateWebOsAppInfo(appInfo) {
  const requiredFields = ["id", "title", "type", "main", "icon", "version"];
  const missingField = requiredFields.find((field) => !String(appInfo?.[field] || "").trim());
  if (missingField) {
    throw new Error(`webOS appinfo.json is missing required field: ${missingField}`);
  }

  if (Object.prototype.hasOwnProperty.call(appInfo, "requiredVersion")) {
    throw new Error(
      "webOS appinfo.json contains unsupported requiredVersion metadata. " +
        "The app runtime compatibility gate is maintained in scripts/compatibilityPolicy.mjs."
    );
  }

  if (!/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(String(appInfo.iconColor || ""))) {
    throw new Error("webOS appinfo.json requires a valid iconColor in #RRGGBB or #RRGGBBAA form.");
  }

  if (String(appInfo.title).length > 20) {
    throw new Error("webOS appinfo.json title must be 20 characters or fewer.");
  }
  if (String(appInfo.appDescription || "").length > 60) {
    throw new Error("webOS appinfo.json appDescription must be 60 characters or fewer.");
  }

  const appId = String(appInfo.id);
  const services = Array.isArray(appInfo.services) ? appInfo.services : [];
  if (services.some((serviceId) => !String(serviceId).startsWith(`${appId}.`))) {
    throw new Error("webOS service IDs must begin with the application ID followed by a dot.");
  }
}

async function validatePngDimensions(filePath, expectedWidth, expectedHeight, label) {
  const image = await readFile(filePath);
  const isPng =
    image.length >= 24 &&
    image.readUInt32BE(0) === 0x89504e47 &&
    image.readUInt32BE(4) === 0x0d0a1a0a;
  if (
    !isPng ||
    image.readUInt32BE(16) !== expectedWidth ||
    image.readUInt32BE(20) !== expectedHeight
  ) {
    throw new Error(
      `${label} must be a PNG of exactly ${expectedWidth}x${expectedHeight}: ${filePath}`
    );
  }
}

async function validateOpaquePng(filePath, label) {
  const image = await readFile(filePath);
  const isPng =
    image.length >= 26 &&
    image.readUInt32BE(0) === 0x89504e47 &&
    image.readUInt32BE(4) === 0x0d0a1a0a;
  const colorType = isPng ? image.readUInt8(25) : -1;
  if (!isPng || colorType === 4 || colorType === 6) {
    throw new Error(`${label} must use an opaque PNG color type: ${filePath}`);
  }

  let offset = 8;
  while (offset + 12 <= image.length) {
    const chunkLength = image.readUInt32BE(offset);
    const chunkType = image.toString("ascii", offset + 4, offset + 8);
    if (chunkType === "tRNS") {
      throw new Error(`${label} must not contain a transparency chunk: ${filePath}`);
    }
    offset += chunkLength + 12;
  }
}

function validateWebOsServiceManifest(serviceManifest, expectedId = webOsServiceId) {
  if (String(serviceManifest?.id || "") !== expectedId) {
    throw new Error(`webOS services.json must use service id ${expectedId}.`);
  }

  const services = Array.isArray(serviceManifest?.services) ? serviceManifest.services : [];
  if (
    !services.length ||
    services.some(
      (service) =>
        !String(service?.name || "").startsWith(`${expectedId}.`) &&
        String(service?.name || "") !== expectedId
    )
  ) {
    throw new Error(
      "Every webOS services.json service name must begin with the application service ID."
    );
  }
}

async function resolveWebOsScriptPath(targetDir) {
  const webOsScriptPath = path.join(targetDir, webOsRuntimeScriptPath);
  if (!(await pathExists(webOsScriptPath))) {
    return "";
  }

  return webOsRuntimeScriptPath;
}

function buildWebOsIndexHtml({ resolution, webOsScriptPath = "" } = {}) {
  const webOsScriptTag = webOsScriptPath ? `  <script src="${webOsScriptPath}"></script>\n` : "";
  const compatibilityOptions = JSON.stringify({
    platform: "webos",
    minVersion: Number.parseInt(compatibilityPolicy.webOsRequiredVersion, 10),
    minChrome: compatibilityPolicy.legacyChromiumVersion,
    requiredLabel: `LG webOS ${compatibilityPolicy.webOsRequiredVersion}+ · Chromium ${compatibilityPolicy.legacyChromiumVersion}+ (${compatibilityPolicy.webOsSupportYear}+)`
  });

  return `<!DOCTYPE html>
<html lang="en" class="no-flex-gap no-css-grid no-css-math no-backdrop-filter no-aspect-ratio">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${appName}</title>
  <link rel="preload" as="image" href="assets/brand/ic_splash_logo.webp" />
  <script src="assets/runtime/webos-timezone-shim.js"></script>
  <script src="assets/runtime/legacy-features.js"></script>
  <script>
    ${buildWebOsUiPlaneBootScript()}
  </script>
</head>
<body>
  <script src="boot-guard.js"></script>
  <script>window.NuvioBootGuard.writeCoreJsScript(false);</script>
  <script>window.__NUVIO_PLATFORM__ = "webos"; window.__NUVIO_WEBOS_RESOLUTION__ = ${JSON.stringify(resolution)};</script>
  <script>window.__NUVIO_WEBOS_PLUGIN_SERVICE_ENABLED__ = true; window.__NUVIO_WEBOS_PLUGIN_SERVICE_ID__ = "${webOsPluginServiceId}";</script>
  <script src="nuvio.env.js"></script>
${webOsScriptTag}  <script>
    window.NuvioBootGuard.runCompatibilityGate(${compatibilityOptions}, function startNuvioApp() {
      window.NuvioBootGuard.loadScript(window.NuvioBootGuard.resolveAppBundle());
    });
  </script>
</body>
</html>
`;
}

async function stageApp(resolution) {
  const { version } = await readAppMetadata();
  await cp(distDir, appStageDir, { recursive: true });
  // libass is only used on Samsung TVs so far.
  await rm(path.join(appStageDir, "assets", "libs", "jassub"), { recursive: true });
  // Only Chromium 56 to 65 plays the intro from the JPEG sheets, and no webOS ships it.
  const brandDir = path.join(appStageDir, "assets", "brand");
  for (const name of await readdir(brandDir)) {
    if (/^splash\w*\.jpg$/.test(name)) await rm(path.join(brandDir, name));
  }
  // The mirrored stylesheet of right-to-left languages gets the same variants.
  for (const suffix of ["", "-rtl"]) {
    const bundleCssPath = path.join(appStageDir, "css", `bundle${suffix}.css`);
    const planeCssPath = path.join(appStageDir, "css", `bundle-plane${suffix}.css`);
    await pruneCssFileForPlatform(bundleCssPath, "webos");
    await writeFile(
      planeCssPath,
      await buildWebOsUiPlaneCss(await readFile(bundleCssPath, "utf8"), {
        from: bundleCssPath,
        to: planeCssPath
      }),
      "utf8"
    );
  }

  const appInfoPath = path.join(appStageDir, "appinfo.json");
  const appInfo = JSON.parse(await readFile(appInfoPath, "utf8"));
  appInfo.title = appName;
  appInfo.version = version;
  appInfo.resolution = resolution;
  appInfo.icon = "icon.png";
  appInfo.largeIcon = "largeIcon.png";
  appInfo.services = [webOsServiceId, webOsPluginServiceId];
  validateWebOsAppInfo(appInfo);
  await writeFile(appInfoPath, `${JSON.stringify(appInfo, null, 2)}\n`, "utf8");

  await Promise.all([
    validatePngDimensions(
      path.join(rootDir, "assets", "images", "icon.png"),
      80,
      80,
      "webOS small icon"
    ),
    validatePngDimensions(
      path.join(rootDir, "assets", "images", "largeIcon.png"),
      130,
      130,
      "webOS large icon"
    ),
    validateOpaquePng(path.join(rootDir, "assets", "images", "icon.png"), "webOS small icon"),
    validateOpaquePng(path.join(rootDir, "assets", "images", "largeIcon.png"), "webOS large icon"),
    validatePngDimensions(
      path.join(rootDir, "assets", "images", "splash.png"),
      1920,
      1080,
      "webOS splash image"
    ),
    cp(path.join(rootDir, "assets", "images", "icon.png"), path.join(appStageDir, "icon.png")),
    cp(
      path.join(rootDir, "assets", "images", "largeIcon.png"),
      path.join(appStageDir, "largeIcon.png")
    ),
    cp(path.join(rootDir, "assets", "images", "splash.png"), path.join(appStageDir, "splash.png"))
  ]);

  const webOsScriptPath = await resolveWebOsScriptPath(appStageDir);
  await writeFile(
    path.join(appStageDir, "index.html"),
    buildWebOsIndexHtml({ resolution, webOsScriptPath }),
    "utf8"
  );
}

async function stageService() {
  const packageJsonPath = path.join(webOsServiceSourceDir, "package.json");
  const servicesManifestPath = path.join(webOsServiceSourceDir, "services.json");
  const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8"));
  const servicesManifest = JSON.parse(await readFile(servicesManifestPath, "utf8"));
  validateWebOsServiceManifest(servicesManifest);

  await mkdir(path.join(serviceStageDir, "src"), { recursive: true });
  await mkdir(path.join(serviceStageDir, "runtime"), { recursive: true });
  await cp(
    path.join(webOsServiceSourceDir, "runtime", "dts"),
    path.join(serviceStageDir, "runtime", "dts"),
    { recursive: true }
  );

  await Promise.all([
    writeFile(
      path.join(serviceStageDir, "package.json"),
      `${JSON.stringify(packageJson, null, 2)}\n`,
      "utf8"
    ),
    writeFile(
      path.join(serviceStageDir, "services.json"),
      `${JSON.stringify(servicesManifest, null, 2)}\n`,
      "utf8"
    ),
    readFile(path.join(webOsServiceSourceDir, "runtime", "media-http.cjs"), "utf8").then((code) =>
      writeFile(
        path.join(serviceStageDir, "runtime", "media-http.cjs"),
        prepatchWebOsMediaRuntimeCode(code, "media-http.cjs"),
        "utf8"
      )
    ),
    cp(
      path.join(rootDir, "services", "tizen", "runtime", "usenet-provider-tune.cjs"),
      path.join(serviceStageDir, "runtime", "usenet-provider-tune.cjs")
    ),
    cp(path.join(rootDir, "services", "plugin-ca.pem"), path.join(serviceStageDir, "plugin-ca.pem"))
  ]);

  await build({
    entryPoints: [path.join(webOsServiceSourceDir, "src", "index.js")],
    outfile: path.join(serviceStageDir, "src", "media-service.js"),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: [`node${compatibilityPolicy.webOsServiceNodeVersion}`],
    external: ["webos-service"],
    logLevel: "silent"
  });
  await build({
    entryPoints: [path.join(webOsServiceSourceDir, "src", "entry.js")],
    outfile: path.join(serviceStageDir, "src", "index.js"),
    platform: "node",
    bundle: true,
    format: "cjs",
    target: ["es5"],
    external: ["webos-service", "./media-service.js"]
  });
}

async function stagePluginService() {
  const packageJsonPath = path.join(webOsPluginServiceSourceDir, "package.json");
  const servicesManifestPath = path.join(webOsPluginServiceSourceDir, "services.json");
  const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8"));
  const servicesManifest = JSON.parse(await readFile(servicesManifestPath, "utf8"));
  validateWebOsServiceManifest(servicesManifest, webOsPluginServiceId);

  await mkdir(path.join(pluginServiceStageDir, "src"), { recursive: true });
  await Promise.all([
    writeFile(
      path.join(pluginServiceStageDir, "package.json"),
      `${JSON.stringify(packageJson, null, 2)}\n`,
      "utf8"
    ),
    writeFile(
      path.join(pluginServiceStageDir, "services.json"),
      `${JSON.stringify(servicesManifest, null, 2)}\n`,
      "utf8"
    )
  ]);

  // The bundled HTTP client resolves its legacy TLS roots relative to __dirname.
  await cp(
    path.join(rootDir, "services", "plugin-ca.pem"),
    path.join(pluginServiceStageDir, "src", "plugin-ca.pem")
  );

  await build({
    entryPoints: [path.join(webOsPluginServiceSourceDir, "src", "index.js")],
    outfile: path.join(pluginServiceStageDir, "src", "index.js"),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: ["es5"],
    external: ["webos-service"],
    logLevel: "silent"
  });
}

function readRequestedResolution() {
  const argument = process.argv.find((value) => value.startsWith("--resolution="));
  const requested = String(
    argument
      ? argument.slice("--resolution=".length)
      : process.env.NUVIO_WEBOS_RESOLUTION || DEFAULT_RESOLUTION
  ).trim();
  if (!SUPPORTED_RESOLUTIONS.has(requested)) {
    throw new Error(
      `Unsupported webOS resolution "${requested}". Use one of: ${[...SUPPORTED_RESOLUTIONS].join(", ")}.`
    );
  }
  return requested;
}

async function packageWebOs(resolution) {
  await syncVersionFiles();
  await assertDistExists();

  console.log(`staging webOS package files (${resolution})...`);
  await rm(stagingDir, { recursive: true, force: true });
  await mkdir(stagingDir, { recursive: true });
  await Promise.all([stageApp(resolution), stageService(), stagePluginService()]);

  console.log("creating webOS IPK...");
  const { version } = await readAppMetadata();
  // Non-default resolutions pack into a scratch directory and then move out,
  // so neither build can overwrite the other's IPK.
  const outputDir =
    resolution === DEFAULT_RESOLUTION ? rootDir : path.join(cacheDir, "webos-package-out");
  if (outputDir !== rootDir) {
    await rm(outputDir, { recursive: true, force: true });
    await mkdir(outputDir, { recursive: true });
  }
  const packagedIpk = path.join(outputDir, `space.nuvio.webos_${version}_all.ipk`);
  try {
    await runWebOsToolsBinary("ares-package", [
      appStageDir,
      serviceStageDir,
      pluginServiceStageDir,
      "--outdir",
      outputDir
    ]);
  } catch (error) {
    if (await pathExists(packagedIpk)) {
      console.warn(
        `ares-package exited with an error, but ${packagedIpk} was created successfully. Continuing.`
      );
    } else {
      throw error;
    }
  }

  if (outputDir === rootDir) {
    return;
  }
  const resolutionIpk = path.join(rootDir, `space.nuvio.webos_${version}_${resolution}_all.ipk`);
  await rename(packagedIpk, resolutionIpk);
  console.log(`webOS ${resolution} package: ${resolutionIpk}`);
}

try {
  await packageWebOs(readRequestedResolution());
} catch (error) {
  console.error("\nwebOS packaging failed:");
  console.error(error);
  process.exit(1);
}
