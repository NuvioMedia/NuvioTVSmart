/* Transport repairs for the vendored EngineFS proxy. ES5 for TV service runtimes. */
module.exports = function patchPlaybackProxy(source) {
  source = require("./proxy-redirect-report-patch.cjs")(source);
  source = require("./playback-user-agent-fallback-patch.cjs")(source);
  source = require("./playback-http2-fallback-patch.cjs")(source);
  source = require("./playback-connection-reuse-patch.cjs")(source);
  if (source.indexOf("/* NUVIO_FIX_PROXY */") !== -1) return source;

  function replaceOnce(target, replacement) {
    var position = source.indexOf(target);
    if (position === -1 || source.indexOf(target, position + target.length) !== -1) {
      throw new Error("Unknown EngineFS proxy layout: " + target.slice(0, 60));
    }
    source = source.replace(target, replacement);
  }

  // node-fetch rejects an HTTPS agent for an HTTP destination, including redirects.
  // Match Android PlayerPlaybackNetworking.kt's 15 s socket timeout so unreachable
  // upstream hosts fail cleanly instead of hanging in SYN_SENT (~127 s).
  replaceOnce(
    'agent:httpsAgent,redirect:"manual"})',
    // Once the answer is here, closing the player destroys its body instead.
    'agent:dest.protocol==="https:"?httpsAgent:void 0,redirect:"manual",timeout:15000,signal:req.nuvioSignal}).then(function(answer){if(req.nuvioSignal)req.nuvioSignal.listeners=[];return answer})'
  );

  // A player that gives up before the upstream answers must free the connection.
  // Otherwise a slow server keeps all pooled sockets busy and the next requests
  // wait behind answers nobody reads. This node-fetch checks the class name.
  replaceOnce(
    "opts[cfgOpts.DestinationHeader]=ensureArray(opts[cfgOpts.DestinationHeader]),opts[cfgOpts.ResponseHeader]=",
    [
      "function AbortSignal(){this.aborted=false;this.listeners=[]}",
      "AbortSignal.prototype.addEventListener=function(name,listener){this.listeners.push(listener)};",
      "AbortSignal.prototype.removeEventListener=function(name,listener){this.listeners=this.listeners.filter(function(item){return item!==listener})};",
      "var nuvioSignal=req.nuvioSignal=new AbortSignal;",
      'res.on("close",function(){if(res.finished||nuvioSignal.aborted)return;nuvioSignal.aborted=true;nuvioSignal.listeners.slice().forEach(function(listener){listener()})});',
      "opts[cfgOpts.DestinationHeader]=ensureArray(opts[cfgOpts.DestinationHeader]),opts[cfgOpts.ResponseHeader]="
    ].join("")
  );

  // Resolve every playlist URI against the final manifest, including ../ and query-only URIs.
  replaceOnce(
    "function parseUrl(line){if(line.startsWith",
    "function parseUrl(line){line=url.resolve(url.format(dest),line);if(line.startsWith"
  );
  // url.parse().host already includes the port.
  replaceOnce(
    'lineUrl.protocol+"//"+lineUrl.host+(lineUrl.port?":"+lineUrl.port:"")',
    'lineUrl.protocol+"//"+lineUrl.host'
  );

  // Keep the router's destination object current: it determines playlist detection
  // and child URLs after the fetch finishes. Retain explicitly declared source
  // headers on each hop, as Android's playback HTTP client does.
  replaceOnce(
    'dest=url.parse(url.resolve(dest.href.slice(0,-(dest.path||"").length-(dest.hash||"").length),newLocation)),headers=new Headers(makeHeaders(headers,proxyReqHeaders,{host:dest.host})),opts[cfgOpts.DestinationHeader].forEach((function(headerString){headers.set.apply(headers,parseHeaderString(headerString))})),redirectCount+=1,!0',
    [
      "(function(){",
      "var nextDest=url.parse(url.resolve(url.format(dest),newLocation));",
      "Object.keys(dest).forEach(function(key){delete dest[key]});",
      "Object.keys(nextDest).forEach(function(key){dest[key]=nextDest[key]});",
      'opts[cfgOpts.Destination]=dest.protocol+"//"+dest.host;',
      "headers=new Headers(makeHeaders(headers,proxyReqHeaders,{host:dest.host}));",
      "opts[cfgOpts.DestinationHeader].forEach(function(headerString){headers.set.apply(headers,parseHeaderString(headerString))});",
      'if(result.body&&typeof result.body.destroy==="function")result.body.destroy();',
      "redirectCount+=1;return true})()"
    ].join("")
  );

  // This node-fetch version does not propagate body destruction to its socket.
  replaceOnce(
    "response_options={url:request.url,status:res.statusCode",
    "response_options={nuvioSource:res,url:request.url,status:res.statusCode"
  );

  // Attach to the final body too: gzip/deflate may wrap the PassThrough.
  // pipe() does not forward an upstream abort either: without the error the
  // player keeps waiting on an open connection that will never send more data.
  replaceOnce(
    "Body.call(this,body,opts);var status=opts.status||200",
    [
      "Body.call(this,body,opts);if(body&&opts.nuvioSource){",
      'body.on("close",function(){opts.nuvioSource.destroy()});',
      'opts.nuvioSource.on("aborted",function(){body.emit("error",new Error("Upstream connection closed"))})}',
      "var status=opts.status||200"
    ].join("")
  );

  replaceOnce(
    "var responseHeaders=makeHeaders(result.headers,proxyResHeaders);",
    [
      'res.on("close",function(){if(result.body&&typeof result.body.destroy==="function")result.body.destroy()});',
      'if(result.body){result.body.on("error",function(error){res.destroy(error)})}',
      "var responseHeaders=makeHeaders(result.headers,proxyResHeaders);"
    ].join("")
  );
  // Samsung AVPlay matches response header names case-sensitively: with the
  // lowercase names node-fetch produces it misses Content-Range, treats the
  // MP4 as unseekable and reads it linearly instead of jumping to a trailing
  // moov box. Send canonical casing (Content-Range, Content-Length, ...).
  replaceOnce(
    "res.writeHead(result.status,responseHeaders)",
    'res.writeHead(result.status,Object.keys(responseHeaders).reduce(function(out,key){out[String(key).replace(/(^|-)([a-z])/g,function(_,dash,letter){return dash+letter.toUpperCase()})]=responseHeaders[key];return out},{}))'
  );
  source = require("./playback-redirect-pinning-patch.cjs")(source);
  source = require("./playback-url-encoding-patch.cjs")(source);
  source = require("./playback-stable-live-segments-patch.cjs")(source);
  source = require("./live-trace-patch.cjs")(source);
  return source + "\n/* NUVIO_FIX_PROXY */\n";
};
