/* global module */
// Builds the patched Tizen EngineFS runtime. Lives in a .cjs file so both the
// Node 4 service and the ESM packaging script apply the exact same patches.
function patchTizenMediaRuntimeCode(code, filename) {
  var source = String(code || "");
  if (!/media-http\.cjs$/i.test(String(filename || ""))) {
    return source;
  }
  source = require("./runtime-charset-patch.cjs")(source);
  source = require("./enginefs-cache-routes-patch.cjs")(source);
  source = require("./enginefs-upload-speed-patch.cjs")(source);
  source = require("./enginefs-seeds-patch.cjs")(source);
  source = require("./enginefs-seed-detection-patch.cjs")(source);
  source = require("./usenet-nzb-selection-patch.cjs")(source);
  source = require("./usenet-provider-test-patch.cjs")(source);
  source = require("./usenet-stats-patch.cjs")(source);
  source = require("./usenet-provider-tune-patch.cjs")(source);
  source = require("./enginefs-tracks-reader-patch.cjs")(source, {
    legacyTrustedCa: true
  });

  // The router decodes the path and then the query options. Child URLs need
  // the same two encoding layers as the original app-side URL. At this point
  // header values are already decoded; literal percent escapes must survive.
  // The same runtime also concatenates url.parse(...).search while rewriting
  // absolute media URLs. Node's legacy parser returns null for a URL without
  // a query string, so that concatenation produces a literal `null` suffix
  // (for example, `segment.tsnull`) and sends malformed HLS segment URLs.
  if (
    source.indexOf("function normalizeProxyHeaderString(") >= 0 &&
    source.indexOf("encodeURIComponent(parsed[1])") >= 0 &&
    source.indexOf('lineUrl.pathname+(lineUrl.search||"")') >= 0 &&
    source.indexOf('urlJoin([virtualRoot,lineUrl.pathname])+(lineUrl.search||"")') >= 0
  ) {
    return source;
  }

  var helperTarget =
    'function parseHeaderString(headerString){var headerArray=headerString.split(":");return[headerArray.shift(),headerArray.join(":")]}function urlJoin(segments){';
  var childTarget = '"/proxy/"+querystring.stringify(newOpts)+lineUrl.pathname+lineUrl.search';
  var sameHostTarget = "urlJoin([virtualRoot,lineUrl.pathname])+lineUrl.search";
  var rootTarget =
    '"/"+querystring.stringify(opts);result.body.pipe(getParserStream(virtualRoot,dest))';
  var targetCount = [helperTarget, childTarget, sameHostTarget, rootTarget].filter(
    function (target) {
      return source.indexOf(target) >= 0;
    }
  ).length;

  // A future vendored runtime may already contain an equivalent fix. Fail
  // fast only if a known vulnerable layout was changed partially.
  if (targetCount === 0) {
    return source;
  }
  if (targetCount !== 4) {
    throw new Error("Unsupported Tizen media runtime proxy layout: " + filename);
  }

  var helperReplacement =
    'function parseHeaderString(headerString){var headerArray=headerString.split(":");return[headerArray.shift(),headerArray.join(":")]}function normalizeProxyHeaderString(headerString){var parsed=parseHeaderString(headerString);return parsed[0]+":"+encodeURIComponent(parsed[1])}function stringifyProxyOptions(options,cfgOpts){var serialized=Object.assign({},options);serialized[cfgOpts.DestinationHeader]=ensureArray(serialized[cfgOpts.DestinationHeader]).map(normalizeProxyHeaderString);return querystring.stringify(serialized)}function urlJoin(segments){';
  source = source.replace(helperTarget, helperReplacement);
  source = source.replace(
    childTarget,
    '"/proxy/"+querystring.stringify(newOpts)+lineUrl.pathname+(lineUrl.search||"")'
  );
  source = source.replace(
    sameHostTarget,
    'urlJoin([virtualRoot,lineUrl.pathname])+(lineUrl.search||"")'
  );
  source = source.replace(
    rootTarget,
    '"/"+stringifyProxyOptions(opts,cfgOpts);result.body.pipe(getParserStream(virtualRoot,dest))'
  );

  return source;
}


function buildTizenMediaRuntimeSource(source, filename) {
  return require("./playback-proxy-patch.cjs")(patchTizenMediaRuntimeCode(source, filename));
}

function ensureDirectoryChain(directory) {
  var fs = require("fs");
  var path = require("path");
  var current = path.resolve(directory);
  var missing = [];
  while (current && !fs.existsSync(current)) {
    missing.unshift(current);
    var parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  missing.forEach(function (item) {
    try {
      fs.mkdirSync(item);
    } catch (error) {
      if (error && error.code !== "EEXIST") throw error;
    }
  });
}

function ensureRuntimeAppDirectory() {
  var path = require("path");
  var appPath = process.env.APP_PATH;
  if (!appPath) {
    if (process.platform === "linux") {
      appPath = path.join(process.env.HOME || ".", ".nuvio-enginefs-runtime");
    } else if (process.platform === "darwin") {
      appPath = path.join(
        process.env.HOME || ".",
        "Library",
        "Application Support",
        "nuvio-enginefs-runtime"
      );
    } else if (process.platform === "win32") {
      appPath = path.join(process.env.APPDATA || ".", "nuvio", "nuvio-enginefs-runtime");
    } else {
      appPath = path.join(require("os").tmpdir(), "nuvio-enginefs-runtime");
    }
  }
  // The vendored runtime does a non-recursive mkdir for <appPath>/downloads.
  // On a fresh TV the hidden home directory does not exist yet, the mkdir
  // throws ENOENT after 2710 is listening, and none of the patched routes get
  // registered.
  try {
    ensureDirectoryChain(appPath);
  } catch (_) {
    appPath = path.join(require("os").tmpdir(), "nuvio-enginefs-runtime");
    ensureDirectoryChain(appPath);
    process.env.APP_PATH = appPath;
  }
}


module.exports = {
  patchTizenMediaRuntimeCode: patchTizenMediaRuntimeCode,
  buildTizenMediaRuntimeSource: buildTizenMediaRuntimeSource,
  ensureRuntimeAppDirectory: ensureRuntimeAppDirectory
};
