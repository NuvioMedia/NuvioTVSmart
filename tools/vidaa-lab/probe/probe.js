(function () {
  "use strict";
  function el(id) {
    return document.getElementById(id);
  }
  function row(label, value) {
    var r = document.createElement("div"),
      b = document.createElement("b");
    r.className = "row";
    r.textContent = label;
    r.appendChild(b);
    el("rows").appendChild(r);
    function set(x) {
      b.textContent = typeof x === "boolean" ? (x ? "yes" : "no") : String(x);
    }
    set(value);
    return set;
  }
  var v = el("v"),
    buttons = document.querySelectorAll("button"),
    i = 0;
  el("ua").textContent =
    navigator.userAgent +
    " · " +
    innerWidth +
    " × " +
    innerHeight +
    " · " +
    location.protocol;
  row("API Hisense_Exit", typeof window.Hisense_Exit === "function");
  row("MediaSource", !!window.MediaSource);
  var wasm = row("WebAssembly", "unavailable");
  try {
    var mod = new WebAssembly.Module(
      new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]),
    );
    new WebAssembly.Instance(mod);
    wasm("instance OK");
  } catch (e) {
    if (window.WebAssembly) wasm("failed");
  }
  var workerStatus = row("Worker", "unavailable");
  function testWorker() {
    var url = URL.createObjectURL(
      new Blob(["postMessage(42)"], { type: "text/javascript" }),
    );
    var w;
    try {
      w = new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    var timer = setTimeout(function () {
      finish("timeout");
    }, 4000);
    function finish(result) {
      clearTimeout(timer);
      w.terminate();
      workerStatus(result);
    }
    w.onmessage = function (e) {
      finish(e.data === 42 ? "message OK" : "failed");
    };
    w.onerror = function () {
      finish("failed");
    };
  }
  try {
    testWorker();
  } catch (e) {
    if (window.Worker) workerStatus("blocked");
  }
  row("Service worker", "serviceWorker" in navigator);
  row("Cache API", "caches" in window);
  row(
    "TCP / UDP (API)",
    typeof window.TCPSocket + " / " + typeof window.UDPSocket,
  );
  row(
    "audioTracks / textTracks",
    ("audioTracks" in v ? "yes" : "no") +
      " / " +
      ("textTracks" in v ? "yes" : "no"),
  );
  var store = row("Launch count", "unavailable");
  try {
    var key = "nuviotv-vidaa-lab-count",
      n = Number(localStorage.getItem(key) || 0) + 1;
    localStorage.setItem(key, String(n));
    store(localStorage.getItem(key));
  } catch (e) {}
  row(
    "Node / require (API)",
    (window.process && window.process.versions && window.process.versions.node
      ? "yes"
      : "no") +
      " / " +
      typeof window.require,
  );
  var db = row("IndexedDB", "pending");
  try {
    var q = indexedDB.open("nuviotv-vidaa-lab", 1);
    q.onsuccess = function () {
      q.result.close();
      db("open OK");
    };
    q.onerror = q.onblocked = function () {
      db("error");
    };
  } catch (e) {
    db("unavailable");
  }
  var range = row("HTTP Range · sample", "pending");
  try {
    var x = new XMLHttpRequest();
    x.open("GET", "test264.mp4");
    x.responseType = "arraybuffer";
    x.timeout = 6000;
    x.setRequestHeader("Range", "bytes=32-47");
    x.onload = function () {
      range(
        x.status === 206 &&
          x.response &&
          x.response.byteLength === 16 &&
          /^bytes 32-47\//.test(x.getResponseHeader("Content-Range") || "")
          ? "206 OK"
          : "HTTP " + x.status + " · unverified",
      );
    };
    x.onerror = x.ontimeout = function () {
      range("error");
    };
    x.send();
  } catch (e) {
    range("unavailable");
  }
  function status(t) {
    el("status").textContent = t;
  }
  var seek = "",
    name = "";
  function play(k) {
    if (k === 3) {
      if (v.readyState < 1) {
        status("Start a video first.");
        return;
      }
      seek = " · seeking";
      v.currentTime = 5;
    } else {
      name = ["H.264", "HEVC", "VP9"][k];
      seek = "";
      v.src = ["test264.mp4", "test265.mp4", "test.webm"][k];
      status(name + " · loading");
    }
    var p = v.play();
    if (p && p.catch)
      p.catch(function (e) {
        if (e.name !== "AbortError") status(name + " · " + e.name);
      });
  }
  v.onseeked = function () {
    seek =
      Math.abs(v.currentTime - 5) < 0.6 ? " · seek OK" : " · seek inaccurate";
  };
  v.ontimeupdate = function () {
    if (v.currentTime > 0 && !v.error)
      status(
        name +
          " · " +
          v.videoWidth +
          "×" +
          v.videoHeight +
          " · " +
          v.currentTime.toFixed(1) +
          " s" +
          seek,
      );
  };
  v.onerror = function () {
    status(name + " · video error " + (v.error ? v.error.code : "?"));
  };
  for (var j = 0; j < buttons.length; j++)
    (function (k) {
      buttons[k].onclick = function () {
        i = k;
        play(k);
      };
    })(j);
  buttons[0].focus();
  document.addEventListener("keydown", function (e) {
    var c = e.keyCode;
    el("key").textContent = "Last key · " + e.key + " / " + c;
    if (c === 37 || c === 39) {
      i = (i + (c === 37 ? 3 : 1)) % 4;
      buttons[i].focus();
      e.preventDefault();
    }
    if (c === 13) {
      e.preventDefault();
      if (!e.repeat) play(i);
    }
  });
})();
