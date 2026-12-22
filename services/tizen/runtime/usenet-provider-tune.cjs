/* global module, require, Buffer, process */
// Android TV's NntpProviderTuner for the TV's Node runtime. Measures the account's
// real connection limit, then the port and connection allowance that download
// fastest with the SABnzbd test NZB. Keep this file ES5 for Tizen 5/Node 4.
"use strict";

var TEST_NZB_URL = "https://sabnzbd.org/tests/test_download_1GB.nzb";
var USER_AGENT = "NuvioTV/1.0";
var STEP_MS = 8000;
var SETTLE_MS = 2500;
var WARMUP_MS = 1500;
var MIN_STEP_MS = 3000;
var POLL_MS = 100;
var MAX_STEP_BYTES = 250 * 1024 * 1024;
var READ_TIMEOUT_MS = 15000;
var MIN_ARTICLES = 50;
var MISSING_SAMPLE = 10;
var SIGN_OUT_MS = 2000;
var MAX_NZB_BYTES = 4 * 1024 * 1024;

var STOP = { stop: true };
var NETWORK_ERRORS = /^(ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ECONNRESET|EPIPE|ENOTFOUND)$/;

var TunePlan = {
  PROBE_CAP: 100,
  MAX_PROBE: 200,
  PROBE_BATCH: 8,
  PORT_CONNECTIONS: 8,
  GOOD_ENOUGH: 0.95,
  PORT_WIN: 1.1,
  GAIN: 1.03,
  LADDER: [4, 8, 12, 16, 24, 32, 48, 64, 80, 100, 128, 160, 200],

  probeCap: function (allowance) {
    return Math.min(TunePlan.MAX_PROBE, Math.max(TunePlan.PROBE_CAP, Number(allowance) || 0));
  },
  usable: function (limit, tried) {
    if (limit == null) return tried;
    return Math.max(1, limit - Math.max(1, Math.floor(limit / 10)));
  },
  ladder: function (usable) {
    var out = [];
    TunePlan.LADDER.forEach(function (value) {
      if (value < usable && out.indexOf(value) === -1) out.push(value);
    });
    if (out.indexOf(usable) === -1) out.push(usable);
    return out;
  },
  ports: function (provider) {
    var out = [{ port: Number(provider.port), tls: provider.tls !== false }];
    var extras = provider.tls !== false ? [[563, true], [443, true]] : [[119, false]];
    extras.forEach(function (pair) {
      var exists = out.some(function (item) {
        return item.port === pair[0] && item.tls === pair[1];
      });
      if (!exists) out.push({ port: pair[0], tls: pair[1] });
    });
    return out;
  },
  averages: function (readings, key) {
    var sums = {};
    var counts = {};
    (readings || []).forEach(function (reading) {
      var k = String(key(reading));
      sums[k] = (sums[k] || 0) + Number(reading.mbps || 0);
      counts[k] = (counts[k] || 0) + 1;
    });
    var out = {};
    Object.keys(sums).forEach(function (k) {
      out[k] = sums[k] / counts[k];
    });
    return out;
  },
  fastestConnections: function (readings) {
    var speeds = TunePlan.averages(readings, function (reading) {
      return reading.connections;
    });
    var keys = Object.keys(speeds);
    if (!keys.length) return null;
    var best = 0;
    keys.forEach(function (k) {
      if (speeds[k] > best) best = speeds[k];
    });
    if (best <= 0) return null;
    var good = keys
      .map(Number)
      .filter(function (k) {
        return speeds[String(k)] >= best * TunePlan.GOOD_ENOUGH;
      })
      .sort(function (a, b) {
        return a - b;
      });
    return good.length ? good[0] : null;
  },
  recommend: function (current, fastest, limit, tried, initial, repeats) {
    function fasterThanCurrent(speeds) {
      if (speeds[current] == null || speeds[fastest] == null) return false;
      return speeds[current] < speeds[fastest] * TunePlan.GOOD_ENOUGH;
    }
    var wanted =
      fastest > current && fasterThanCurrent(initial) && fasterThanCurrent(repeats) ? fastest : current;
    return limit == null ? wanted : Math.min(wanted, TunePlan.usable(limit, tried));
  },
  countsToRepeat: function (current, candidate, initial) {
    return candidate > current && initial[current] != null ? [current, candidate] : [];
  },
  pickPort: function (readings, current, remeasure) {
    var working = (readings || []).filter(function (reading) {
      return reading.mbps > 0;
    });
    if (!working.length) return null;
    var count = Math.min.apply(
      null,
      working.map(function (reading) {
        return reading.connections;
      })
    );
    var comparable = [];
    working.forEach(function (reading) {
      if (reading.connections === count) {
        comparable.push(reading);
      } else if (typeof remeasure === "function") {
        var again = remeasure(reading, count);
        if (again && again.connections === count) comparable.push(again);
      }
    });
    function isCurrent(reading) {
      return reading.port === current.port && Boolean(reading.tls) === Boolean(current.tls);
    }
    var now = null;
    comparable.forEach(function (reading) {
      if (isCurrent(reading)) now = reading;
    });
    if (now == null) {
      var currentWorked = working.some(isCurrent);
      if (currentWorked) return { port: current.port, tls: current.tls };
    }
    if (!comparable.length) return null;
    var best = comparable[0];
    comparable.forEach(function (reading) {
      if (reading.mbps > best.mbps) best = reading;
    });
    if (now != null && best.mbps < now.mbps * TunePlan.PORT_WIN) return { port: current.port, tls: current.tls };
    return { port: best.port, tls: best.tls };
  },
  stopRising: function (speeds) {
    if (!speeds || speeds.length < 3) return false;
    function noGain(i) {
      var best = 0;
      for (var j = 0; j < i; j++) if (speeds[j] > best) best = speeds[j];
      return speeds[i] < best * TunePlan.GAIN;
    }
    return noGain(speeds.length - 1) && noGain(speeds.length - 2);
  },
  drainMs: function (connections, pipeline, bodyBytes, bytesPerSecond) {
    if (!(bodyBytes > 0) || !(bytesPerSecond > 0)) return 3000;
    var expected = ((connections * pipeline * bodyBytes) / bytesPerSecond) * 1000;
    return Math.max(3000, Math.min(15000, Math.floor(2 * expected)));
  },
  messageIds: function (nzb) {
    var out = [];
    var re = /<segment\b[^>]*>\s*<?([^<>\s]+?)>?\s*<\/segment>/g;
    var match;
    while ((match = re.exec(String(nzb || "")))) out.push(match[1]);
    return out;
  }
};

