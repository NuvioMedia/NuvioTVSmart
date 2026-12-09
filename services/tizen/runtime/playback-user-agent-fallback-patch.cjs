/* Shared by the Tizen and bundled webOS services. Keep injected code ES5. */
// Android's PlayerPlaybackNetworking: a host that rejects a browser User-Agent with 428 or 403 is
// asked once more with the player's own agent.
module.exports = function patchPlaybackUserAgentFallback(source) {
  if (source.indexOf("/* NUVIO_PROXY_UA_FALLBACK */") >= 0) return source;
  function replaceOnce(target, replacement) {
    var index = source.indexOf(target);
    if (index < 0 || source.indexOf(target, index + target.length) >= 0) {
      throw new Error("Unsupported media proxy user-agent layout");
    }
    source = source.replace(target, replacement);
  }
  replaceOnce(
    "function handleFetchWithRedirects(dest,req,headers,httpsAgent,opts,cfgOpts){var redirectCount=0;",
    "function handleFetchWithRedirects(dest,req,headers,httpsAgent,opts,cfgOpts){var redirectCount=0,nuvioUaFallbackUsed=!1;"
  );
  replaceOnce(
    "return fetchWithRedirects().then((function handleFetchResult(result){",
    [
      "return fetchWithRedirects().then((function handleFetchResult(result){",
      "if((result.status===428||result.status===403)&&!nuvioUaFallbackUsed&&/^mozilla\\//i.test(String(headers.get(\"user-agent\")||\"\"))){",
      "nuvioUaFallbackUsed=!0;",
      "if(result.body&&typeof result.body.destroy===\"function\")result.body.destroy();",
      "headers.set(\"user-agent\",\"NuvioPlayer/1.0\");",
      "return fetchWithRedirects().then(handleFetchResult)}"
    ].join("")
  );
  return source + "\n/* NUVIO_PROXY_UA_FALLBACK */\n";
};
