var audioTranscode = require("./audioTranscode");
var playbackBuffer = require("./playbackBuffer");
var fs = require("fs");
var http = require("http");
var path = require("path");
var Module = require("module");
var createImageProxyHandler = require("./imageProxy").createImageProxyHandler;
var createSupabaseProxyHandler = require("./supabaseProxy").createSupabaseProxyHandler;

var SERVICE_ID = "space.nuvio.webos.service";
var PORT_CANDIDATES = require("./constants").PORT_CANDIDATES;
var REQUEST_TIMEOUT_MS = 5000;
// Another app built on the same runtime can hold the first port. Ours then moves
// to the next one, so only the port this process listens on identifies it.
var ownServerPort = 0;

function patchWebOsPlaybackTransport(source) {
  if (source.indexOf("/* NUVIO_WEBOS_PROXY_REDIRECTS */") >= 0) return source;
  function replaceOnce(target, replacement) {
    var index = source.indexOf(target);
    if (index < 0 || source.indexOf(target, index + target.length) >= 0)
      throw new Error("Unsupported webOS media runtime redirect layout");
    source = source.replace(target, replacement);
  }
  // Each child URI belongs to the final manifest, including relative paths,
  // keys and initialization segments. url.parse().host already carries its port.
  replaceOnce(
    "function parseUrl(line){if(line.startsWith",
    "function parseUrl(line){line=url.resolve(url.format(dest),line);if(line.startsWith"
  );
  replaceOnce(
    'lineUrl.protocol+"//"+lineUrl.host+(lineUrl.port?":"+lineUrl.port:"")',
    'lineUrl.protocol+"//"+lineUrl.host'
  );
  // Preserve the destination object shared with playlist detection/rewriting.
  // Reapply only the headers explicitly supplied for this stream on each hop.
  replaceOnce(
    'dest=url.parse(url.resolve(dest.href.slice(0,-(dest.path||"").length-(dest.hash||"").length),newLocation)),headers=new Headers(makeHeaders(headers,proxyReqHeaders,{host:dest.host})),opts[cfgOpts.DestinationHeader].forEach((function(headerString){headers.set.apply(headers,parseHeaderString(headerString))})),redirectCount+=1,!0',
    '(function(){var nextDest=url.parse(url.resolve(url.format(dest),newLocation));Object.keys(dest).forEach(function(key){delete dest[key]});Object.keys(nextDest).forEach(function(key){dest[key]=nextDest[key]});opts[cfgOpts.Destination]=dest.protocol+"//"+dest.host;headers=new Headers(makeHeaders(headers,proxyReqHeaders,{host:dest.host}));opts[cfgOpts.DestinationHeader].forEach(function(headerString){headers.set.apply(headers,parseHeaderString(headerString))});if(result.body&&typeof result.body.destroy==="function")result.body.destroy();redirectCount+=1;return true})()'
  );
  // The torrent buffer mostly keeps parts already played. On TVs with less than
  // 1.5 GB it is a third smaller, so webOS has less reason to close the app.
  replaceOnce(
    'defaults.circularBuffer={type:"memory",size:47185920}',
    'defaults.circularBuffer={type:"memory",size:os.totalmem()<1610612736?31457280:47185920}'
  );
  // The runtime stops asking peers for data above 3.5 MB/s, too little for 4K files.
  // It saves that default on the TV, so replace the value where it is read.
  // A faster torrent needs about 70 MB more, so TVs with less than 1.5 GB keep it.
  // shortcut: fixed at 12 MB/s, about a 100 Mb/s network port, raise it if TVs keep up.
  replaceOnce(
    "DOWNLOAD_SPEED_HARD_LIMIT=isPositiveInteger(settings.btDownloadSpeedHardLimit)?settings.btDownloadSpeedHardLimit:2621440",
    "DOWNLOAD_SPEED_HARD_LIMIT=os.totalmem()<1610612736?3670016:12582912"
  );
  return source + "\n/* NUVIO_WEBOS_PROXY_REDIRECTS */\n";
}

// Rewriting the 5 MB runtime takes about 190 MB for a moment, enough for webOS to
// kill the app, so packaging does it once and the TV only loads the result.
var PREPATCHED_MARKER = "\n/* NUVIO_WEBOS_RUNTIME_PREPATCHED */\n";

function prepatchWebOsMediaRuntimeCode(code, filename) {
  return patchWebOsMediaRuntimeCode(code, filename) + PREPATCHED_MARKER;
}

