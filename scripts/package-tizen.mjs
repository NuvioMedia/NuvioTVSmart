import { access, cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuildBuild, transform as esbuildTransform } from "esbuild";
import JSZip from "jszip";
import { readAppMetadata, syncVersionFiles } from "./appMetadata.mjs";
import { compatibilityPolicy } from "./compatibilityPolicy.mjs";
import { writeRuntimeEnvScriptFile } from "./envProperties.mjs";
import { pruneCssFileForPlatform } from "./pruneCssForPlatform.mjs";
import {
  TIZEN_BASE_SCREEN_RESOLUTION_METADATA_XML,
  buildTizenViewportHead
} from "../js/platform/tizen/tizenViewport.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const cacheDir = path.join(rootDir, ".cache");
const stagingDir = path.join(cacheDir, "tizen-package");
const signedOutputDir = path.join(cacheDir, "tizen-signed-output");
const requireConfiguredRuntimeEnv = /^(1|true|yes|on)$/i.test(
  String(process.env.NUVIO_REQUIRE_LOCAL_PROPERTIES || "")
);
const requireFromRoot = createRequire(import.meta.url);

const appName = "Nuvio";
const defaultTizenPackageId = "NuvioTV001";
const defaultTizenAppId = "NuvioTV001.NuvioTV";
const defaultWidgetUri = "https://nuvio.tv";
const tizenEngineFsServiceRelativePath = "services/tizen/enginefs-service.js";
const tizenEngineFsRuntimeDirRelativePath = "services/tizen/runtime";
const tizenPluginServiceRelativePath = "services/tizen/plugin-service.js";
const tizenPluginServiceSourceRelativePath = "services/plugin-http.cjs";
// Mozilla root store for the Node 4 service runtime of Tizen 5.5 (see plugin-http.cjs).
const tizenPluginServiceCaRelativePath = "services/plugin-ca.pem";
const tizenEngineFsServicePort = 2710;
// Self-update (js/core/update/tizenSelfUpdate.js). These files come only from
// the installer; every other packaged file can be replaced on the TV.
const selfUpdateLoaderRelativePath = "update-loader.js";
const selfUpdateManifestRelativePath = "update.json";
const selfUpdateShellPaths = ["index.html", "config.xml", "icon.png", selfUpdateLoaderRelativePath];
// Raise when a release can no longer run behind an older installed shell
// (index.html, update-loader.js, config.xml): those TVs then keep the installer prompt.
const selfUpdateMinShell = 2;
const tizenPluginServicePort = 2711;

function buildTizenServiceBridgeMarkup(enabled) {
  if (!enabled) return "";
  // Keep the WRT service import inline, matching Samsung's Web Service example.
  return `  <script type="module">
    import * as service from "wrt:service";
    if (typeof window !== "undefined") {
      window.__NUVIO_TIZEN_WRT_SERVICE__ = service;
    }
  </script>\n`;
}

function isTruthy(value) {
  return /^(1|true|yes|on)$/i.test(String(value || ""));
}

function normalizeVersion(version) {
  const parts = String(version || "0.0.0")
    .replace(/^v/i, "")
    .split(".")
    .map((part) => String(Number.parseInt(part, 10) || 0));
  while (parts.length < 3) {
    parts.push("0");
  }
  return parts.slice(0, 3).join(".");
}

