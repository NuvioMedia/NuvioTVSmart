/* Shared by the Tizen and bundled webOS services. Keep injected code ES5. */
// Android's PlayerPlaybackNetworking: a permanent HTTP/1.1 refusal that asks
// for a protocol upgrade (426, or 403 on streams with addon proxy headers) is
// retried once over HTTP/2. A successful retry remembers the host.
module.exports = function patchPlaybackHttp2Fallback(source) {
  if (source.indexOf("/* NUVIO_PROXY_HTTP2_FALLBACK */") >= 0) return source;
  function replaceOnce(target, replacement) {
    var index = source.indexOf(target);
    if (index < 0 || source.indexOf(target, index + target.length) >= 0) {
      throw new Error("Unsupported media proxy HTTP/2 fallback layout");
    }
    source = source.replace(target, replacement);
  }
  var helperTarget = "function handleFetchWithRedirects(dest,req,headers,httpsAgent,opts,cfgOpts){";
  var helper = [
    "/* NUVIO_PROXY_HTTP2_FALLBACK */",
    "var nuvioHttp2Hosts={},nuvioHttp2HostsMax=64;",
    "function nuvioHttp2RememberHost(host){var keys=Object.keys(nuvioHttp2Hosts);if(keys.length>=nuvioHttp2HostsMax){keys.forEach(function(key){delete nuvioHttp2Hosts[key]})}nuvioHttp2Hosts[host]=!0}",
    "function nuvioHttp2Fetch(targetUrl,method,headers){return new Promise(function(resolve,reject){",
    "var http2;try{http2=require(\"http2\")}catch(error){reject(error);return}",
    "if(!http2||typeof http2.connect!==\"function\"){reject(new Error(\"HTTP/2 unavailable\"));return}",
    "var parsed=url.parse(targetUrl);if(parsed.protocol!==\"https:\"){reject(new Error(\"HTTP/2 requires HTTPS\"));return}",
    "var session=http2.connect(parsed.protocol+\"//\"+parsed.host,{rejectUnauthorized:!1});",
    "var settled=!1;function closeSession(){try{session.close()}catch(error){}}",
    "function fail(error){if(settled)return;settled=!0;closeSession();reject(error)}",
    "session.on(\"error\",fail);",
    "if(typeof session.setTimeout===\"function\"){session.setTimeout(15000,function(){fail(new Error(\"HTTP/2 timeout\"))})}",
    "var requestHeaders={\":method\":method||\"GET\",\":path\":(parsed.pathname||\"/\")+(parsed.search||\"\"),\":scheme\":\"https\",\":authority\":parsed.host};",
    "var skipped={host:1,connection:1,\"transfer-encoding\":1,upgrade:1,\"keep-alive\":1,\"proxy-connection\":1};",
    "headers.forEach(function(value,key){var lower=String(key).toLowerCase();if(skipped[lower])return;requestHeaders[lower]=value});",
    "var stream=session.request(requestHeaders);",
    "stream.on(\"response\",function(responseHeaders){",
    "if(settled)return;settled=!0;",
    "if(typeof session.setTimeout===\"function\"){session.setTimeout(0,function(){})}",
    "var response=new Headers();",
    "Object.keys(responseHeaders).forEach(function(name){if(name.charAt(0)===\":\")return;var value=responseHeaders[name];response.set(name,Array.isArray(value)?value.join(\", \"):String(value))});",
    "stream.on(\"end\",closeSession);stream.on(\"close\",closeSession);",
    "resolve({status:Number(responseHeaders[\":status\"]||0),statusText:\"\",headers:response,body:stream,url:targetUrl});",
    "});",
    "stream.on(\"error\",fail);",
    "stream.end();",
    "})}",
    helperTarget
  ].join("");
  replaceOnce(helperTarget, helper);

  var fetchTarget = "function fetchWithRedirects(){return fetch(url.format(dest),{method:req.method,headers:headers,agent:httpsAgent,redirect:\"manual\"})}";
  var fetchReplacement = [
    "function fetchWithRedirects(){",
    "var targetUrl=url.format(dest),targetHost=url.parse(targetUrl).host;",
    "var hasDeclaredHeaders=ensureArray(opts[cfgOpts.DestinationHeader]).length>0;",
    "function fetchHttp1(){return fetch(targetUrl,{method:req.method,headers:headers,agent:httpsAgent,redirect:\"manual\"})}",
    "if(dest.protocol===\"https:\"&&nuvioHttp2Hosts[targetHost]){return nuvioHttp2Fetch(targetUrl,req.method,headers).catch(fetchHttp1)}",
    "return fetchHttp1().then(function(result){",
    "if(dest.protocol!==\"https:\"||(result.status!==426&&!(result.status===403&&hasDeclaredHeaders)))return result;",
    "return nuvioHttp2Fetch(targetUrl,req.method,headers).then(function(retry){",
    "if(retry.status>=200&&retry.status<400){nuvioHttp2RememberHost(targetHost);if(result.body&&typeof result.body.destroy===\"function\")result.body.destroy();return retry}",
    "if(retry.body&&typeof retry.body.destroy===\"function\")retry.body.destroy();",
    "return result;",
    "}).catch(function(){return result});",
    "});",
    "}"
  ].join("");
  replaceOnce(fetchTarget, fetchReplacement);
  return source + "\n/* NUVIO_PROXY_HTTP2_FALLBACK */\n";
};