function isBlocked(addr, allowPrivate, net) {
  var lower = String(addr || "").toLowerCase();
  if (net.isIPv4(lower)) {
    var p = lower.split(".").map(Number);
    if (p[0] === 0 || p[0] >= 224) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 127) return !allowPrivate;
    var priv =
      p[0] === 10 ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
    return !allowPrivate && priv;
  }
  if (net.isIPv6(lower)) {
    if (lower === "::") return true;
    if (lower === "::1") return !allowPrivate;
    if (/^fe[89ab]/.test(lower)) return true;
    if (/^ff/.test(lower)) return true;
    if (/^f[cd]/.test(lower)) return !allowPrivate;
    var mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isBlocked(mapped[1], allowPrivate, net);
    return false;
  }
  return true;
}

function copyProvider(provider, changes) {
  var out = {
    host: provider.host,
    port: Number(provider.port),
    tls: provider.tls !== false,
    username: String(provider.username || ""),
    password: String(provider.password || "")
  };
  if (changes) Object.keys(changes).forEach(function (key) {
    out[key] = changes[key];
  });
  return out;
}

function createReader(socket) {
  var buffer = "";
  var waiter = null;
  var closed = false;
  var closeError = null;

  function takeLine() {
    var index = buffer.indexOf("\n");
    if (index < 0) return null;
    var line = buffer.slice(0, index).replace(/\r$/, "");
    buffer = buffer.slice(index + 1);
    return { value: line };
  }

  function takeBody() {
    var index = buffer.indexOf("\r\n.\r\n");
    if (index < 0) return null;
    var bytes = index;
    buffer = buffer.slice(index + 5);
    return { value: bytes };
  }

  function tryWaiter() {
    if (!waiter) return;
    var taken = waiter.type === "line" ? takeLine() : takeBody();
    if (!taken) return;
    var current = waiter;
    waiter = null;
    current.resolve(taken.value);
  }

  function fail(error) {
    closed = true;
    closeError = error || new Error("connection closed");
    if (waiter) {
      var current = waiter;
      waiter = null;
      current.reject(closeError);
    }
  }

  socket.on("data", function (chunk) {
    buffer += chunk.toString("binary");
    tryWaiter();
  });
  socket.on("error", function (error) {
    fail(error);
  });
  socket.on("close", function () {
    fail(new Error("connection closed"));
  });
  socket.on("end", function () {
    fail(new Error("connection ended"));
  });

  function request(type) {
    return new Promise(function (resolve, reject) {
      if (closed) {
        reject(closeError || new Error("connection closed"));
        return;
      }
      var immediate = type === "line" ? takeLine() : takeBody();
      if (immediate) {
        resolve(immediate.value);
        return;
      }
      waiter = { type: type, resolve: resolve, reject: reject };
    });
  }

  return {
    readLine: function () {
      return request("line");
    },
    skipBody: function () {
      return request("body");
    }
  };
}

function createSession(socket, reader, run) {
  var closed = false;
  return {
    socket: socket,
    readLine: function () {
      return reader.readLine();
    },
    skipBody: function () {
      return reader.skipBody();
    },
    write: function (text) {
      if (closed || !socket || socket.destroyed) return false;
      try {
        socket.write(text);
        return true;
      } catch (error) {
        return false;
      }
    },
    command: function (text) {
      return this.write(text + "\r\n");
    },
    close: function () {
      if (closed) return;
      closed = true;
      if (socket) {
        try {
          socket.destroy();
        } catch (error) {
          // Already closed.
        }
      }
      if (run) untrackSocket(run, socket);
    }
  };
}

function trackSocket(run, socket) {
  run.sockets.push(socket);
}

function untrackSocket(run, socket) {
  var index = run.sockets.indexOf(socket);
  if (index >= 0) run.sockets.splice(index, 1);
}