function patchWebOsMediaRuntimeCode(code, filename) {
  var source = String(code || "");
  if (
    !/media-http\.cjs$/i.test(String(filename || "")) ||
    source.slice(-PREPATCHED_MARKER.length) === PREPATCHED_MARKER
  ) {
    return source;
  }

  source = require("../../tizen/runtime/proxy-redirect-report-patch.cjs")(source);
  source = require("../../tizen/runtime/playback-user-agent-fallback-patch.cjs")(source);
  source = require("../../tizen/runtime/playback-http2-fallback-patch.cjs")(source);
  source = require("../../tizen/runtime/playback-connection-reuse-patch.cjs")(source);
  source = require("../../tizen/runtime/enginefs-cache-routes-patch.cjs")(source);
  source = require("../../tizen/runtime/enginefs-upload-speed-patch.cjs")(source);
  source = require("../../tizen/runtime/enginefs-seeds-patch.cjs")(source);
  source = require("../../tizen/runtime/usenet-nzb-selection-patch.cjs")(source);
  source = require("../../tizen/runtime/usenet-provider-test-patch.cjs")(source);
  source = require("../../tizen/runtime/usenet-stats-patch.cjs")(source);
  source = require("../../tizen/runtime/usenet-provider-tune-patch.cjs")(source);
  source = require("../../tizen/runtime/enginefs-tracks-reader-patch.cjs")(source);
  source = patchWebOsPlaybackTransport(source);

  // The vendored proxy always passes an https.Agent to node-fetch. node-fetch
  // rejects that agent for http:// destinations, so an otherwise reachable
  // HTTP stream is returned as a generic proxy 500. Keep the custom agent for
  // HTTPS and let node-fetch select its normal HTTP agent for HTTP URLs.
  var proxyAgentTarget = 'agent:httpsAgent,redirect:"manual"';
  var proxyAgentReplacement = 'agent:"https:"===dest.protocol?httpsAgent:null,redirect:"manual"';
  if (source.indexOf(proxyAgentReplacement) < 0 && source.indexOf(proxyAgentTarget) >= 0) {
    source = source.replace(proxyAgentTarget, proxyAgentReplacement);
  }
  source = require("../../tizen/runtime/playback-redirect-pinning-patch.cjs")(source);
  source = require("../../tizen/runtime/playback-url-encoding-patch.cjs")(source);

  // The router decodes the path and then the query options. Child URLs need
  // the same two encoding layers as the original app-side URL. Header values
  // here are already decoded; preserve literal percent escapes such as %2F.
  // The same runtime also concatenates url.parse(...).search while rewriting
  // absolute media URLs. Node's legacy parser returns null for a URL without
  // a query string, so that concatenation produces a literal `null` suffix
  // (for example, `segment.tsnull`) and sends malformed HLS segment URLs.
  if (
    source.indexOf("function encodeProxyHeaderString(") >= 0 &&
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
  var targetCount = [helperTarget, childTarget, rootTarget].filter(function (target) {
    return source.indexOf(target) >= 0;
  }).length;

  // Allow a future vendored runtime that already contains an equivalent fix,
  // but fail fast if only part of the known vulnerable shape changed.
  if (targetCount === 0) {
    return source;
  }
  if (targetCount !== 3) {
    throw new Error("Unsupported webOS media runtime proxy layout: " + filename);
  }

  var helperReplacement =
    'function parseHeaderString(headerString){var headerArray=headerString.split(":");return[headerArray.shift(),headerArray.join(":")]}function encodeProxyHeaderString(headerString){var parsed=parseHeaderString(headerString);return parsed[0]+":"+encodeURIComponent(parsed[1])}function stringifyProxyOptions(options,cfgOpts){var serialized=Object.assign({},options);serialized[cfgOpts.DestinationHeader]=ensureArray(serialized[cfgOpts.DestinationHeader]).map(encodeProxyHeaderString);return querystring.stringify(serialized)}function urlJoin(segments){';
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

function loadCommonJsScript(filename) {
  var code = fs.readFileSync(filename, "utf8");
  if (/media-http\.cjs$/i.test(String(filename || ""))) {
    // webOS 4/5 run Node 8, before readable.readableHighWaterMark (9.3).
    require("../../tizen/runtime/node-runtime-compat.cjs")({
      Buffer: Buffer,
      stream: require("stream")
    });
  }
  code = patchWebOsMediaRuntimeCode(code, filename);
  var mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  mod._compile(code, filename);
  return mod.exports;
}

function patchServerRequestRegistration(server, wrapRequestListener) {
  ["on", "addListener", "once", "prependListener"].forEach(function (methodName) {
    if (typeof server[methodName] !== "function") {
      return;
    }
    var original = server[methodName];
    server[methodName] = function (eventName, listener) {
      if (eventName === "request" && typeof listener === "function") {
        return original.call(this, eventName, wrapRequestListener(listener));
      }
      return original.apply(this, arguments);
    };
  });
  return server;
}

function isLoopbackAddress(value) {
  var address = String(value || "")
    .trim()
    .toLowerCase();
  if (!address) return false;
  address = address.split("%", 1)[0];
  if (address === "::1" || address === "0:0:0:0:0:0:0:1") return true;
  address = address.replace(/^::ffff:/, "");
  return /^127(?:\.\d{1,3}){3}$/.test(address);
}

function isLoopbackRequest(req) {
  var socket = req && (req.socket || req.connection);
  if (!socket) {
    return true;
  }
  return isLoopbackAddress(socket.remoteAddress);
}

function installImageProxyHttpHook() {
  var originalCreateServer = http.createServer;
  var imageProxyHandler = createImageProxyHandler();
  var supabaseProxyHandler = createSupabaseProxyHandler();

  function wrapRequestListener(listener) {
    if (typeof listener !== "function" || listener.__nuvioImageProxyWrapped) {
      return listener;
    }

    var wrapped = function (req, res) {
      if (!isLoopbackRequest(req)) {
        if (res && !res.headersSent) {
          res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        }
        if (res) {
          res.end("Loopback clients only");
        }
        return;
      }
      if (audioTranscode.handle(req, res)) return;
      if (playbackBuffer.handle(req, res)) return;
      if (supabaseProxyHandler(req, res)) {
        return;
      }
      if (imageProxyHandler(req, res)) {
        return;
      }
      return listener.apply(this, arguments);
    };
    wrapped.__nuvioImageProxyWrapped = true;
    return wrapped;
  }

  http.createServer = function () {
    var args = Array.prototype.slice.call(arguments);
    if (typeof args[0] === "function") {
      args[0] = wrapRequestListener(args[0]);
    } else if (typeof args[1] === "function") {
      args[1] = wrapRequestListener(args[1]);
    }
    var server = originalCreateServer.apply(http, args);
    server.on("listening", function () {
      var address = server.address();
      var port = address && address.port;
      if (PORT_CANDIDATES.indexOf(port) >= 0) ownServerPort = port;
    });
    return patchServerRequestRegistration(server, wrapRequestListener);
  };

  return function restoreImageProxyHttpHook() {
    http.createServer = originalCreateServer;
  };
}

function bootLocalRuntime(runtimePath) {
  require("../../tizen/runtime/tizen-media-runtime-patch.cjs").ensureRuntimeAppDirectory();
  var restoreHttpHook = installImageProxyHttpHook();
  try {
    loadCommonJsScript(runtimePath);
  } finally {
    restoreHttpHook();
  }
}

function requestLocalHttp(port, pathname, options, callback) {
  var requestOptions = options || {};
  var body = requestOptions.body || null;
  var headers = Object.assign({}, requestOptions.headers || {});
  var maxBodyBytes = Number(requestOptions.maxBodyBytes || 0) || 0;
  var timeoutMs = Number(requestOptions.timeoutMs || REQUEST_TIMEOUT_MS) || REQUEST_TIMEOUT_MS;
  var encoding = requestOptions.encoding === null ? null : requestOptions.encoding || "utf8";

  if (body && !headers["Content-Length"] && !headers["content-length"]) {
    headers["Content-Length"] = Buffer.byteLength(body);
  }

  var req = http.request(
    {
      host: "127.0.0.1",
      port: port,
      path: pathname,
      method: requestOptions.method || "GET",
      headers: headers
    },
    function (res) {
      var chunks = [];
      var bodyBytes = 0;
      if (encoding) {
        res.setEncoding(encoding);
      }
      res.on("data", function (chunk) {
        var chunkBytes = encoding ? Buffer.byteLength(chunk) : chunk.length;
        bodyBytes += chunkBytes;
        if (!maxBodyBytes || bodyBytes <= maxBodyBytes) {
          chunks.push(chunk);
        }
      });
      res.on("end", function () {
        var responseBody = encoding ? chunks.join("") : Buffer.concat(chunks);
        callback(null, {
          port: port,
          statusCode: res.statusCode || 0,
          headers: res.headers || {},
          body: responseBody,
          bodyBytes: bodyBytes,
          bodyTruncated: Boolean(maxBodyBytes && bodyBytes > maxBodyBytes)
        });
      });
    }
  );

  req.setTimeout(timeoutMs, function () {
    req.destroy(new Error("Local media request timed out after " + timeoutMs + "ms"));
  });

  req.on("error", function (error) {
    callback(error);
  });

  if (body) {
    req.write(body);
  }
  req.end();
}

function requestLocalPath(port, pathname, callback) {
  requestLocalHttp(port, pathname, {}, callback);
}

function probeLocalServer(callback) {
  if (!ownServerPort) {
    callback(null, null);
    return;
  }
  requestLocalPath(ownServerPort, "/settings", function (error, result) {
    var reachable = !error && result && result.statusCode >= 200 && result.statusCode < 500;
    callback(null, reachable ? result : null);
  });
}

function requestActiveServerPath(pathname, callback) {
  requestActiveServerHttp(pathname, {}, callback);
}

function requestActiveServerHttp(pathname, options, callback) {
  probeLocalServer(function (error, status) {
    if (error) {
      callback(error);
      return;
    }

    if (!status || !status.port) {
      callback(new Error("Local media server unavailable"));
      return;
    }

    requestLocalHttp(status.port, pathname, options, callback);
  });
}

module.exports = {
  SERVICE_ID: SERVICE_ID,
  PORT_CANDIDATES: PORT_CANDIDATES,
  bootLocalRuntime: bootLocalRuntime,
  probeLocalServer: probeLocalServer,
  requestLocalHttp: requestLocalHttp,
  requestActiveServerHttp: requestActiveServerHttp,
  requestActiveServerPath: requestActiveServerPath,
  patchWebOsMediaRuntimeCode: patchWebOsMediaRuntimeCode,
  prepatchWebOsMediaRuntimeCode: prepatchWebOsMediaRuntimeCode
};
