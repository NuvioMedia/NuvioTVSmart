"use strict";
// Android SubtitleFontUploadServer: a phone opens the QR link and sends a TTF/OTF file to the TV.
// ES5 only: Tizen 5 runs this on Node 4.
var http = require("http");
var MAX_BYTES = 10 * 1024 * 1024;
var session = null;
var listener = null;
var expiry = null;

function escape(value) {
  return String(value || "").replace(/[&<>"']/g, function (char) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
  });
}
function scriptValue(value) {
  return JSON.stringify(String(value || "")).replace(/</g, "\\u003c");
}
function reply(response, status, body, html) {
  response.writeHead(status, {
    "Content-Type": html ? "text/html; charset=utf-8" : "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-" +
      (session ? session.token : "") +
      "'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'"
  });
  response.end(html ? body : JSON.stringify(body));
}
function stop(token) {
  if (!session || token !== session.token) return false;
  clearTimeout(expiry);
  expiry = null;
  session = null;
  if (listener) listener.close();
  listener = null;
  return true;
}
function renew() {
  clearTimeout(expiry);
  var token = session.token;
  expiry = setTimeout(function () {
    stop(token);
  }, 60000);
  if (expiry.unref) expiry.unref();
}
/** TrueType, OpenType/CFF or "true" (Apple) font signatures. */
function isFontFile(bytes) {
  if (!bytes || bytes.length < 12) return false;
  var tag = bytes.toString("binary", 0, 4); // "latin1" needs Node 6
  return (
    tag === "OTTO" ||
    tag === "true" ||
    (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)
  );
}
function page(current) {
  var labels = current.labels;
  function label(key) {
    return escape(labels[key] || key);
  }
  return (
    '<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    label("title") +
    "</title><style>body{margin:0;padding:24px;background:#101114;color:#eee;font:18px system-ui}main{max-width:680px;margin:auto}label{display:block;margin:24px 0;padding:18px;border:1px dashed #888;border-radius:12px;text-align:center}input{display:none}p{line-height:1.5;overflow-wrap:anywhere}</style><main><h1>" +
    label("title") +
    "</h1><p>" +
    label("subtitle") +
    '</p><label for="font">' +
    label("choose") +
    '</label><input id="font" type="file" accept=".ttf,.otf,font/ttf,font/otf"><p id="status" role="status"></p></main><script nonce="' +
    current.token +
    '">(function(){var input=document.getElementById("font"),status=document.getElementById("status");input.onchange=function(){var file=input.files&&input.files[0];if(!file)return;status.textContent=' +
    scriptValue(labels.uploading) +
    ';fetch("api/font",{method:"POST",headers:{"Content-Type":"application/octet-stream","X-File-Name":encodeURIComponent(file.name)},body:file}).then(function(r){status.textContent=r.ok?' +
    scriptValue(labels.added) +
    ":" +
    scriptValue(labels.error) +
    "}).catch(function(){status.textContent=" +
    scriptValue(labels.connectionError) +
    '});input.value=""}})();</script></html>'
  );
}
function handle(request, response) {
  var current = session;
  if (!current) return reply(response, 404, { error: "Expired" });
  var prefix = "/" + current.token + "/";
  var route = String(request.url || "").split("?")[0];
  if (route.indexOf(prefix) !== 0) return reply(response, 404, { error: "Not found" });
  if (request.headers.origin && request.headers.origin !== "http://" + request.headers.host) {
    return reply(response, 403, { error: "Origin" });
  }
  route = route.slice(prefix.length);
  if (request.method === "GET" && route === "") return reply(response, 200, page(current), true);
  if (request.method !== "POST" || route !== "api/font")
    return reply(response, 404, { error: "Not found" });
  var fileName = "";
  try {
    fileName = decodeURIComponent(String(request.headers["x-file-name"] || ""))
      .split("/")
      .pop()
      .trim();
  } catch (_) {
    fileName = "";
  }
  var declared = Number(request.headers["content-length"] || 0);
  if (!/\.(ttf|otf)$/i.test(fileName) || !(declared > 0) || declared > MAX_BYTES) {
    request.resume();
    return reply(response, 400, { error: "invalid" });
  }
  var size = 0;
  var chunks = [];
  request.on("data", function (chunk) {
    size += chunk.length;
    if (size <= MAX_BYTES) chunks.push(chunk);
  });
  request.on("end", function () {
    if (session !== current) return reply(response, 410, { error: "Expired" });
    var bytes = Buffer.concat(chunks);
    if (size > MAX_BYTES || bytes.length !== declared || !isFontFile(bytes)) {
      return reply(response, 400, { error: "invalid" });
    }
    current.font = { name: fileName.slice(0, 200), data: bytes.toString("base64") };
    current.revision += 1;
    renew();
    reply(response, 200, { status: "added" });
  });
  request.on("error", function () {});
}
function start(payload) {
  if (!/^[a-f0-9]{64}$/.test(payload.token || ""))
    return Promise.reject(new Error("Invalid token"));
  if (session) stop(session.token);
  var current = { token: payload.token, labels: {}, revision: 0, font: null };
  Object.keys(payload.labels || {})
    .slice(0, 20)
    .forEach(function (key) {
      current.labels[key] = String(payload.labels[key]).slice(0, 4096);
    });
  session = current;
  return new Promise(function (resolve, reject) {
    function bind(port) {
      var server = http.createServer(handle);
      server.maxConnections = 8;
      server.setTimeout(60000);
      server.once("error", function (error) {
        if (session !== current) return reject(new Error("Superseded"));
        if (error.code === "EADDRINUSE" && port < 8121) return bind(port + 1);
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
        resolve({ port: port, address: address, revision: 0 });
      });
    }
    bind(8112);
  });
}
module.exports = {
  start: start,
  stop: stop,
  stopAll: function () {
    return session ? stop(session.token) : false;
  },
  /** The last uploaded font, once per revision the TV has not seen yet. */
  read: function (token, seenRevision) {
    if (!session || session.token !== token) return null;
    renew();
    var font = session.revision > Number(seenRevision || 0) ? session.font : null;
    return { revision: session.revision, name: font ? font.name : "", data: font ? font.data : "" };
  },
  isFontFile: isFontFile
};