function stopError(error) {
  return error === STOP || (error && error.stop === true);
}

function resultError(result) {
  var error = new Error("provider " + result);
  error.tuneResult = result;
  return error;
}

function delay(ms, run) {
  return new Promise(function (resolve, reject) {
    if (run.stopped) {
      reject(STOP);
      return;
    }
    var timer = setTimeout(function () {
      removeTimer(run, timer);
      if (run.stopped) reject(STOP);
      else resolve();
    }, Math.max(0, ms));
    run.timers.push(timer);
  });
}

function removeTimer(run, timer) {
  var index = run.timers.indexOf(timer);
  if (index >= 0) run.timers.splice(index, 1);
}

function resolveUsable(provider, allowPrivate, run, dns, net) {
  return new Promise(function (resolve, reject) {
    if (run.stopped) {
      reject(STOP);
      return;
    }
    var host = String(provider.host || "").trim().replace(/^\[|\]$/g, "");
    if (!host || host.length > 255 || /[\s/@?#]/.test(host)) {
      resolve({ failure: "unreachable" });
      return;
    }
    dns.lookup(host, { all: true }, function (error, addresses) {
      if (run.stopped) {
        reject(STOP);
        return;
      }
      if (error) {
        resolve({ failure: "unreachable" });
        return;
      }
      var list = (typeof addresses === "string" ? [addresses] : addresses || [])
        .map(function (item) {
          return typeof item === "string" ? item : item.address;
        })
        .filter(Boolean);
      if (!list.length) {
        resolve({ failure: "unreachable" });
        return;
      }
      var usable = list.filter(function (address) {
        return !isBlocked(address, allowPrivate, net);
      });
      if (!usable.length) {
        resolve({ failure: "private" });
        return;
      }
      resolve({ addresses: usable });
    });
  });
}

function createTuner(deps) {
  var injected = deps || {};
  var net = injected.net || require("net");
  var tls = injected.tls || require("tls");
  var dns = injected.dns || require("dns");
  var https = injected.https || require("https");
  var http = injected.http || require("http");
  var urlLib = require("url");
  var timing = injected.timing || {};
  function timingValue(name, fallback) {
    return timing[name] != null ? Number(timing[name]) : fallback;
  }
  var stepMs = timingValue("stepMs", STEP_MS);
  var settleMs = timingValue("settleMs", SETTLE_MS);
  var warmupMs = timingValue("warmupMs", WARMUP_MS);
  var minStepMs = timingValue("minStepMs", MIN_STEP_MS);
  var pollMs = timingValue("pollMs", POLL_MS);
  var maxStepBytes = timingValue("maxStepBytes", MAX_STEP_BYTES);
  var readTimeoutMs = timingValue("readTimeoutMs", READ_TIMEOUT_MS);
  var missingSample = timingValue("missingSample", MISSING_SAMPLE);
  var signOutMs = timingValue("signOutMs", SIGN_OUT_MS);
  var minDrainMs = timingValue("minDrainMs", 3000);
  var maxDrainMs = timingValue("maxDrainMs", 15000);
  var legacyCa = null;
  try {
    legacyCa = require("./legacy-trusted-ca.cjs")();
  } catch (error) {
    legacyCa = null;
  }

  var state = {
    running: false,
    stopped: false,
    progress: null,
    outcome: null,
    token: 0,
    run: null
  };

  function emitProgress(run, phase, connections, port, tlsOn, readings) {
    if (run.token !== state.token || state.stopped) return;
    state.progress = {
      phase: phase,
      connections: connections,
      port: port,
      tls: Boolean(tlsOn),
      readings: readings.map(function (reading) {
        return {
          port: reading.port,
          tls: Boolean(reading.tls),
          connections: reading.connections,
          mbps: reading.mbps
        };
      })
    };
  }

  function finishSuccess(run, result) {
    if (run.token !== state.token || state.stopped) return;
    state.running = false;
    state.progress = null;
    state.outcome = { ok: true, result: result };
  }

  function finishFailure(run, reason, connect) {
    if (run.token !== state.token || state.stopped) return;
    state.running = false;
    state.progress = null;
    var failure = { ok: false, reason: reason };
    if (connect) failure.connect = connect;
    state.outcome = failure;
  }

  function cancelRun(run) {
    if (!run) return;
    run.stopped = true;
    run.timers.slice().forEach(function (timer) {
      clearTimeout(timer);
      clearInterval(timer);
    });
    run.timers = [];
    run.sockets.slice().forEach(function (socket) {
      try {
        socket.destroy();
      } catch (error) {
        // Already closed.
      }
    });
    run.sockets = [];
  }

  function openOnAddresses(run, provider, addresses) {
    var deadline = Date.now() + 10000;
    var attempt = 0;

    function next() {
      return new Promise(function (resolve, reject) {
        if (run.stopped) {
          reject(STOP);
          return;
        }
        if (attempt >= addresses.length) {
          reject(resultError("unreachable"));
          return;
        }
        var left = deadline - Date.now();
        if (left <= 0) {
          reject(resultError("unreachable"));
          return;
        }
        var remaining = addresses.length - attempt;
        var timeout = Math.max(Math.floor(left / remaining), Math.min(left, 2000));
        var address = addresses[attempt++];
        var settled = false;
        var tlsPhase = false;
        var socket = null;
        var protocol = null;
        var reader = null;
        var timer = null;

        function cleanup() {
          if (timer) clearTimeout(timer);
          if (socket) {
            try {
              socket.destroy();
            } catch (error) {
              // Already closed.
            }
          }
          if (protocol && protocol !== socket) {
            try {
              protocol.destroy();
            } catch (error) {
              // Already closed.
            }
          }
        }

        function fail(error) {
          if (settled) return;
          settled = true;
          cleanup();
          clearTimeout(timer);
          reject(error);
        }

        function retry(error) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          cleanup();
          if (error && error.tuneResult === "tls") {
            reject(error);
            return;
          }
          next().then(resolve, reject);
        }

        try {
          socket = net.connect({ host: address, port: Number(provider.port) });
        } catch (error) {
          retry(error);
          return;
        }
        trackSocket(run, socket);
        timer = setTimeout(function () {
          retry(resultError("unreachable"));
        }, timeout);

        socket.once("error", function (error) {
          if (tlsPhase && error && !NETWORK_ERRORS.test(String(error.code || ""))) {
            retry(resultError("tls"));
            return;
          }
          retry(error);
        });

        socket.once("connect", function () {
          if (settled) return;
          if (provider.tls === false) {
            protocol = socket;
            startProtocol();
            return;
          }
          tlsPhase = true;
          var options = {
            socket: socket,
            host: String(provider.host || "").trim().replace(/^\[|\]$/g, ""),
            servername: net.isIP(String(provider.host || "").trim()) ? undefined : String(provider.host || "").trim(),
            rejectUnauthorized: true
          };
          if (legacyCa) options.ca = legacyCa;
          try {
            protocol = tls.connect(options, function () {
              if (!settled) startProtocol();
            });
          } catch (error) {
            retry(resultError("tls"));
            return;
          }
          protocol.once("error", function (error) {
            if (settled) return;
            if (error && NETWORK_ERRORS.test(String(error.code || ""))) {
              retry(error);
            } else {
              fail(resultError("tls"));
            }
          });
        });

        function startProtocol() {
          if (settled) return;
          reader = createReader(protocol);
          var session = createSession(protocol, reader, run);
          protocol.setTimeout(readTimeoutMs, function () {
            try {
              protocol.destroy();
            } catch (error) {
              // Already closed.
            }
          });
          reader
            .readLine()
            .then(function (line) {
              var code = String(line || "").slice(0, 3);
              if (code !== "200" && code !== "201") throw resultError("refused");
              var user = String(provider.username || "");
              var pass = String(provider.password || "");
              if (!user && !pass) return { session: session, anonymous: true };
              session.command("AUTHINFO USER " + user);
              return reader.readLine().then(function (userLine) {
                var userCode = String(userLine || "").slice(0, 3);
                if (userCode === "281") return { session: session, anonymous: false };
                if (userCode === "502") throw resultError("refused");
                if (userCode !== "381") throw resultError("auth");
                session.command("AUTHINFO PASS " + pass);
                return reader.readLine().then(function (passLine) {
                  var passCode = String(passLine || "").slice(0, 3);
                  if (passCode === "281") return { session: session, anonymous: false };
                  if (passCode === "502") throw resultError("refused");
                  throw resultError("auth");
                });
              });
            })
            .then(
              function (result) {
                if (settled) {
                  result.session.close();
                  return;
                }
                settled = true;
                clearTimeout(timer);
                resolve(result.session);
              },
              function (error) {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                try {
                  session.close();
                } catch (closeError) {
                  // Already closed.
                }
                cleanup();
                if (run.stopped) {
                  reject(STOP);
                  return;
                }
                if (error && error.tuneResult) {
                  reject(error);
                  return;
                }
                next().then(resolve, reject);
              }
            );
        }
      });
    }

    return next();
  }

  function openBatch(run, provider, addresses, count) {
    var tasks = [];
    for (var i = 0; i < count; i += 1) {
      tasks.push(
        openOnAddresses(run, provider, addresses).then(
          function (session) {
            return { session: session, result: "success" };
          },
          function (error) {
            if (stopError(error)) throw STOP;
            return { session: null, result: (error && error.tuneResult) || "unreachable" };
          }
        )
      );
    }
    return Promise.all(tasks);
  }

  function signOut(run, sessions) {
    if (!sessions.length) return Promise.resolve();
    sessions.forEach(function (session) {
      try {
        session.command("QUIT");
      } catch (error) {
        // Ignore.
      }
    });
    var waits = sessions.map(function (session) {
      return new Promise(function (resolve) {
        var done = false;
        var timer = setTimeout(function () {
          if (done) return;
          done = true;
          resolve();
        }, signOutMs);
        run.timers.push(timer);
        session.readLine().then(
          function () {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve();
          },
          function () {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve();
          }
        );
      });
    });
    return Promise.all(waits).then(function () {
      sessions.forEach(function (session) {
        session.close();
      });
    });
  }

  function downloadTestArticles(run) {
    return new Promise(function (resolve, reject) {
      var redirects = 0;
      var finished = false;
      function done(error, value) {
        if (finished) return;
        finished = true;
        if (error) reject(error);
        else resolve(value);
      }
      function get(url) {
        if (run.stopped) {
          done(STOP);
          return;
        }
        var client = /^http:/i.test(url) ? http : https;
        var request;
        try {
          var requestOptions = urlLib.parse(url);
          requestOptions.headers = { "User-Agent": USER_AGENT, "Accept-Encoding": "identity" };
          if (legacyCa) requestOptions.ca = legacyCa;
          request = client.get(
            requestOptions,
            function (response) {
              var status = response.statusCode || 0;
              if ((status === 301 || status === 302 || status === 303 || status === 307 || status === 308) && response.headers.location) {
                response.resume();
                redirects += 1;
                if (redirects > 5) {
                  done(new Error("test nzb redirects"));
                  return;
                }
                var nextUrl = response.headers.location;
                if (!/^https?:/i.test(nextUrl)) {
                  nextUrl = urlLib.resolve(url, nextUrl);
                }
                get(nextUrl);
                return;
              }
              if (status < 200 || status >= 300) {
                response.resume();
                done(new Error("test nzb http " + status));
                return;
              }
              var chunks = [];
              var size = 0;
              response.on("data", function (chunk) {
                if (finished) return;
                size += chunk.length;
                if (size > MAX_NZB_BYTES) {
                  try {
                    request.abort();
                  } catch (error) {
                    // Ignore.
                  }
                  done(new Error("test nzb too large"));
                  return;
                }
                chunks.push(chunk);
              });
              response.on("end", function () {
                if (finished) return;
                try {
                  var text = Buffer.concat(chunks).toString("utf8");
                  var ids = TunePlan.messageIds(text);
                  if (ids.length < MIN_ARTICLES) done(new Error("test nzb too few articles"));
                  else done(null, ids);
                } catch (error) {
                  done(error);
                }
              });
              response.on("error", function (error) {
                done(error);
              });
            }
          );
        } catch (error) {
          done(error);
          return;
        }
        request.setTimeout(30000, function () {
          try {
            request.abort();
          } catch (error) {
            // Ignore.
          }
          done(new Error("test nzb timeout"));
        });
        request.on("error", function (error) {
          if (run.stopped) done(STOP);
          else done(error);
        });
      }
      get(TEST_NZB_URL);
    });
  }

  function worker(session, articles, pipeline, stats, run, nextIndex) {
    var info = { done: false };
    var quitting = false;

    function nextArticle() {
      var id = articles[nextIndex.value % articles.length];
      nextIndex.value += 1;
      return id;
    }

    function quitAndRead() {
      if (!quitting) {
        quitting = true;
        try {
          session.command("QUIT");
        } catch (error) {
          // Ignore.
        }
      }
    }

    function sendNext() {
      if (stats.ending) {
        quitAndRead();
        return;
      }
      session.command("BODY <" + nextArticle() + ">");
    }

    function loop() {
      return session.readLine().then(
        function (line) {
          var code = String(line || "").slice(0, 3);
          if (code === "222") {
            stats.answered += 1;
            return session.skipBody().then(function (bytes) {
              stats.received += bytes;
              stats.bodies += 1;
              if (stats.ending) {
                quitAndRead();
                return loop();
              }
              sendNext();
              return loop();
            });
          }
          if (code === "430" || code === "423") {
            stats.answered += 1;
            stats.missing += 1;
            if (stats.ending) {
              quitAndRead();
              return loop();
            }
            sendNext();
            return loop();
          }
          info.done = true;
          return;
        },
        function () {
          info.done = true;
        }
      );
    }

    if (run.stopped) {
      info.done = true;
      return info;
    }
    for (var i = 0; i < pipeline; i += 1) {
      session.command("BODY <" + nextArticle() + ">");
    }
    loop();
    return info;
  }

  function waitWorkers(run, workers, deadline) {
    if (workers.every(function (item) { return item.done; })) return Promise.resolve(true);
    return new Promise(function (resolve, reject) {
      var timer = setInterval(function () {
        if (run.stopped) {
          clearInterval(timer);
          reject(STOP);
          return;
        }
        if (workers.every(function (item) { return item.done; })) {
          clearInterval(timer);
          removeTimer(run, timer);
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          clearInterval(timer);
          removeTimer(run, timer);
          resolve(false);
        }
      }, 25);
      run.timers.push(timer);
    });
  }

  function finishMeasure(run, sessions, workers, stats, pipeline, bytesPerSecond) {
    stats.ending = true;
    var start = Date.now();
    var drainMs = TunePlan.drainMs(
      sessions.length,
      pipeline,
      stats.received / Math.max(1, stats.bodies),
      bytesPerSecond
    );
    drainMs = Math.max(minDrainMs, Math.min(maxDrainMs, drainMs));
    return waitWorkers(run, workers, start + drainMs).then(function (allDone) {
      sessions.forEach(function (session) {
        session.close();
      });
      return allDone ? Date.now() - start : null;
    });
  }

  function measure(stateRun, provider, addresses, phase, port, tlsOn, connections, pipeline, articles, readings, nextIndex, emit) {
    var run = stateRun;
    var failure = { reason: null };
    emitProgress(run, phase, connections, port, tlsOn, readings);
    var target = copyProvider(provider, { port: port, tls: tlsOn });
    return openBatch(run, target, addresses, connections).then(function (opened) {
      var sessions = [];
      opened.forEach(function (entry) {
        if (entry && entry.session) sessions.push(entry.session);
      });
      if (!sessions.length) {
        failure.reason = "connect";
        return delay(settleMs, run).then(function () {
          return { reading: null, failure: failure.reason };
        });
      }
      var stats = { received: 0, bodies: 0, answered: 0, missing: 0, ending: false };
      var workers = sessions.map(function (session) {
        return worker(session, articles, pipeline, stats, run, nextIndex);
      });
      return delay(warmupMs, run)
        .then(function () {
          var startBytes = stats.received;
          var start = Date.now();
          return new Promise(function (resolve, reject) {
            var timer = setInterval(function () {
              if (run.stopped) {
                clearInterval(timer);
                reject(STOP);
                return;
              }
              var elapsed = Date.now() - start;
              if (
                elapsed >= stepMs ||
                (elapsed >= minStepMs && stats.received - startBytes >= maxStepBytes) ||
                workers.every(function (item) {
                  return item.done;
                })
              ) {
                clearInterval(timer);
                removeTimer(run, timer);
                resolve();
              }
            }, pollMs);
            run.timers.push(timer);
          }).then(function () {
            var seconds = (Date.now() - start) / 1000;
            var bytes = stats.received - startBytes;
            var bytesPerSecond = seconds > 0 ? bytes / seconds : 0;
            run.downloaded += stats.received;
            if (stats.answered >= missingSample && stats.missing * 2 > stats.answered) {
              failure.reason = "missing_articles";
              return finishMeasure(run, sessions, workers, stats, pipeline, bytesPerSecond).then(function (spent) {
                return delay(spent == null ? settleMs : Math.max(0, settleMs - spent), run).then(function () {
                  return { reading: null, failure: failure.reason };
                });
              });
            }
            if (bytes <= 0) {
              failure.reason = "too_slow";
              return finishMeasure(run, sessions, workers, stats, pipeline, bytesPerSecond).then(function (spent) {
                return delay(spent == null ? settleMs : Math.max(0, settleMs - spent), run).then(function () {
                  return { reading: null, failure: failure.reason };
                });
              });
            }
            var reading = {
              port: port,
              tls: Boolean(tlsOn),
              connections: sessions.length,
              mbps: (bytes * 8) / 1e6 / seconds
            };
            readings.push(reading);
            emitProgress(run, phase, connections, port, tlsOn, readings);
            return finishMeasure(run, sessions, workers, stats, pipeline, bytesPerSecond).then(function (spent) {
              var rest = spent == null ? settleMs : Math.max(0, settleMs - spent);
              return delay(rest, run).then(function () {
                return { reading: reading, failure: null };
              });
            });
          });
        })
        .then(null, function (error) {
          sessions.forEach(function (session) {
            session.close();
          });
          throw error;
        });
    });
  }

  function execute(run, provider, allowPrivate, pipeline) {
    var readings = [];
    var nextIndex = { value: Math.floor(Math.random() * 1000000) };
    var lastFailure = null;
    run.downloaded = 0;
    function emit(phase, connections, port, tlsOn) {
      emitProgress(run, phase, connections, port, tlsOn, readings);
    }

    var testDataPromise = downloadTestArticles(run).then(
      function (ids) {
        return ids;
      },
      function (error) {
        if (stopError(error)) throw STOP;
        return null;
      }
    );

    return resolveUsable(provider, allowPrivate, run, dns, net)
      .then(function (resolved) {
        if (resolved.failure) {
          finishFailure(run, "connect", resolved.failure);
          return null;
        }
        var addresses = resolved.addresses;
        var cap = TunePlan.probeCap(provider.connections);
        var held = [];
        var limit = null;

        function openLimitBatch(count) {
          return openBatch(run, provider, addresses, count);
        }

        function limitLoop() {
          if (held.length >= cap) return Promise.resolve();
          emit("limit", held.length, provider.port, provider.tls);
          var batchSize = Math.min(TunePlan.PROBE_BATCH, cap - held.length);
          return openLimitBatch(batchSize).then(function (batch) {
            batch.forEach(function (entry) {
              if (entry.session) held.push(entry.session);
            });
            var failed = null;
            batch.forEach(function (entry) {
              if (!entry.session && !failed) failed = entry;
            });
            if (!failed) return limitLoop();
            if (!held.length) {
              finishFailure(run, "connect", failed.result);
              return Promise.resolve({ stop: true });
            }
            return openBatch(run, provider, addresses, 1).then(function (retryList) {
              var retry = retryList[0];
              if (retry.session) {
                held.push(retry.session);
                return limitLoop();
              }
              if (
                retry.result === "refused" &&
                batch.some(function (entry) {
                  return entry.result === "refused";
                })
              ) {
                limit = held.length;
              }
              return undefined;
            });
          });
        }

        return limitLoop()
          .then(function (stopResult) {
            var tried = limit == null ? held.length : limit + 1;
            return signOut(run, held).then(function () {
              held = [];
              if (stopResult && stopResult.stop) return { aborted: true };
              return delay(settleMs, run).then(function () {
                return testDataPromise.then(function (articles) {
                  if (articles == null) {
                    finishFailure(run, "test_data");
                    return { aborted: true };
                  }
                  var usable = TunePlan.usable(limit, tried);
                  var ports = TunePlan.ports(provider);
                  var portConnections = Math.min(TunePlan.PORT_CONNECTIONS, usable);
                  var current = { port: Number(provider.port), tls: provider.tls !== false };

                  function portLoop(index) {
                    if (index >= ports.length) return Promise.resolve();
                    var candidate = ports[index];
                    return measure(
                      run,
                      provider,
                      addresses,
                      "port",
                      candidate.port,
                      candidate.tls,
                      portConnections,
                      pipeline,
                      articles,
                      readings,
                      nextIndex,
                      emit
                    ).then(function (result) {
                      if (!result.reading) {
                        lastFailure = result.failure;
                        if (result.failure === "missing_articles") {
                          finishFailure(run, "missing_articles");
                          return Promise.resolve({ aborted: true });
                        }
                      }
                      return portLoop(index + 1);
                    });
                  }

                  return portLoop(0).then(function (portStop) {
                    if (portStop && portStop.aborted) return { aborted: true };
                    var working = readings.filter(function (reading) {
                      return reading.mbps > 0;
                    });
                    if (!working.length) {
                      finishFailure(run, lastFailure || "too_slow");
                      return { aborted: true };
                    }
                    var sameCount = Math.min.apply(
                      null,
                      working.map(function (reading) {
                        return reading.connections;
                      })
                    );
                    var comparable = [];
                    var chain = Promise.resolve();
                    working.forEach(function (reading) {
                      chain = chain.then(function () {
                        if (reading.connections === sameCount) {
                          comparable.push(reading);
                          return undefined;
                        }
                        return measure(
                          run,
                          provider,
                          addresses,
                          "port",
                          reading.port,
                          reading.tls,
                          sameCount,
                          pipeline,
                          articles,
                          readings,
                          nextIndex,
                          emit
                        ).then(function (again) {
                          if (again.reading && again.reading.connections === sameCount) comparable.push(again.reading);
                        });
                      });
                    });
                    return chain.then(function () {
                      function isCurrent(reading) {
                        return reading.port === current.port && Boolean(reading.tls) === Boolean(current.tls);
                      }
                      var now = null;
                      comparable.forEach(function (reading) {
                        if (isCurrent(reading)) now = reading;
                      });
                      var choice = null;
                      if (now == null && working.some(isCurrent)) {
                        choice = current;
                      } else if (comparable.length) {
                        var best = comparable[0];
                        comparable.forEach(function (reading) {
                          if (reading.mbps > best.mbps) best = reading;
                        });
                        choice =
                          now != null && best.mbps < now.mbps * TunePlan.PORT_WIN
                            ? current
                            : { port: best.port, tls: Boolean(best.tls) };
                      }
                      if (!choice) {
                        finishFailure(run, lastFailure || "too_slow");
                        return { aborted: true };
                      }
                      var port = choice.port;
                      var tlsChoice = Boolean(choice.tls);
                      var rising = [];
                      var ladder = TunePlan.ladder(usable);
                      var connectionFailure = null;

                      function ladderLoop(index) {
                        if (index >= ladder.length) return Promise.resolve();
                        return measure(
                          run,
                          provider,
                          addresses,
                          "connections",
                          port,
                          tlsChoice,
                          ladder[index],
                          pipeline,
                          articles,
                          readings,
                          nextIndex,
                          emit
                        ).then(function (result) {
                          rising.push(result.reading ? result.reading.mbps : 0);
                          if (!result.reading && result.failure === "connect") connectionFailure = "connect";
                          if (connectionFailure) return undefined;
                          if (TunePlan.stopRising(rising)) return undefined;
                          return ladderLoop(index + 1);
                        });
                      }

                      return ladderLoop(0).then(function () {
                        var currentAllowance = Number(provider.connections);
                        var hasCurrent = readings.some(function (reading) {
                          return (
                            reading.port === port &&
                            Boolean(reading.tls) === tlsChoice &&
                            reading.connections === currentAllowance
                          );
                        });
                        var ensureCurrent = Promise.resolve();
                        if (currentAllowance <= usable && !hasCurrent) {
                          ensureCurrent = measure(
                            run,
                            provider,
                            addresses,
                            "connections",
                            port,
                            tlsChoice,
                            currentAllowance,
                            pipeline,
                            articles,
                            readings,
                            nextIndex,
                            emit
                          ).then(function () {});
                        }
                        return ensureCurrent.then(function () {
                          var round = readings.filter(function (reading) {
                            return reading.port === port && Boolean(reading.tls) === tlsChoice;
                          });
                          var initial = TunePlan.averages(round, function (reading) {
                            return reading.connections;
                          });
                          var candidate = TunePlan.fastestConnections(round);
                          if (candidate == null) {
                            finishFailure(run, "too_slow");
                            return { aborted: true };
                          }
                          var repeats = {};
                          var repeatCounts = TunePlan.countsToRepeat(currentAllowance, candidate, initial);
                          var repeatChain = Promise.resolve();
                          repeatCounts.forEach(function (count) {
                            repeatChain = repeatChain.then(function () {
                              return measure(
                                run,
                                provider,
                                addresses,
                                "connections",
                                port,
                                tlsChoice,
                                count,
                                pipeline,
                                articles,
                                readings,
                                nextIndex,
                                emit
                              ).then(function (result) {
                                if (result.reading && result.reading.connections === count) repeats[count] = result.reading.mbps;
                              });
                            });
                          });
                          return repeatChain.then(function () {
                            var finalReadings = readings.filter(function (reading) {
                              return reading.port === port && Boolean(reading.tls) === tlsChoice;
                            });
                            var fastest = TunePlan.fastestConnections(finalReadings);
                            if (fastest == null) {
                              finishFailure(run, "too_slow");
                              return;
                            }
                            var recommended = TunePlan.recommend(
                              currentAllowance,
                              fastest,
                              limit,
                              tried,
                              initial,
                              repeats
                            );
                            var speeds = TunePlan.averages(finalReadings, function (reading) {
                              return reading.connections;
                            });
                            var mbps = speeds[String(recommended)];
                            if (mbps == null) {
                              var bestBelow = null;
                              Object.keys(speeds).forEach(function (key) {
                                var count = Number(key);
                                if (count <= recommended && (bestBelow == null || speeds[key] > speeds[String(bestBelow)])) {
                                  bestBelow = count;
                                }
                              });
                              mbps = bestBelow != null ? speeds[String(bestBelow)] : speeds[String(fastest)];
                            }
                            finishSuccess(run, {
                              limit: limit,
                              tried: tried,
                              port: port,
                              tls: tlsChoice,
                              connections: recommended,
                              fastestConnections: fastest,
                              mbps: mbps,
                              readings: readings.map(function (reading) {
                                return {
                                  port: reading.port,
                                  tls: Boolean(reading.tls),
                                  connections: reading.connections,
                                  mbps: reading.mbps
                                };
                              }),
                              downloadedBytes: run.downloaded
                            });
                          });
                        });
                      });
                    });
                  });
                });
              });
            });
          })
          .then(
            function () {
              if (held.length) signOut(run, held);
            },
            function (error) {
              if (held.length) signOut(run, held);
              throw error;
            }
          );
      })
      .then(
        function (result) {
          if (result && result.aborted) return undefined;
          return undefined;
        },
        function (error) {
          if (stopError(error) || run.stopped) return undefined;
          finishFailure(run, "connect", (error && error.tuneResult) || "unreachable");
        }
      );
  }

  return {
    TunePlan: TunePlan,
    status: function () {
      return {
        running: state.running,
        stopped: state.stopped,
        progress: state.progress,
        outcome: state.outcome
      };
    },
    stop: function () {
      if (!state.running && !state.run) return;
      cancelRun(state.run);
      state.run = null;
      state.token += 1;
      state.running = false;
      state.progress = null;
      state.outcome = null;
      state.stopped = true;
    },
    start: function (options) {
      if (state.running) return { ok: true, alreadyRunning: true };
      var body = options || {};
      var provider = {
        host: String(body.host || "").trim(),
        port: Number(body.port) || 0,
        tls: body.tls !== false,
        username: String(body.username || ""),
        password: String(body.password || ""),
        connections: Math.max(1, Number(body.connections) || 20)
      };
      if (!provider.host || provider.port < 1 || provider.port > 65535) return { ok: false, error: "invalid" };
      if (state.run) cancelRun(state.run);
      state.token += 1;
      var run = {
        token: state.token,
        stopped: false,
        sockets: [],
        timers: [],
        downloaded: 0
      };
      state.run = run;
      state.running = true;
      state.stopped = false;
      state.progress = { phase: "limit", connections: 0, port: provider.port, tls: provider.tls, readings: [] };
      state.outcome = null;
      var pipeline = Math.max(1, Math.min(16, Number(body.pipeline) || 4));
      Promise.resolve()
        .then(function () {
          return execute(run, provider, body.allowPrivateNetwork === true, pipeline);
        })
        .then(
          function () {
            if (state.run === run && state.running && !run.stopped) {
              state.running = false;
              state.progress = null;
            }
          },
          function () {
            if (handleErrorSTOP(run)) return;
            finishFailure(run, "connect", "unreachable");
          }
        );
      return { ok: true };
    }
  };

  function handleErrorSTOP(run) {
    return run === state.run && run.stopped;
  }
}

module.exports = {
  TunePlan: TunePlan,
  createTuner: createTuner,
  constants: {
    TEST_NZB_URL: TEST_NZB_URL,
    STEP_MS: STEP_MS,
    SETTLE_MS: SETTLE_MS,
    WARMUP_MS: WARMUP_MS,
    MIN_STEP_MS: MIN_STEP_MS,
    POLL_MS: POLL_MS,
    MAX_STEP_BYTES: MAX_STEP_BYTES,
    READ_TIMEOUT_MS: READ_TIMEOUT_MS,
    MIN_ARTICLES: MIN_ARTICLES,
    MISSING_SAMPLE: MISSING_SAMPLE,
    SIGN_OUT_MS: SIGN_OUT_MS,
    MAX_NZB_BYTES: MAX_NZB_BYTES
  }
};
