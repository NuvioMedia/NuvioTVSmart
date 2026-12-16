/* global module */
// Builds the patched Tizen EngineFS runtime. Lives in a .cjs file so both the
// Node 4 service and the ESM packaging script apply the exact same patches.
function patchTizenMediaRuntimeCode(code, filename) {
  var source = String(code || "");
  if (!/media-http\.cjs$/i.test(String(filename || ""))) {
    return source;
  }
  source = require("./enginefs-cache-routes-patch.cjs")(source);
  source = require("./usenet-nzb-selection-patch.cjs")(source);
  source = require("./usenet-provider-test-patch.cjs")(source);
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

module.exports = {
  patchTizenMediaRuntimeCode: patchTizenMediaRuntimeCode,
  buildTizenMediaRuntimeSource: buildTizenMediaRuntimeSource
};