async function pathExists(filePath) {
  try {
    await access(filePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function assertDistExists() {
  try {
    await access(path.join(distDir, "app.bundle.js"), fsConstants.R_OK);
    await access(path.join(distDir, "app.bundle.legacy.js"), fsConstants.R_OK);
    await access(path.join(distDir, "core-js.legacy.bundle.js"), fsConstants.R_OK);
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

function buildConfigXml({
  appId,
  packageId,
  version,
  includeEngineFsService,
  includePluginService,
  selfUpdate = false,
  serviceMetadataXml = ""
}) {
  const engineFsServiceId = `${packageId}.EngineFsService`;
  const pluginServiceId = `${packageId}.PluginService`;
  const hasLocalService = includeEngineFsService || includePluginService;
  const serviceFeature = hasLocalService
    ? '  <feature name="http://tizen.org/feature/web.service"/>\n'
    : "";
  const applicationLaunchPrivilege = hasLocalService
    ? '  <tizen:privilege name="http://tizen.org/privilege/application.launch"/>\n'
    : "";
  // The app writes downloaded updates into its private storage (wgt-private).
  const filesystemPrivileges = selfUpdate
    ? '  <tizen:privilege name="http://tizen.org/privilege/filesystem.read"/>\n' +
      '  <tizen:privilege name="http://tizen.org/privilege/filesystem.write"/>\n'
    : "";
  const serviceMetadata = serviceMetadataXml ? `\n    ${serviceMetadataXml}` : "";
  const engineFsService = includeEngineFsService
    ? `  <tizen:service id="${engineFsServiceId}" type="ui" auto-restart="false" on-boot="false">
    <tizen:content src="${tizenEngineFsServiceRelativePath}"/>${serviceMetadata}
    <tizen:name>Nuvio EngineFS Service</tizen:name>
    <tizen:icon src="icon.png"/>
    <tizen:description>Local torrent streaming service for Nuvio Tizen playback</tizen:description>
    <tizen:category name="http://tizen.org/category/service"/>
  </tizen:service>
`
    : "";
  const pluginService = includePluginService
    ? `  <tizen:service id="${pluginServiceId}" type="ui" auto-restart="false" on-boot="false">
    <tizen:content src="${tizenPluginServiceRelativePath}"/>
    <tizen:name>Nuvio Plugin Network Service</tizen:name>
    <tizen:icon src="icon.png"/>
    <tizen:description>Bounded network service for Nuvio JavaScript plugins</tizen:description>
    <tizen:category name="http://tizen.org/category/service"/>
  </tizen:service>
`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<widget xmlns:tizen="http://tizen.org/ns/widgets" xmlns="http://www.w3.org/ns/widgets" id="${defaultWidgetUri}" version="${version}" viewmodes="maximized">
  <access origin="*" subdomains="true"/>
  <tizen:application id="${appId}" package="${packageId}" required_version="${compatibilityPolicy.tizenInstallMinimumVersion}"/>
  <author href="${defaultWidgetUri}">Nuvio</author>
  <content src="index.html"/>
  <feature name="http://tizen.org/feature/screen.size.all"/>
${TIZEN_BASE_SCREEN_RESOLUTION_METADATA_XML}
${serviceFeature}  <icon src="icon.png"/>
  <name>${appName}</name>
  <tizen:privilege name="http://tizen.org/privilege/internet"/>
  <tizen:privilege name="http://tizen.org/privilege/unlimitedstorage"/>
${filesystemPrivileges}${applicationLaunchPrivilege}  <tizen:privilege name="http://developer.samsung.com/privilege/network.public"/>
  <tizen:privilege name="http://tizen.org/privilege/tv.inputdevice"/>
${engineFsService}${pluginService}  <tizen:profile name="tv-samsung"/>
  <tizen:setting screen-orientation="landscape" context-menu="enable" background-support="disable" encryption="disable" install-location="auto"/>
</widget>
`;
}

/*
 * EngineFS is part of the supported TV application, including the Store
 * package. Do not silently publish a Store build without the local service:
 * that would make P2P disappear from otherwise capable Tizen TVs.
 *
 * Optional service metadata is still accepted for a Seller Office request,
 * but it is never invented or required by this package script.
 */
function validateStoreServiceOptions({
  includeEngineFsService,
  includePluginService,
  storeBuild,
  serviceMetadataXml
}) {
  if (storeBuild && !includeEngineFsService) {
    throw new Error(
      "Tizen Store packaging must include the local EngineFS service so supported TVs retain torrent/P2P playback. " +
        "Remove --no-enginefs-service and do not set TIZEN_INCLUDE_ENGINEFS_SERVICE=false."
    );
  }

  if (storeBuild && !includePluginService) {
    throw new Error(
      "Tizen Store packaging must include the local Plugin Network service so JS plugins fail closed only on unsupported TVs. " +
        "Remove --no-plugin-service and do not set TIZEN_INCLUDE_PLUGIN_SERVICE=false."
    );
  }

  if (serviceMetadataXml && !/^<tizen:metadata\b[\s\S]*\/>$/.test(serviceMetadataXml)) {
    throw new Error(
      "TIZEN_SERVICE_METADATA_XML must contain one self-closing <tizen:metadata .../> element."
    );
  }
}

function buildIndexHtml({
  includeEngineFsService = false,
  includePluginService = false,
  selfUpdate = false
} = {}) {
  const pluginServiceBridge = buildTizenServiceBridgeMarkup(
    includeEngineFsService || includePluginService
  );
  return `<!DOCTYPE html>
<html lang="en" class="no-flex-gap no-css-grid no-css-math no-backdrop-filter no-aspect-ratio">
<head>
  <meta charset="UTF-8" />
${buildTizenViewportHead()}
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${appName}</title>
  <script src="$WEBAPIS/webapis/webapis.js"></script>
${selfUpdate ? `  <script src="${selfUpdateLoaderRelativePath}"></script>\n` : ""}  <script src="assets/runtime/legacy-features.js"></script>
${pluginServiceBridge}  <link rel="stylesheet" href="css/bundle.css" />
</head>
<body>
  <script src="boot-guard.js"></script>
  <!-- Deferred like main.js: keeps document order (core-js runs before main.js
       loads the app bundle) without parser-blocking first paint on single-core TVs. -->
  <script>window.NuvioBootGuard.writeCoreJsScript(true);</script>
  <script defer src="main.js" onerror="window.NuvioBootGuard &amp;&amp; window.NuvioBootGuard.scriptFailed(this.src)"></script>
</body>
</html>
`;
}

function buildMainJs({ packageId, includeEngineFsService, includePluginService }) {
  const engineFsServiceId = `${packageId}.EngineFsService`;
  const pluginServiceId = `${packageId}.PluginService`;
  const configuredServiceId = includeEngineFsService ? engineFsServiceId : "";
  const configuredPluginServiceId = includePluginService ? pluginServiceId : "";
  const compatibilityOptions = JSON.stringify({
    platform: "tizen",
    minVersion: Number.parseInt(compatibilityPolicy.tizenRequiredVersion, 10),
    minChrome: compatibilityPolicy.legacyChromiumVersion,
    requiredLabel: `Samsung Tizen ${compatibilityPolicy.tizenRequiredVersion}+ · Chromium ${compatibilityPolicy.legacyChromiumVersion}+ (${compatibilityPolicy.tizenSupportYear}+)`
  });
  return `window.__NUVIO_PLATFORM__ = "tizen";
window.__NUVIO_TIZEN_ENGINEFS_SERVICE_ENABLED__ = ${includeEngineFsService};
window.__NUVIO_TIZEN_ENGINEFS_SERVICE_ID__ = ${JSON.stringify(configuredServiceId)};
window.__NUVIO_TIZEN_PLUGIN_SERVICE_ENABLED__ = ${includePluginService};
window.__NUVIO_TIZEN_PLUGIN_SERVICE_ID__ = ${JSON.stringify(configuredPluginServiceId)};

var tvInput = window.tizen && window.tizen.tvinputdevice;
if (tvInput && typeof tvInput.registerKey === "function") {
  // Registered once here, before the app bundle loads, so the keys work during
  // the compatibility gate. The Tizen adapter skips its own registration when
  // this flag is set (the two lists used to overlap on eight media keys).
  [
    "Back",
    "Return",
    "Info",
    "MediaPlay",
    "MediaPause",
    "MediaPlayPause",
    "MediaStop",
    "MediaFastForward",
    "MediaRewind",
    "MediaTrackPrevious",
    "MediaTrackNext"
  ].forEach(function registerKey(keyName) {
    try {
      tvInput.registerKey(keyName);
    } catch (_) {}
  });
  window.__NUVIO_TIZEN_MEDIA_KEYS_REGISTERED__ = true;
}

function loadScript(src) {
  var script = document.createElement("script");
  script.async = false;
  script.src = src;
  script.defer = false;
  script.onerror = function handleStartupScriptError() {
    if (window.NuvioBootGuard) {
      window.NuvioBootGuard.scriptFailed(src);
    }
  };
  if (window.NuvioBootGuard) {
    window.NuvioBootGuard.stage("Loading " + src);
  }
  document.body.appendChild(script);
}

function startNuvioApp() {
  loadScript("nuvio.env.js");
  // assets/libs/qrcode-generator.js is loaded on demand by the QR screens.
  loadScript(window.NuvioBootGuard.resolveAppBundle());
}

if (window.NuvioBootGuard && typeof window.NuvioBootGuard.runCompatibilityGate === "function") {
  window.NuvioBootGuard.runCompatibilityGate(${compatibilityOptions}, startNuvioApp);
} else {
  startNuvioApp();
}
`;
}

async function stageTizenEngineFsService() {
  const serviceDir = path.join(stagingDir, "services", "tizen");
  await mkdir(serviceDir, { recursive: true });
  await Promise.all([
    cp(
      path.join(rootDir, "services", "tizen", "enginefs-service.js"),
      path.join(stagingDir, tizenEngineFsServiceRelativePath)
    ),
    cp(
      path.join(rootDir, "services", "tizen", "service-refresh-watch.cjs"),
      path.join(stagingDir, "services", "tizen", "service-refresh-watch.cjs")
    ),
    cp(
      path.join(rootDir, "services", "tizen", "runtime"),
      path.join(stagingDir, tizenEngineFsRuntimeDirRelativePath),
      { recursive: true }
    ),
    // The media and subtitle readers verify HTTPS against these roots on
    // Node 4.4.3 (#1984), also when the plugin service is not packaged.
    cp(
      path.join(rootDir, tizenPluginServiceCaRelativePath),
      path.join(stagingDir, tizenPluginServiceCaRelativePath)
    )
  ]);
  // The Tizen 5 web service runtime may not expose Node's Module loader
  // helpers. enginefs-service.js then falls back to require() on this file,
  // so ship the patched runtime itself instead of relying on runtime rewriting.
  const { buildTizenMediaRuntimeSource } = requireFromRoot(
    path.join(rootDir, "services", "tizen", "runtime", "tizen-media-runtime-patch.cjs")
  );
  const stagedMediaRuntimePath = path.join(
    stagingDir,
    `${tizenEngineFsRuntimeDirRelativePath}/media-http.cjs`
  );
  await writeFile(
    stagedMediaRuntimePath,
    buildTizenMediaRuntimeSource(
      await readFile(stagedMediaRuntimePath, "utf8"),
      stagedMediaRuntimePath
    ),
    "utf8"
  );
  // The source runtime keeps a small alias so it can be tested in-place. A
  // Tizen package must contain the transpiled ES5/Node 4-compatible parser
  // because Tizen 5.0/5.5 runs EngineFS on legacy Node and the webOS source
  // tree is not part of the WGT.
  const bitmapSubtitlesSource = await readFile(
    path.join(rootDir, "services", "webos", "src", "bitmapSubtitles.js"),
    "utf8"
  );
  const transpiledParser = await esbuildTransform(bitmapSubtitlesSource, {
    loader: "js",
    target: "es2015",
    format: "cjs"
  });
  await writeFile(
    path.join(
      stagingDir,
      `${tizenEngineFsRuntimeDirRelativePath}/embedded-text-subtitle-parser.cjs`
    ),
    transpiledParser.code,
    "utf8"
  );
  // DTS/TrueHD to AC3 conversion shares the webOS service module. Tizen 5.0
  // runs it on Node 4.4.3: keep ES2015 and lower what that Node cannot parse.
  await esbuildBuild({
    entryPoints: [path.join(rootDir, "services", "webos", "src", "audioTranscode.js")],
    outfile: path.join(stagingDir, `${tizenEngineFsRuntimeDirRelativePath}/audio-transcode.cjs`),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "es2015",
    supported: { "default-argument": false, destructuring: false, "rest-argument": false },
    banner: { js: '"use strict";' },
    logLevel: "silent"
  });
  await cp(
    path.join(rootDir, "services", "webos", "runtime", "dts"),
    path.join(stagingDir, `${tizenEngineFsRuntimeDirRelativePath}/dts`),
    { recursive: true }
  );
}

async function stageTizenPluginService() {
  await mkdir(path.join(stagingDir, "services"), { recursive: true });
  await Promise.all([
    cp(
      path.join(rootDir, tizenPluginServiceRelativePath),
      path.join(stagingDir, tizenPluginServiceRelativePath)
    ),
    cp(
      path.join(rootDir, "services/tizen/service-refresh-watch.cjs"),
      path.join(stagingDir, "services/tizen/service-refresh-watch.cjs")
    ),
    cp(
      path.join(rootDir, "services/custom-poster-config.cjs"),
      path.join(stagingDir, "services/custom-poster-config.cjs")
    ),
    cp(
      path.join(rootDir, "services/subtitle-font-upload.cjs"),
      path.join(stagingDir, "services/subtitle-font-upload.cjs")
    ),
    cp(
      path.join(rootDir, "services/phone-config.cjs"),
      path.join(stagingDir, "services/phone-config.cjs")
    ),
    cp(
      path.join(rootDir, "services/lan-address.cjs"),
      path.join(stagingDir, "services/lan-address.cjs")
    ),
    cp(
      path.join(rootDir, tizenPluginServiceSourceRelativePath),
      path.join(stagingDir, tizenPluginServiceSourceRelativePath)
    ),
    cp(
      path.join(rootDir, tizenPluginServiceCaRelativePath),
      path.join(stagingDir, tizenPluginServiceCaRelativePath)
    )
  ]);
}

async function copyDistFolder(folderName) {
  const source = path.join(distDir, folderName);
  if (!(await pathExists(source))) {
    return;
  }
  await cp(source, path.join(stagingDir, folderName), { recursive: true });
}

async function stagePackage({
  appId,
  packageId,
  version,
  envSourcePath,
  includeEngineFsService,
  includePluginService,
  storeBuild,
  serviceMetadataXml
}) {
  // Store builds are updated by the Samsung store only.
  const selfUpdate = !storeBuild;
  await rm(stagingDir, { recursive: true, force: true });
  await mkdir(stagingDir, { recursive: true });

  await Promise.all([
    copyDistFolder("assets"),
    copyDistFolder("chunks"),
    copyDistFolder("css"),
    copyDistFolder("res"),
    cp(path.join(distDir, "app.bundle.js"), path.join(stagingDir, "app.bundle.js")),
    cp(path.join(distDir, "app.bundle.legacy.js"), path.join(stagingDir, "app.bundle.legacy.js")),
    cp(path.join(distDir, "core-js.bundle.js"), path.join(stagingDir, "core-js.bundle.js")),
    cp(
      path.join(distDir, "core-js.legacy.bundle.js"),
      path.join(stagingDir, "core-js.legacy.bundle.js")
    ),
    cp(path.join(distDir, "boot-guard.js"), path.join(stagingDir, "boot-guard.js")),
    cp(path.join(distDir, "youtube-proxy.html"), path.join(stagingDir, "youtube-proxy.html")),
    cp(path.join(rootDir, "assets", "images", "tizenIcon.png"), path.join(stagingDir, "icon.png")),
    writeFile(
      path.join(stagingDir, "config.xml"),
      buildConfigXml({
        appId,
        packageId,
        version,
        includeEngineFsService,
        includePluginService,
        selfUpdate,
        serviceMetadataXml
      }),
      "utf8"
    ),
    writeFile(
      path.join(stagingDir, "index.html"),
      buildIndexHtml({ includeEngineFsService, includePluginService, selfUpdate }),
      "utf8"
    ),
    writeFile(
      path.join(stagingDir, "main.js"),
      buildMainJs({
        packageId,
        includeEngineFsService,
        includePluginService
      }),
      "utf8"
    )
  ]);
  await pruneCssFileForPlatform(path.join(stagingDir, "css", "bundle.css"), "tizen");
  await pruneCssFileForPlatform(path.join(stagingDir, "css", "bundle-rtl.css"), "tizen");
  // webOS-only library; nothing in the Tizen package references it.
  await rm(path.join(stagingDir, "assets", "libs", "webOSTV.js"), { force: true });
  if (includeEngineFsService) {
    await stageTizenEngineFsService();
  }
  if (includePluginService) {
    await stageTizenPluginService();
  }

  if (envSourcePath) {
    await writeRuntimeEnvScriptFile(path.join(stagingDir, "nuvio.env.js"), {
      rootDir,
      sourcePath: envSourcePath
    });
  } else {
    await cp(path.join(distDir, "nuvio.env.js"), path.join(stagingDir, "nuvio.env.js"));
  }

  if (selfUpdate) {
    if (includeEngineFsService || includePluginService) {
      await cp(
        path.join(__dirname, "tizen-service-loader.cjs"),
        path.join(stagingDir, "services/tizen/loader.cjs")
      );
      for (const [name, enabled] of [
        ["enginefs", includeEngineFsService],
        ["plugin", includePluginService]
      ]) {
        if (!enabled) continue;
        const entry = path.join(stagingDir, "services/tizen", name + "-service.js");
        await cp(entry, entry.replace(/\.js$/, ".cjs"));
        await writeFile(
          entry,
          (name === "enginefs" ? 'process.env.PORT = process.env.PORT || "2710";\n' : "") +
            'module.exports = require("./loader.cjs")(' +
            JSON.stringify(name) +
            ", " +
            JSON.stringify(version) +
            ");\n"
        );
      }
    }
    const loader = await readFile(path.join(__dirname, "tizen-update-loader.js"), "utf8");
    await writeFile(
      path.join(stagingDir, selfUpdateLoaderRelativePath),
      loader.replace("__NUVIO_PACKAGE_VERSION__", version),
      "utf8"
    );
  }

  if (await pathExists(path.join(distDir, "app.bundle.js.map"))) {
    await cp(path.join(distDir, "app.bundle.js.map"), path.join(stagingDir, "app.bundle.js.map"));
  }
  if (await pathExists(path.join(distDir, "app.bundle.legacy.js.map"))) {
    await cp(
      path.join(distDir, "app.bundle.legacy.js.map"),
      path.join(stagingDir, "app.bundle.legacy.js.map")
    );
  }
}

async function listFiles(dir, baseDir = dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(fullPath, baseDir)));
    } else if (entry.isFile() && entry.name !== ".DS_Store") {
      files.push(path.relative(baseDir, fullPath).split(path.sep).join("/"));
    }
  }
  return files.sort();
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

// update.json: what a TV downloads to update itself, and how the installed
// shell compares with the shell this release was built for.
async function writeSelfUpdateManifest(directory, version) {
  const files = {};
  const shell = [];
  for (const relativePath of await listFiles(directory)) {
    let data = await readFile(path.join(directory, relativePath));
    const isShell =
      selfUpdateShellPaths.includes(relativePath) ||
      [
        "services/tizen/loader.cjs",
        tizenPluginServiceRelativePath,
        tizenEngineFsServiceRelativePath
      ].includes(relativePath);
    if (isShell) {
      if (relativePath === "config.xml") {
        data = String(data).replace(/(<widget\b[^>]*\bversion=")[^"]*"/, '$1"');
      } else if (
        relativePath === selfUpdateLoaderRelativePath ||
        relativePath.startsWith("services/tizen/")
      ) {
        data = String(data).replace(JSON.stringify(version), '""');
      }
      shell.push(`${relativePath}:${sha256(data)}`);
    } else if (!relativePath.endsWith(".map") && relativePath !== selfUpdateManifestRelativePath) {
      files[relativePath] = [sha256(data), data.length];
    }
  }
  const manifest = {
    version,
    minShell: selfUpdateMinShell,
    shellHash: sha256(shell.join("\n")),
    files
  };
  await writeFile(
    path.join(directory, selfUpdateManifestRelativePath),
    JSON.stringify(manifest),
    "utf8"
  );
  return manifest;
}

async function addDirectoryToZip(zip, dir, baseDir = dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === ".DS_Store") {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    const relativePath = path.relative(baseDir, fullPath).split(path.sep).join("/");
    if (entry.isDirectory()) {
      await addDirectoryToZip(zip, fullPath, baseDir);
    } else if (entry.isFile()) {
      zip.file(relativePath, await readFile(fullPath));
    }
  }
}

function parseArgs(argv) {
  const storeBuild = isTruthy(process.env.TIZEN_STORE_BUILD);
  const configuredIncludeService = process.env.TIZEN_INCLUDE_ENGINEFS_SERVICE;
  const configuredIncludePluginService = process.env.TIZEN_INCLUDE_PLUGIN_SERVICE;
  const options = {
    outDir: rootDir,
    appId: process.env.TIZEN_APP_ID || defaultTizenAppId,
    packageId: process.env.TIZEN_PACKAGE_ID || defaultTizenPackageId,
    envSourcePath: process.env.TIZEN_ENV_SOURCE || "",
    storeBuild,
    includeEngineFsService:
      configuredIncludeService == null ? true : isTruthy(configuredIncludeService),
    includePluginService:
      configuredIncludePluginService == null ? true : isTruthy(configuredIncludePluginService),
    signingProfile: process.env.TIZEN_SECURITY_PROFILE || "",
    tizenCli: process.env.TIZEN_CLI || "tizen",
    serviceMetadataXml: String(process.env.TIZEN_SERVICE_METADATA_XML || "").trim()
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--outdir") {
      options.outDir = path.resolve(argv[index + 1] || "");
      index += 1;
    } else if (arg === "--app-id") {
      options.appId = argv[index + 1] || "";
      index += 1;
    } else if (arg === "--package-id") {
      options.packageId = argv[index + 1] || "";
      index += 1;
    } else if (arg === "--env-source") {
      options.envSourcePath = path.resolve(argv[index + 1] || "");
      index += 1;
    } else if (arg === "--store") {
      options.storeBuild = true;
    } else if (arg === "--include-enginefs-service") {
      options.includeEngineFsService = true;
    } else if (arg === "--no-enginefs-service") {
      options.includeEngineFsService = false;
    } else if (arg === "--include-plugin-service") {
      options.includePluginService = true;
    } else if (arg === "--no-plugin-service") {
      options.includePluginService = false;
    } else if (arg === "--sign-profile") {
      options.signingProfile = argv[index + 1] || "";
      index += 1;
    } else if (arg === "--tizen-cli") {
      options.tizenCli = argv[index + 1] || "";
      index += 1;
    } else if (arg === "--service-metadata") {
      options.serviceMetadataXml = String(argv[index + 1] || "").trim();
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!options.appId || !options.packageId) {
    throw new Error("Tizen app id and package id are required.");
  }

  if (options.storeBuild && !options.signingProfile) {
    throw new Error(
      "Tizen Store packaging requires an official Tizen security profile. " +
        "Provide TIZEN_SECURITY_PROFILE or --sign-profile."
    );
  }

  validateStoreServiceOptions(options);

  return options;
}

function runCommand(command, args, { cwd }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      if (error.code === "ENOENT") {
        reject(
          new Error(
            `Tizen CLI not found at "${command}". Install Tizen Studio/Web CLI on the packaging runner or set TIZEN_CLI to its executable path.`
          )
        );
        return;
      }
      reject(error);
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      const details = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n");
      reject(new Error(`Tizen CLI package command failed with exit code ${code}. ${details}`));
    });
  });
}

async function findWgtFiles(directory) {
  if (!(await pathExists(directory))) {
    return [];
  }
  const entries = await readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".wgt"))
    .map((entry) => path.join(directory, entry.name));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readTizenPackageId(configXml) {
  const match = String(configXml || "").match(
    /<tizen:application\b[^>]*\bpackage=["']([^"']+)["']/i
  );
  return match ? match[1] : "";
}

function hasTizenServiceEntry(configXml, serviceId, contentPath) {
  const escapedServiceId = escapeRegExp(serviceId);
  const escapedContentPath = escapeRegExp(contentPath);
  return new RegExp(
    `<tizen:service\\b(?=[^>]*\\bid=["']${escapedServiceId}["'])[^>]*>[\\s\\S]*?<tizen:content\\b[^>]*\\bsrc=["']${escapedContentPath}["'][\\s\\S]*?<\\/tizen:service\\s*>`,
    "i"
  ).test(String(configXml || ""));
}

function assertTizenStoragePrivilege(configXml) {
  if (
    !/<tizen:privilege\s+name=["']http:\/\/tizen\.org\/privilege\/unlimitedstorage["']/i.test(
      configXml
    )
  ) {
    throw new Error(
      "Tizen WGT config.xml is missing the unlimitedstorage privilege required by the IndexedDB plugin-code cache."
    );
  }
}

function assertTizenServiceManifest(
  configXml,
  { requireEngineFsService = false, requirePluginService = false } = {}
) {
  const packageId = readTizenPackageId(configXml);
  if ((requireEngineFsService || requirePluginService) && !packageId) {
    throw new Error("Tizen WGT config.xml is missing the application package id.");
  }

  const missingManifestEntry = [];
  if (requireEngineFsService || requirePluginService) {
    if (!/<feature\s+name=["']http:\/\/tizen\.org\/feature\/web\.service["']/i.test(configXml)) {
      missingManifestEntry.push("web.service feature");
    }
    if (
      !/<tizen:privilege\s+name=["']http:\/\/tizen\.org\/privilege\/application\.launch["']/i.test(
        configXml
      )
    ) {
      missingManifestEntry.push("application.launch privilege");
    }
  }
  if (
    requireEngineFsService &&
    !hasTizenServiceEntry(
      configXml,
      `${packageId}.EngineFsService`,
      tizenEngineFsServiceRelativePath
    )
  ) {
    missingManifestEntry.push("EngineFS service declaration");
  }
  if (
    requirePluginService &&
    !hasTizenServiceEntry(configXml, `${packageId}.PluginService`, tizenPluginServiceRelativePath)
  ) {
    missingManifestEntry.push("Plugin service declaration");
  }
  if (missingManifestEntry.length) {
    throw new Error(
      `Tizen WGT config.xml is missing required service metadata: ${missingManifestEntry.join(", ")}.`
    );
  }
  return packageId;
}

function requiredTizenServiceFiles({
  requireEngineFsService = false,
  requirePluginService = false
}) {
  return [
    ...(requireEngineFsService
      ? [
          tizenEngineFsServiceRelativePath,
          `${tizenEngineFsRuntimeDirRelativePath}/media-http.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/tizen-media-runtime-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/enginefs-upload-speed-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/enginefs-seeds-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/playback-proxy-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/usenet-nzb-selection-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/usenet-provider-test-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/usenet-stats-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/usenet-provider-tune-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/usenet-provider-tune.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/proxy-redirect-report-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/playback-user-agent-fallback-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/playback-http2-fallback-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/playback-connection-reuse-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/playback-redirect-pinning-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/playback-url-encoding-patch.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/tx3g-subtitle-parser.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/tx3g-subtitle-service.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/mkv-stream.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/mkv-filter.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/mkv-source.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/embedded-text-subtitle-parser.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/audio-transcode.cjs`,
          `${tizenEngineFsRuntimeDirRelativePath}/legacy-trusted-ca.cjs`,
          tizenPluginServiceCaRelativePath,
          `${tizenEngineFsRuntimeDirRelativePath}/dts/ffmpeg-core.js`,
          `${tizenEngineFsRuntimeDirRelativePath}/dts/ffmpeg-core.wasm`,
          `${tizenEngineFsRuntimeDirRelativePath}/dts/worker.js`
        ]
      : []),
    ...(requirePluginService
      ? [
          tizenPluginServiceRelativePath,
          tizenPluginServiceSourceRelativePath,
          tizenPluginServiceCaRelativePath
        ]
      : []),
    ...(requireEngineFsService || requirePluginService
      ? ["services/tizen/service-refresh-watch.cjs"]
      : [])
  ];
}

async function assertTizenServicePackage(
  outputPath,
  { requireEngineFsService = false, requirePluginService = false } = {}
) {
  const zip = await JSZip.loadAsync(await readFile(outputPath));
  const configEntry = zip.file("config.xml");
  if (!configEntry) {
    throw new Error("Tizen WGT is missing config.xml.");
  }
  const configXml = await configEntry.async("string");
  assertTizenStoragePrivilege(configXml);
  const packageId = assertTizenServiceManifest(configXml, {
    requireEngineFsService,
    requirePluginService
  });

  const missingServiceEntry = requiredTizenServiceFiles({
    requireEngineFsService,
    requirePluginService
  }).find((fileName) => !zip.file(fileName));
  if (missingServiceEntry) {
    throw new Error(`Tizen WGT is missing the packaged service file ${missingServiceEntry}.`);
  }
  if (requireEngineFsService) {
    const runtimeEntry = zip.file(`${tizenEngineFsRuntimeDirRelativePath}/media-http.cjs`);
    const runtimeSource = runtimeEntry ? await runtimeEntry.async("string") : "";
    for (const marker of [
      "/* NUVIO_CACHE_ROUTES */",
      "/* NUVIO_ENGINEFS_UPLOAD_SPEED */",
      "/* NUVIO_ENGINEFS_SEEDS */",
      "/* NUVIO_USENET_NZB_SELECTION */",
      "/* NUVIO_USENET_PROVIDER_TEST */",
      "/* NUVIO_USENET_STATS */",
      "/* NUVIO_USENET_STATS_ROUTE */",
      "/* NUVIO_USENET_PROVIDER_TUNE */",
      "/* NUVIO_TRACKS_READER_FIXES */",
      "/* NUVIO_PROXY_REDIRECT_PINNING */",
      "/* NUVIO_FIX_PROXY */"
    ]) {
      if (!runtimeSource.includes(marker)) {
        throw new Error(`Tizen WGT EngineFS runtime is missing ${marker}.`);
      }
    }
  }

  if (requireEngineFsService || requirePluginService) {
    const mainEntry = zip.file("main.js");
    if (!mainEntry) {
      throw new Error("Tizen WGT is missing main.js for the packaged service identifiers.");
    }
    const mainJs = await mainEntry.async("string");
    if (
      requireEngineFsService &&
      !/__NUVIO_TIZEN_ENGINEFS_SERVICE_ENABLED__\s*=\s*true\b/.test(mainJs)
    ) {
      throw new Error("Tizen WGT main.js does not enable the EngineFS service.");
    }
    if (
      requirePluginService &&
      !/__NUVIO_TIZEN_PLUGIN_SERVICE_ENABLED__\s*=\s*true\b/.test(mainJs)
    ) {
      throw new Error("Tizen WGT main.js does not enable the PluginService.");
    }
    if (
      requireEngineFsService &&
      !mainJs.includes(JSON.stringify(`${packageId}.EngineFsService`))
    ) {
      throw new Error(
        `Tizen WGT main.js does not reference the declared EngineFS service id ${packageId}.EngineFsService.`
      );
    }
    if (requirePluginService && !mainJs.includes(JSON.stringify(`${packageId}.PluginService`))) {
      throw new Error(
        `Tizen WGT main.js does not reference the declared PluginService id ${packageId}.PluginService.`
      );
    }
    if (requireEngineFsService && /11470|11471/.test(mainJs)) {
      throw new Error("Tizen WGT EngineFS/PluginService must not contain fallback ports.");
    }
  }

  if (requireEngineFsService || requirePluginService) {
    const indexEntry = zip.file("index.html");
    if (!indexEntry) {
      throw new Error("Tizen WGT is missing index.html for the Tizen service bridge.");
    }
    const indexHtml = await indexEntry.async("string");
    if (
      !/<script\s+type=["']module["']>\s*import\s+\*\s+as\s+service\s+from\s+["']wrt:service["'];/is.test(
        indexHtml
      )
    ) {
      throw new Error("Tizen WGT is missing the inline wrt:service module bridge.");
    }
  }

  if (requirePluginService) {
    const pluginServiceEntry =
      zip.file(tizenPluginServiceRelativePath.replace(/\.js$/, ".cjs")) ||
      zip.file(tizenPluginServiceRelativePath);
    const pluginServiceSource = await pluginServiceEntry.async("string");
    const pluginHttpEntry = zip.file(tizenPluginServiceSourceRelativePath);
    if (!pluginHttpEntry) {
      throw new Error(
        `Tizen WGT is missing the packaged PluginService helper ${tizenPluginServiceSourceRelativePath}.`
      );
    }
    const pluginHttpSource = await pluginHttpEntry.async("string");
    // Reject the experimental transport even if its old diagnostic marker is absent.
    // EngineFS remains a separate service and must not replace plugin HTTPS.
    if (
      /nuvio-enginefs-fetch|plugin-network\.cjs|createLazyEngineFsTransport|rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED/.test(
        pluginServiceSource + "\n" + pluginHttpSource
      )
    ) {
      throw new Error(
        "Tizen PluginService must retain its native certificate-verifying transport."
      );
    }
    if (!pluginServiceSource.includes('require("../plugin-http.cjs")')) {
      throw new Error(
        "Tizen WGT PluginService must use the canonical relative plugin-http module."
      );
    }
    if (
      /NUVIO_TIZEN_PLUGIN_(HTTP|FETCH)_BUNDLED|tizen55BundledFetchFactory/.test(pluginServiceSource)
    ) {
      throw new Error(
        "Tizen WGT PluginService must not contain the removed Tizen 5.5 compatibility bundle."
      );
    }
    if (!pluginHttpSource.includes("function createPluginHttpServer(")) {
      throw new Error("Tizen WGT PluginService helper is missing createPluginHttpServer.");
    }
    if (/legacyTizen55|allowInsecureTls|tizen-5\.5/i.test(pluginHttpSource)) {
      throw new Error(
        "Tizen WGT PluginService helper must not contain removed Tizen 5.5 compatibility logic."
      );
    }
    if (!pluginServiceSource.includes(`var DEFAULT_PORT = ${tizenPluginServicePort};`)) {
      throw new Error("Tizen WGT PluginService must use the fixed port 2711.");
    }
    if (/FALLBACK_PORT|candidateIndex/.test(pluginServiceSource)) {
      throw new Error("Tizen WGT PluginService must not contain a fallback port.");
    }
  }

  if (requireEngineFsService) {
    const engineFsEntry =
      zip.file(tizenEngineFsServiceRelativePath.replace(/\.js$/, ".cjs")) ||
      zip.file(tizenEngineFsServiceRelativePath);
    const engineFsSource = await engineFsEntry.async("string");
    if (
      !new RegExp(
        `process\\.env\\.PORT\\s*=\\s*process\\.env\\.PORT\\s*\\|\\|\\s*["']${tizenEngineFsServicePort}["']`
      ).test(engineFsSource)
    ) {
      throw new Error("Tizen WGT EngineFS must use the fixed port 2710.");
    }
    if (/11470|11471|FALLBACK_PORT|candidateIndex/.test(engineFsSource)) {
      throw new Error("Tizen WGT EngineFS/PluginService must not contain fallback ports.");
    }
    if (requirePluginService) {
      if (/require\(["']\.\/plugin-service\.js["']\)/.test(engineFsSource)) {
        throw new Error("Tizen WGT EngineFS and PluginService must remain independent.");
      }
    }
  }
}

async function assertSignedTizenPackage(
  outputPath,
  { requireEngineFsService = false, requirePluginService = false } = {}
) {
  const zip = await JSZip.loadAsync(await readFile(outputPath));
  const requiredFiles = ["config.xml", "author-signature.xml", "signature1.xml"];
  for (const fileName of requiredFiles) {
    const entry = zip.file(fileName);
    if (!entry) {
      throw new Error(`Signed Tizen WGT is missing required ${fileName}.`);
    }
  }

  const configXml = await zip.file("config.xml").async("string");
  if (/auto-restart\s*=\s*["']true["']/i.test(configXml)) {
    throw new Error(
      'Tizen WGT contains auto-restart="true", which is not allowed for Store submission.'
    );
  }
  if (/on-boot\s*=\s*["']true["']/i.test(configXml)) {
    throw new Error(
      'Tizen WGT contains on-boot="true", which is not allowed for Store submission.'
    );
  }
  await assertTizenServicePackage(outputPath, {
    requireEngineFsService,
    requirePluginService
  });
}

async function packageWithOfficialTizenCli({
  outputPath,
  signingProfile,
  tizenCli,
  requireEngineFsService,
  requirePluginService
}) {
  await rm(signedOutputDir, { recursive: true, force: true });
  await mkdir(signedOutputDir, { recursive: true });
  await runCommand(tizenCli, ["package", "-t", "wgt", "-s", signingProfile, "--", stagingDir], {
    cwd: signedOutputDir
  });

  const candidates = [
    ...(await findWgtFiles(signedOutputDir)),
    ...(await findWgtFiles(stagingDir))
  ];
  if (candidates.length === 0) {
    throw new Error(
      `Tizen CLI completed without producing a WGT in ${signedOutputDir}. Check the installed CLI version and security profile.`
    );
  }

  const [signedPackagePath] = candidates;
  await cp(signedPackagePath, outputPath);
  await assertSignedTizenPackage(outputPath, {
    requireEngineFsService,
    requirePluginService
  });
}

async function packageTizen() {
  const options = parseArgs(process.argv.slice(2));
  if (requireConfiguredRuntimeEnv && !options.envSourcePath) {
    options.envSourcePath = path.join(rootDir, "local.properties");
  }
  if (requireConfiguredRuntimeEnv && !(await pathExists(options.envSourcePath))) {
    throw new Error(
      "Configured runtime env is required for Tizen packaging. Provide local.properties or --env-source."
    );
  }

  await syncVersionFiles();
  await assertDistExists();

  const { version: rawVersion } = await readAppMetadata();
  const version = normalizeVersion(rawVersion);
  await stagePackage({ ...options, version });
  if (!options.storeBuild) {
    await writeSelfUpdateManifest(stagingDir, version);
  }

  await mkdir(options.outDir, { recursive: true });
  const outputPath = path.join(options.outDir, `${options.packageId}_${version}.wgt`);
  await rm(outputPath, { force: true });

  if (options.storeBuild) {
    await packageWithOfficialTizenCli({
      outputPath,
      signingProfile: options.signingProfile,
      tizenCli: options.tizenCli,
      requireEngineFsService: options.storeBuild,
      requirePluginService: options.storeBuild
    });
  } else {
    const zip = new JSZip();
    await addDirectoryToZip(zip, stagingDir);
    const buffer = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE"
    });
    await writeFile(outputPath, buffer);
    await assertTizenServicePackage(outputPath, {
      requireEngineFsService: options.includeEngineFsService,
      requirePluginService: options.includePluginService
    });
  }

  console.log(`Tizen WGT created: ${outputPath}`);
  console.log(`Tizen application id: ${options.appId}`);
  console.log(`Tizen package id: ${options.packageId}`);
  console.log(
    `Tizen package profile: ${options.storeBuild ? "official Store-signed" : "development (unsigned)"}`
  );
  console.log(`Tizen EngineFS service packaged: ${options.includeEngineFsService ? "yes" : "no"}`);
  console.log(`Tizen Plugin service packaged: ${options.includePluginService ? "yes" : "no"}`);
  console.log(
    `Runtime env bundled from: ${options.envSourcePath || path.join(distDir, "nuvio.env.js")}`
  );
}

try {
  await packageTizen();
} catch (error) {
  console.error("\nTizen packaging failed:");
  console.error(error);
  process.exit(1);
}
