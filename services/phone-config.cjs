"use strict";
// Android *ConfigServer: a phone page for TV settings. The TV app supplies the page; the page's
// /api/* calls wait here until the TV app answers them, so the app keeps every rule and store.
// ES5 only: Tizen 5 runs this on Node 4.
var http = require("http");
var MAX_BODY = 1024 * 1024;
var ANSWER_TIMEOUT_MS = 20000;
var session = null;
var listener = null;
var expiry = null;

function headers(type, token) {
  return {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'nonce-" +
      token +
      "'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'"
  };
}
function stop(token) {
  if (!session || token !== session.token) return false;
  var ended = session;
  clearTimeout(expiry);
  expiry = null;
  session = null;
  Object.keys(ended.waiting).forEach(function (id) {
    ended.waiting[id](503, JSON.stringify({ error: "Expired" }));
  });
  if (listener) listener.close();
  listener = null;
  return true;
}
function renew() {
  clearTimeout(expiry);
  var token = session.token;
  // The TV polls about once a second; a silent TV (app closed) ends the session.
  expiry = setTimeout(function () {
    stop(token);
  }, 30000);
  if (expiry.unref) expiry.unref();
}
/** The page's fetch('/api/...') calls are rewritten to this session's prefix. */
function page(current) {
  var shim =
    '<script nonce="' +
    current.token +
    '">(function(){var f=window.fetch.bind(window);window.fetch=function(u,o){if(typeof u==="string"&&u.charAt(0)==="/")u="/' +
    current.token +
    '"+u;return f(u,o)}})();</script>';
  return current.html
    .replace(/<script(?![^>]*nonce=)/g, '<script nonce="' + current.token + '"')
    .replace(/<head>/i, "<head>" + shim);
}
function handle(request, response) {
  var current = session;
  if (!current) {
    response.writeHead(404, headers("application/json; charset=utf-8", ""));
    return response.end('{"error":"Expired"}');
  }
  var prefix = "/" + current.token;
  var route = String(request.url || "").split("?")[0];
  if (route !== prefix && route.indexOf(prefix + "/") !== 0) {
    response.writeHead(404, headers("application/json; charset=utf-8", current.token));
    return response.end('{"error":"Not found"}');
  }
  if (request.headers.origin && request.headers.origin !== "http://" + request.headers.host) {
    response.writeHead(403, headers("application/json; charset=utf-8", current.token));
    return response.end('{"error":"Origin"}');
  }
  route = route.slice(prefix.length) || "/";
  if (request.method === "GET" && route === "/") {
    response.writeHead(200, headers("text/html; charset=utf-8", current.token));
    return response.end(page(current));
  }
  if (request.method === "GET" && route === "/logo.png" && current.logo) {
    response.writeHead(200, headers("image/png", current.token));
    return response.end(new Buffer(current.logo, "base64"));
  }
  if (route.indexOf("/api/") !== 0) {
    response.writeHead(404, headers("application/json; charset=utf-8", current.token));
    return response.end('{"error":"Not found"}');
  }
  var size = 0;
  var chunks = [];
  request.on("data", function (chunk) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
  });
  request.on("end", function () {
    if (session !== current) {
      response.writeHead(410, headers("application/json; charset=utf-8", current.token));
      return response.end('{"error":"Expired"}');
    }
    if (size > MAX_BODY) {
      response.writeHead(413, headers("application/json; charset=utf-8", current.token));
      return response.end('{"error":"Too large"}');
    }
    current.nextId += 1;
    var id = String(current.nextId);
    var answered = false;
    var timer = setTimeout(function () {
      answer(504, JSON.stringify({ error: "The TV did not answer" }));
    }, ANSWER_TIMEOUT_MS);
    function answer(status, body, type) {
      if (answered) return;
      answered = true;
      clearTimeout(timer);
      delete current.waiting[id];
      response.writeHead(status, headers(type || "application/json; charset=utf-8", current.token));
      response.end(body);
    }
    current.waiting[id] = answer;
    current.pending.push({
      id: id,
      method: request.method,
      path: route,
      body: Buffer.concat(chunks).toString("utf8")
    });
  });
  request.on("error", function () {});
}
function start(payload) {
  if (!/^[a-f0-9]{64}$/.test(payload.token || ""))
    return Promise.reject(new Error("Invalid token"));
  if (typeof payload.html !== "string" || payload.html.length > 2 * MAX_BODY) {
    return Promise.reject(new Error("Invalid page"));
  }
  if (session) stop(session.token);
  var current = {
    token: payload.token,
    html: payload.html,
    logo: typeof payload.logo === "string" ? payload.logo : "",
    pending: [],
    waiting: {},
    nextId: 0
  };
  session = current;
  return new Promise(function (resolve, reject) {
    function bind(port) {
      var server = http.createServer(handle);
      server.maxConnections = 16;
      server.setTimeout(ANSWER_TIMEOUT_MS + 10000);
      server.once("error", function (error) {
        if (session !== current) return reject(new Error("Superseded"));
        if (error.code === "EADDRINUSE" && port < 8141) return bind(port + 1);
        stop(current.token);
        reject(error);
      });
      server.listen(port, "0.0.0.0", function () {
        if (session !== current) {
          server.close();
          return reject(new Error("Superseded"));
        }
        listener = server;
        renew();
        var address = "";
        try {
          var interfaces = require("os").networkInterfaces();
          Object.keys(interfaces).some(function (name) {
            return interfaces[name].some(function (entry) {
              if (!entry.internal && (entry.family === "IPv4" || entry.family === 4)) {
                address = entry.address;
                return true;
              }
              return false;
            });
          });
        } catch (_) {}
        resolve({ port: port, address: address });
      });
    }
    bind(8122);
  });
}
module.exports = {
  start: start,
  stop: stop,
  stopAll: function () {
    return session ? stop(session.token) : false;
  },
  /** Phone calls waiting for the TV app; each is handed out once. */
  read: function (token) {
    if (!session || session.token !== token) return null;
    renew();
    var requests = session.pending;
    session.pending = [];
    return { requests: requests };
  },
  respond: function (token, id, status, body, type) {
    if (!session || session.token !== token || !session.waiting[id]) return false;
    session.waiting[String(id)](Number(status) || 200, String(body == null ? "" : body), type);
    return true;
  }
};
