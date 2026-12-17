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
    "httpsAgent=new https.Agent({rejectUnauthorized:!1,keepAlive:!0,maxSockets:8,maxFreeSockets:4,keepAliveMsecs:1000})"
  );
  return source + "\n/* NUVIO_PROXY_KEEPALIVE */\n";
};
