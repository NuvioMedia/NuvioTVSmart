/* Shared by the Tizen and bundled webOS services. Keep injected code ES5. */
// Android's OkHttp client pools upstream connections. Keep the vendored proxy's
// HTTPS connections alive across progressive range opens so each range does not
// pay a new TCP/TLS handshake and slow start, which starves high-bitrate files.
module.exports = function patchPlaybackConnectionReuse(source) {
  if (source.indexOf("/* NUVIO_PROXY_KEEPALIVE */") >= 0) return source;
  var target = "httpsAgent=new https.Agent({rejectUnauthorized:!1})";
  var index = source.indexOf(target);
  if (index < 0 || source.indexOf(target, index + target.length) >= 0) {
    throw new Error("Unsupported media proxy connection pool layout");
  }
  source = source.replace(
    target,
    "httpsAgent=new https.Agent({rejectUnauthorized:!1,keepAlive:!0,maxSockets:8,maxFreeSockets:4,keepAliveMsecs:1000,lookup:nuvioIpv4FirstLookup,autoSelectFamilyAttemptTimeout:2500})"
  );
  // Android's IPv4FirstDns: networks with broken IPv6 must not fail or stall on
  // the AAAA records. Node 20 also drops a valid IPv4 attempt after only 250 ms.
  source =
    "function nuvioIpv4FirstLookup(host,options,callback){" +
    'require("dns").lookup(host,{all:!0,verbatim:!0,family:options.family||0,hints:options.hints||0},function(error,addresses){' +
    "if(error)return callback(error);" +
    "var sorted=addresses.filter(function(entry){return entry.family===4}).concat(addresses.filter(function(entry){return entry.family!==4}));" +
    "if(options.all)return callback(null,sorted);" +
    "callback(null,sorted[0].address,sorted[0].family)})}\n" +
    source;
  return source + "\n/* NUVIO_PROXY_KEEPALIVE */\n";
};
