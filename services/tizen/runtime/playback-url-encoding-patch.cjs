/* Shared by the Tizen and bundled webOS services. Keep injected code ES5. */
// Android's OkHttp sends the source path exactly as encoded by the add-on. The
// vendored proxy used Express' decoded parameter instead: Node rejects a path
// with characters above Latin-1 (Chinese, Japanese, Korean, emoji file names),
// and %25 or %2F silently became another path. Take the raw request path, and
// percent-encode the bytes of a Location sent as raw UTF-8 (Node reads headers
// as Latin-1, so escape() yields the original bytes).
var MARKER = "/* NUVIO_PROXY_URL_ENCODING */";

module.exports = function patchPlaybackUrlEncoding(source) {
  if (source.indexOf(MARKER) >= 0) return source;
  function replaceOnce(target, replacement) {
    var index = source.indexOf(target);
    if (index < 0 || source.indexOf(target, index + target.length) >= 0) {
      throw new Error("Unsupported media proxy URL layout: " + target.slice(0, 60));
    }
    source = source.slice(0, index) + replacement + source.slice(index + target.length);
  }
  replaceOnce(
    'dest.pathname=req.params.pathname||""',
    'dest.pathname=req.url.split("?")[0].split("/").slice(2).join("/").replace(/[\\x80-\\xff]+/g,escape)'
  );
  replaceOnce(
    'var newLocation=result.headers.get("location")',
    'var newLocation=result.headers.get("location").replace(/[\\x80-\\xff]+/g,escape)'
  );
  return source + "\n" + MARKER + "\n";
};
