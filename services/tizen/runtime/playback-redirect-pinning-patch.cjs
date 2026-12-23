/* Shared by the Tizen and bundled webOS services. Keep injected code ES5. */
// Android's RedirectPinningDataSource (#5253): once a progressive root source
// resolves a redirect, later range opens go straight to the serving URL. If a
// pinned open fails (expired URL, CDN error, timeout, connection failure), drop
// the stale pin, fall back to the originally requested URL, and pin the new
// redirect target. Playlist/segment handling and redirect reporting stay above
// this layer, so they still observe the final URL and fallback target.
module.exports = function patchPlaybackRedirectPinning(source) {
  if (source.indexOf("/* NUVIO_PROXY_REDIRECT_PINNING */") >= 0) return source;
  function replaceOnce(target, replacement) {
    var index = source.indexOf(target);
    if (index < 0 || source.indexOf(target, index + target.length) >= 0) {
      throw new Error("Unsupported media proxy redirect pinning layout");
    }
    source = source.replace(target, replacement);
  }

  // The production Tizen/webOS chains already patch handleRedirect to update
  // the shared dest object in place. Keep this patch usable on its own too, so
  // a standalone application still lets the pin cache observe the resolved URL
  // and keeps playlist rewriting tied to the final manifest URL.
  var rawDestination =
    'dest=url.parse(url.resolve(dest.href.slice(0,-(dest.path||"").length-(dest.hash||"").length),newLocation)),headers=new Headers(makeHeaders(headers,proxyReqHeaders,{host:dest.host})),opts[cfgOpts.DestinationHeader].forEach((function(headerString){headers.set.apply(headers,parseHeaderString(headerString))})),redirectCount+=1,!0';
  var rawDestinationIndex = source.indexOf(rawDestination);
  if (rawDestinationIndex >= 0) {
    if (source.indexOf(rawDestination, rawDestinationIndex + rawDestination.length) >= 0) {
      throw new Error("Unsupported media proxy redirect pinning layout");
    }
    source = source.replace(
      rawDestination,
      [
        "(function(){",
        "var nextDest=url.parse(url.resolve(url.format(dest),newLocation));",
        "Object.keys(dest).forEach(function(key){delete dest[key]});",
        "Object.keys(nextDest).forEach(function(key){dest[key]=nextDest[key]});",
        'opts[cfgOpts.Destination]=dest.protocol+"//"+dest.host;',
        "headers=new Headers(makeHeaders(headers,proxyReqHeaders,{host:dest.host}));",
        "opts[cfgOpts.DestinationHeader].forEach((function(headerString){headers.set.apply(headers,parseHeaderString(headerString))}));",
        'if(result.body&&typeof result.body.destroy==="function")result.body.destroy();',
        "redirectCount+=1;return true})()"
      ].join("")
    );
  }

  // This function is injected into the proxy module, not executed by the patcher.
  function handleFetchWithRedirects(dest, req, headers, httpsAgent, opts, cfgOpts) {
    var pinTtl = 300000;
    var pinMaximum = 64;
    var pinStore = handleFetchWithRedirects.nuvioRedirectPins;
    if (!pinStore) {
      pinStore = handleFetchWithRedirects.nuvioRedirectPins = Object.create(null);
    }
    var rootStore = handleFetchWithRedirects.nuvioRedirectRoots;
    if (!rootStore) {
      rootStore = handleFetchWithRedirects.nuvioRedirectRoots = Object.create(null);
    }

    function httpUrl(value) {
      return typeof value === "string" && value.length <= 16384 && /^https?:\/\//i.test(value);
    }
    function parseUrl(value) {
      try {
        return url.parse(String(value || ""));
      } catch (error) {
        return null;
      }
    }
    function playlistUrl(value) {
      var parsed = parseUrl(value);
      var pathname = String((parsed && parsed.pathname) || "");
      return /\.(?:m3u8?|mpd)$/i.test(pathname);
    }
    function playlistResponse(result, resolvedUrl) {
      if (playlistUrl(resolvedUrl)) return true;
      var contentType = "";
      try {
        if (result && result.headers && typeof result.headers.get === "function") {
          contentType = result.headers.get("content-type") || "";
        }
      } catch (error) {}
      return /(?:mpegurl|dash\+xml)/i.test(String(contentType));
    }
    function declaredHeaders() {
      try {
        if (opts && cfgOpts && typeof ensureArray === "function") {
          return ensureArray(opts[cfgOpts.DestinationHeader]);
        }
      } catch (error) {}
      return [];
    }
    function headerName(headerString) {
      try {
        if (typeof parseHeaderString === "function") {
          var parsed = parseHeaderString(String(headerString));
          if (parsed && parsed.length) return String(parsed[0] || "").trim().toLowerCase();
        }
      } catch (error) {}
      var index = String(headerString || "").indexOf(":");
      return String(index >= 0 ? headerString.slice(0, index) : headerString || "")
        .trim()
        .toLowerCase();
    }
    function hasSensitiveHeaders() {
      var found = false;
      declaredHeaders().forEach(function (headerString) {
        var name = headerName(headerString);
        if (name === "authorization" || name === "cookie") found = true;
      });
      if (!found && headers && typeof headers.forEach === "function") {
        try {
          headers.forEach(function (value, key) {
            var name = String(key || "").toLowerCase();
            if (name === "authorization" || name === "cookie") found = true;
          });
        } catch (error) {}
      }
      return found;
    }
    function sameOrigin(first, second) {
      var a = parseUrl(first);
      var b = parseUrl(second);
      if (!a || !b || a.protocol !== b.protocol) return false;
      if (String(a.hostname || "").toLowerCase() !== String(b.hostname || "").toLowerCase()) {
        return false;
      }
      function effectivePort(parsed) {
        if (parsed.port) return String(parsed.port);
        if (parsed.protocol === "https:") return "443";
        if (parsed.protocol === "http:") return "80";
        return "";
      }
      return effectivePort(a) === effectivePort(b);
    }
    function prunePins() {
      var now = Date.now();
      Object.keys(pinStore).forEach(function (key) {
        if (now - pinStore[key].touched > pinTtl) delete pinStore[key];
      });
    }
    function rememberPin(key, resolvedUrl) {
      prunePins();
      if (!pinStore[key]) {
        var keys = Object.keys(pinStore);
        if (keys.length >= pinMaximum) {
          keys.sort(function (left, right) {
            return pinStore[left].touched - pinStore[right].touched;
          });
          delete pinStore[keys[0]];
        }
      }
      pinStore[key] = { url: resolvedUrl, touched: Date.now() };
    }
    function lookupPin(key) {
      prunePins();
      var entry = pinStore[key];
      if (!entry) return "";
      if (!httpUrl(entry.url)) {
        delete pinStore[key];
        return "";
      }
      entry.touched = Date.now();
      return entry.url;
    }
    function clearPin(key) {
      if (key) delete pinStore[key];
    }
    function rememberRoot(trace, requestedUrl) {
      if (!trace) return true;
      var entry = rootStore[trace];
      if (!entry) {
        var keys = Object.keys(rootStore);
        if (keys.length >= pinMaximum) {
          keys.sort(function (left, right) {
            return rootStore[left].touched - rootStore[right].touched;
          });
          delete rootStore[keys[0]];
        }
        rootStore[trace] = { url: requestedUrl, touched: Date.now() };
        return true;
      }
      entry.touched = Date.now();
      return entry.url === requestedUrl;
    }
    function cloneHeaders(value) {
      if (!value) return value;
      try {
        var copy = new Headers();
        if (typeof value.forEach === "function") {
          value.forEach(function (headerValue, headerKey) {
            copy.set(headerKey, headerValue);
          });
          return copy;
        }
      } catch (error) {}
      return value;
    }
    function applyDeclaredHeaders(target, currentOpts, currentCfgOpts) {
      try {
        if (!target || typeof target.set !== "function" || typeof ensureArray !== "function") return;
        ensureArray(currentOpts && currentOpts[currentCfgOpts.DestinationHeader]).forEach(
          function (headerString) {
            if (typeof parseHeaderString === "function") {
              var parsed = parseHeaderString(String(headerString));
              if (parsed && parsed.length >= 2) target.set(parsed[0], parsed[1]);
            }
          }
        );
      } catch (error) {}
    }
    function headersFor(targetUrl) {
      var targetHeaders = cloneHeaders(headers);
      var parsed = parseUrl(targetUrl);
      try {
        if (targetHeaders && typeof targetHeaders.set === "function" && parsed && parsed.host) {
          targetHeaders.set("host", parsed.host);
        }
      } catch (error) {}
      applyDeclaredHeaders(targetHeaders, opts, cfgOpts);
      return targetHeaders;
    }
    function copyUrl(target, sourceUrl) {
      Object.keys(target).forEach(function (key) {
        delete target[key];
      });
      if (!sourceUrl) return;
      Object.keys(sourceUrl).forEach(function (key) {
        target[key] = sourceUrl[key];
      });
    }
    function restoreDestination(originalUrl) {
      copyUrl(dest, parseUrl(originalUrl));
      try {
        if (hasDestinationKey) opts[cfgOpts.Destination] = originalDestination;
      } catch (error) {}
    }
    function setDestination(parsed) {
      copyUrl(dest, parsed);
      try {
        if (hasDestinationKey) {
          opts[cfgOpts.Destination] = (parsed.protocol || "") + "//" + (parsed.host || "");
        }
      } catch (error) {}
    }
    function cancellation(error, response) {
      try {
        if (response) {
          if (response.aborted === true) return true;
          if (response.destroyed === true && response.complete !== true) return true;
          if (response.socket && response.socket.destroyed === true) return true;
          if (response.res && response.res.destroyed === true) return true;
        }
      } catch (ignore) {}
      var current = error;
      var depth = 0;
      var sawCancel = false;
      while (current && depth < 16) {
        try {
          var name = String(current.name || "");
          var type = String(current.type || "");
          var code = String(current.code || "");
          var message = String(current.message || "").trim();
          if (/^timeout/i.test(name) || type === "request-timeout" || code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT" || /\btime[- ]?out\b/i.test(message)) {
            return false;
          }
          if (name === "AbortError" || type === "aborted" || code === "ABORT_ERR") sawCancel = true;
          if (message && /(?:^|\b)(?:aborted|cancel{1,2}ed)(?:\b|$)/i.test(message)) {
            sawCancel = true;
          }
        } catch (ignore) {}
        current = current.cause;
        depth += 1;
      }
      return sawCancel;
    }
    function resultFailed(result) {
      var status = result && typeof result.status === "number" ? result.status : 0;
      return status < 200 || status >= 300;
    }
    function requestKey(requestedUrl) {
      if (!httpUrl(requestedUrl)) return "";
      var trace = "";
      try {
        if (opts && typeof opts.nuvioTrace === "string" && /^[0-9a-f]{32}$/.test(opts.nuvioTrace)) {
          trace = opts.nuvioTrace;
        }
      } catch (error) {}
      // A trace identifies one playback source: child playlist/segment requests
      // can inherit it, but only the first URL it addressed is the root source.
      if (!rememberRoot(trace, requestedUrl)) return "";
      if (playlistUrl(requestedUrl)) return "";
      var declared = "";
      try {
        declared = JSON.stringify(
          declaredHeaders().map(function (value) {
            return String(value);
          })
        );
      } catch (error) {}
      if (requestedUrl.length + trace.length + declared.length > 32768) return "";
      return requestedUrl + "\n" + trace + "\n" + declared;
    }
    function rememberResolved(key, requestedUrl, resolvedUrl, result) {
      if (!key || !httpUrl(resolvedUrl) || playlistUrl(requestedUrl) || playlistResponse(result, resolvedUrl)) {
        clearPin(key);
        return;
      }
      if (resolvedUrl === requestedUrl) {
        clearPin(key);
        return;
      }
      if (resultFailed(result)) return;
      if (sensitiveHeaders && !sameOrigin(requestedUrl, resolvedUrl)) {
        clearPin(key);
        return;
      }
      rememberPin(key, resolvedUrl);
    }

    var requestedUrl = url.format(dest);
    var key = requestKey(requestedUrl);
    if (!key) {
      return nuvioUnpinnedHandleFetchWithRedirects(dest, req, headers, httpsAgent, opts, cfgOpts);
    }
    var hasDestinationKey = Boolean(opts && cfgOpts && cfgOpts.Destination);
    var originalDestination = hasDestinationKey ? opts[cfgOpts.Destination] : undefined;
    var sensitiveHeaders = hasSensitiveHeaders();
    var pinnedUrl = lookupPin(key);
    var originalHandler = nuvioUnpinnedHandleFetchWithRedirects;

    function callOriginal(resetRequest) {
      if (resetRequest) {
        restoreDestination(requestedUrl);
        var fallbackHeaders = headersFor(requestedUrl);
        return originalHandler(dest, req, fallbackHeaders, httpsAgent, opts, cfgOpts).then(
          function (result) {
            rememberResolved(key, requestedUrl, url.format(dest), result);
            return result;
          }
        );
      }
      return originalHandler(dest, req, headers, httpsAgent, opts, cfgOpts).then(function (result) {
        rememberResolved(key, requestedUrl, url.format(dest), result);
        return result;
      });
    }

    if (!pinnedUrl) {
      return callOriginal(false);
    }

    setDestination(parseUrl(pinnedUrl));
    var pinnedHeaders = headersFor(pinnedUrl);
    return originalHandler(dest, req, pinnedHeaders, httpsAgent, opts, cfgOpts).then(
      function (result) {
        if (resultFailed(result)) {
          if (cancellation(null, req)) return result;
          clearPin(key);
          if (result && result.body && typeof result.body.destroy === "function") {
            result.body.destroy();
          }
          return callOriginal(true);
        }
        var resolvedUrl = url.format(dest);
        rememberResolved(key, requestedUrl, resolvedUrl, result);
        return result;
      },
      function (error) {
        if (cancellation(error, req)) throw error;
        clearPin(key);
        return callOriginal(true);
      }
    );
  }

  replaceOnce(
    "function handleFetchWithRedirects(dest,req,headers,httpsAgent,opts,cfgOpts){",
    // Packaging tools may rename the function: bind the name the proxy calls.
    "/* NUVIO_PROXY_REDIRECT_PINNING */var handleFetchWithRedirects=" +
      handleFetchWithRedirects.toString() +
      ";function nuvioUnpinnedHandleFetchWithRedirects(dest,req,headers,httpsAgent,opts,cfgOpts){"
  );
  return source + "\n/* NUVIO_PROXY_REDIRECT_PINNING */\n";
};
