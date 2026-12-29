// Loaded only in the VIDAA test package. The demo catalog is built in memory so
// media URLs always point at the current test origin, including its random port.
(function () {
  "use strict";
  var root = new URL("./", location.href).href;
  var base = root + "lab-addon";
  var media = root + "media/";
  var notify = function (code) {
    if (location.pathname.indexOf("/smart/") !== 0) return;
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "/event");
    xhr.setRequestHeader("X-Vidaa-Event", String(code));
    xhr.timeout = 3000;
    xhr.send();
  };
  window.__NUVIO_VIDAA_PREVIEW__ = true;
  notify(80);
  var clips = [
    ["VP9 · WebM", "vp9.webm", "arctic_blue"],
    ["H.264 · MP4", "avc.mp4", "emerald"],
    ["HEVC · MP4", "hevc.mp4", "copper"],
    ["HLS · MPEG-TS", "stream.m3u8", "rose_gold"],
    ["DASH · fMP4", "stream.mpd", "graphite"],
    ["MKV · 2 audio tracks + SRT", "tracks.mkv", "original"]
  ];
  var metas = clips.map(function (clip, index) {
    return {
      id: "vidaalab" + index,
      type: "movie",
      name: clip[0],
      poster: media + index + ".svg",
      background: root + "assets/brand/app_banner_" + clip[2] + ".png",
      description:
        "VIDAA Lab · 60 s · 640 × 360 · Silent test pattern. Check play, pause, seek and subtitles. Guest data only.",
      runtime: "1 min",
      genres: ["VIDAA Lab"]
    };
  });
  var manifest = {
    id: "tv.nuvio.vidaalab",
    version: "1.0.0",
    name: "VIDAA Lab",
    resources: ["catalog", "meta", "stream", "subtitles"],
    types: ["movie"],
    idPrefixes: ["vidaalab"],
    catalogs: [{ type: "movie", id: "clips", name: "VIDAA Lab", extra: [{ name: "search" }] }]
  };
  function answer(route) {
    if (route === "manifest.json") return manifest;
    if (route.indexOf("catalog/movie/clips") === 0) {
      if (/skip=[1-9]/.test(route)) return { metas: [] };
      notify(81);
      var search = route.match(/search=([^&/]+)\.json/);
      var query = search ? decodeURIComponent(search[1]).toLowerCase() : "";
      return {
        metas: metas.filter(function (item) {
          return item.name.toLowerCase().indexOf(query) !== -1;
        })
      };
    }
    var match = route.match(/^(meta|stream|subtitles)\/movie\/vidaalab([0-5])(?:\/|\.json)/);
    if (!match) return {};
    var i = Number(match[2]);
    if (match[1] === "meta") {
      notify(82);
      return { meta: metas[i] };
    }
    var subtitles = [{ id: "lab-en", url: media + "captions.vtt", lang: "eng" }];
    if (match[1] === "subtitles") return { subtitles: subtitles };
    notify(83);
    notify(90 + i);
    return {
      streams: [
        { name: "VIDAA Lab", title: clips[i][0], url: media + clips[i][1], subtitles: subtitles }
      ]
    };
  }
  var original = window.fetch;
  window.fetch = function (input, options) {
    var url = typeof input === "string" ? input : input.url;
    if (url && url.indexOf(base + "/") === 0) {
      return Promise.resolve(
        new Response(JSON.stringify(answer(url.slice(base.length + 1))), {
          headers: { "Content-Type": "application/json" }
        })
      );
    }
    return original.call(window, input, options);
  };
  try {
    if (localStorage.getItem("installedAddonUrls") === null)
      localStorage.setItem("installedAddonUrls", JSON.stringify([base]));
    if (location.pathname.indexOf("/smart/") === 0) {
      localStorage.setItem("skipAuthQrGate", "true");
      localStorage.setItem("hasSeenAuthQrOnFirstLaunch", "true");
    }
  } catch (e) {
    notify(89);
  }
  // A playing event alone does not establish that the video clock advanced.
  var advanced = false;
  document.addEventListener(
    "loadstart",
    function (e) {
      if (e.target.tagName === "VIDEO") advanced = false;
    },
    true
  );
  document.addEventListener(
    "timeupdate",
    function (e) {
      var video = e.target;
      if (
        video.tagName === "VIDEO" &&
        !advanced &&
        video.videoWidth > 0 &&
        !video.paused &&
        !video.seeking &&
        video.currentTime > 0.3 &&
        !video.error
      ) {
        advanced = true;
        notify(96);
      }
    },
    true
  );
  document.addEventListener("visibilitychange", function () {
    notify(document.hidden ? 97 : 98);
  });
  window.addEventListener("error", function (e) {
    if (e.error) notify(99);
  });
  ["playing", "pause", "seeked", "ended", "error"].forEach(function (name, index) {
    document.addEventListener(
      name,
      function (e) {
        if (e.target.tagName === "VIDEO") notify(84 + index);
      },
      true
    );
  });
})();
