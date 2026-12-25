// Test build for issue #2340: records what the player does and keeps it across
// app and TV restarts, so it can be read in Console debug afterwards.
import { subscribeToConsoleDebugEvents, getConsoleDebugEvents } from "./consoleDebugBuffer.js";

const MAX_LINES = 400;
const DB_NAME = "nuvio-live-trace";
const STATUS_INTERVAL_MS = 10000;
const SAVE_DELAY_MS = 1000;
const JUMP_SECONDS = 1.5;

let previousLines = [];
const sessionLines = [];
let database = null;
let ready = false;
let saveTimer = null;
let controller = null;
let lastTime = null;
let lastTimeAt = 0;
let lastFragment = null;
let lastPlaylist = "";
let audioRange = "";
let videoRange = "";
let lastStatusAt = 0;
let proxyUsed = false;

function redact(value) {
  return String(value ?? "")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[url]")
    .replace(/((?:api_password|authorization|cookie|token)["']?\s*[=:]\s*["']?)[^&\s"',}]+/gi, "$1[redacted]")
    .replace(/\s+/g, " ")
    .trim();
}

export function getLiveTraceLines() {
  return previousLines.concat(sessionLines).slice(-MAX_LINES);
}

function save() {
  saveTimer = null;
  if (!database) return;
  try {
    database.transaction("trace", "readwrite").objectStore("trace").put(getLiveTraceLines().join("\n"), "log");
  } catch (_) {
    // The trace stays readable for this session.
  }
}

export function traceLive(message) {
  const now = new Date();
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map((part) => String(part).padStart(2, "0")).join(":");
  sessionLines.push(`${time} ${redact(message).slice(0, 420)}`);
  if (sessionLines.length > MAX_LINES) sessionLines.splice(0, sessionLines.length - MAX_LINES);
  if (ready && !saveTimer) saveTimer = setTimeout(save, SAVE_DELAY_MS);
}

function openStore() {
  const finish = () => {
    ready = true;
    save();
  };
  try {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("trace");
    request.onerror = finish;
    request.onsuccess = () => {
      database = request.result;
      const read = database.transaction("trace").objectStore("trace").get("log");
      read.onsuccess = () => {
        previousLines = read.result ? String(read.result).split("\n") : [];
        finish();
      };
      read.onerror = finish;
    };
  } catch (_) {
    finish();
  }
}

function ranges(buffered) {
  const parts = [];
  for (let index = 0; index < Number(buffered?.length || 0); index += 1) {
    parts.push(`${buffered.start(index).toFixed(1)}-${buffered.end(index).toFixed(1)}`);
  }
  return parts.join(",") || "none";
}

function streamingProperty(avplay, name) {
  try {
    return avplay?.getStreamingProperty?.(name) ?? "";
  } catch (_) {
    return "?";
  }
}

function usingAvPlay() {
  return controller?.isUsingAvPlay?.() === true;
}

function playbackSeconds() {
  return usingAvPlay() ? Number(controller.avplayCurrentTimeMs || 0) / 1000 : Number(controller?.video?.currentTime || 0);
}

function status(reason) {
  const engine = controller?.playbackEngine;
  if (!engine || engine === "none") return;
  lastStatusAt = Date.now();
  if (controller.lastTizenAvPlayRoute?.viaLocalProxy) proxyUsed = true;
  const base = `${reason} ${engine} type=${controller.currentItemType || "-"} t=${playbackSeconds().toFixed(1)}`;
  if (usingAvPlay()) {
    const avplay = controller.getAvPlay?.();
    const state = controller.getAvPlayState?.() || "";
    const active = state === "PLAYING" || state === "PAUSED";
    const live = active
      ? ` live=${streamingProperty(avplay, "IS_LIVE")} window=${streamingProperty(avplay, "GET_LIVE_DURATION")} bw=${streamingProperty(avplay, "CURRENT_BANDWIDTH")}`
      : "";
    traceLive(
      `${base} state=${state} dur=${Math.round(Number(controller.avplayDurationMs || 0) / 1000)} proxy=${controller.lastTizenAvPlayRoute?.viaLocalProxy === true}${live}`
    );
    return;
  }
  const video = controller.video;
  const quality = video?.getVideoPlaybackQuality?.();
  traceLive(
    `${base} rs=${video?.readyState} paused=${video?.paused} buf=${ranges(video?.buffered)} A=${audioRange} V=${videoRange} drop=${quality?.droppedVideoFrames ?? "-"}/${quality?.totalVideoFrames ?? "-"} aBytes=${video?.webkitAudioDecodedByteCount ?? "-"} lat=${Number(controller.hlsInstance?.latency || 0).toFixed(1)} sn=${lastFragment ?? "-"} list=${lastPlaylist}`
  );
}

export function traceHlsInstance(hls, Hls) {
  traceLive("hls.js created");
  audioRange = "";
  videoRange = "";
  lastFragment = null;
  lastPlaylist = "";
  const on = (name, handler) => {
    if (!Hls.Events[name]) return;
    hls.on(Hls.Events[name], (_, data = {}) => {
      try {
        handler(data);
      } catch (_) {
        // Diagnostics must never affect playback.
      }
    });
  };
  on("MEDIA_ATTACHED", () => traceLive("hls media attached"));
  on("MEDIA_DETACHED", () => traceLive("hls media DETACHED"));
  on("BUFFER_FLUSHING", (data) => {
    // Routine back-buffer trimming ends before the current position.
    if (Number(data.endOffset) <= playbackSeconds()) return;
    traceLive(`hls flush ${data.type || "all"} ${data.startOffset}-${data.endOffset}`);
  });
  on("BUFFER_CODECS", (data) =>
    traceLive(
      `hls codecs ${["audio", "video", "audiovideo"]
        .filter((type) => data[type])
        .map((type) => `${type}=${data[type].container};${data[type].codec || "-"}`)
        .join(" ")}`
    )
  );
  // Which H.264 units the stream has: 5 = IDR, 1 = other pictures, 6 = SEI, 7/8 = SPS/PPS.
  let inspected = 0;
  const inspect = (context, payload) => {
    if (inspected >= 2 || !payload?.byteLength) return;
    inspected += 1;
    const bytes = new Uint8Array(payload);
    const units = {};
    for (let index = 0; index < bytes.length - 3; index += 1) {
      if (bytes[index] === 0 && bytes[index + 1] === 0 && bytes[index + 2] === 1 && bytes[index + 3] < 0x80) {
        const type = bytes[index + 3] & 31;
        units[type] = (units[type] || 0) + 1;
      }
    }
    traceLive(`hls units sn=${context.frag?.sn} bytes=${bytes.length} ${JSON.stringify(units)}`);
  };
  // hls.js hands the segment to its worker before any event exposes it.
  if (hls.config?.loader) {
    hls.config.fLoader = class extends hls.config.loader {
      load(context, config, callbacks) {
        super.load(context, config, {
          ...callbacks,
          onSuccess: (response, ...rest) => {
            try {
              inspect(context, response.data);
            } catch (_) {
              // Diagnostics must never affect playback.
            }
            callbacks.onSuccess(response, ...rest);
          }
        });
      }
    };
  }
  on("BUFFER_APPENDED", (data) => {
    if (data.timeRanges?.audio) audioRange = ranges(data.timeRanges.audio);
    if (data.timeRanges?.video) videoRange = ranges(data.timeRanges.video);
  });
  on("FRAG_CHANGED", ({ frag }) => {
    const previous = lastFragment;
    lastFragment = Number(frag.sn);
    if (previous != null && lastFragment === previous + 1) return;
    traceLive(
      `hls frag sn=${frag.sn} cc=${frag.cc} start=${Number(frag.start).toFixed(1)} dur=${Number(frag.duration).toFixed(1)}${previous == null ? "" : lastFragment <= previous ? ` REPEATED after ${previous}` : ` SKIPPED from ${previous}`}`
    );
  });
  on("LEVEL_LOADED", ({ details }) => {
    const playlist = `${details.startSN}-${details.endSN}`;
    const previousEnd = Number(lastPlaylist.split("-")[1]);
    const moved = !lastPlaylist || details.endSN < previousEnd || details.startSN > previousEnd;
    lastPlaylist = playlist;
    if (!moved) return;
    traceLive(`hls playlist ${playlist} live=${details.live} target=${details.targetduration}`);
  });
  // The regular console line skips the transient stalls.
  on("ERROR", (data) =>
    traceLive(
      `hls ERROR fatal=${data.fatal} ${data.details} ${data.sourceBufferName || data.parent || data.frag?.type || ""} sn=${data.frag?.sn ?? "-"} http=${data.response?.code || "-"} ${data.error?.message || data.reason || ""}`
    )
  );
}

// The proxy keeps its own lines; they matter most when playback already ended.
function readProxyTrace(nativeFetch) {
  if (!proxyUsed) return;
  nativeFetch("http://127.0.0.1:2710/proxy/nuvio-live-trace")
    .then((response) => response.json())
    .then((lines) => lines.forEach((line) => traceLive(`proxy ${line}`)))
    .catch((error) => traceLive(`proxy trace unavailable ${error?.message || error}`));
}

// Add-on addresses can hold private keys: only the end of the host is logged.
function traceSourceRequests(nativeFetch) {
  globalThis.fetch = (input, init) => {
    const address = String(input?.url || input || "");
    const request = nativeFetch(input, init);
    if (!/^https?:/i.test(address) || !/\/stream\//i.test(address)) return request;
    const startedAt = Date.now();
    const label = `sources ..${address.split("/")[2].slice(-6)}`;
    traceLive(`${label} requested`);
    request.then(
      (response) => {
        const result = `${label} http=${response.status} ms=${Date.now() - startedAt}`;
        response
          .clone()
          .json()
          .then(
            (body) => traceLive(`${result} streams=${body?.streams?.length ?? "-"}`),
            (error) => traceLive(`${result} unreadable ${error?.name}`)
          );
      },
      (error) => traceLive(`${label} FAILED ms=${Date.now() - startedAt} ${error?.name} ${error?.message}`)
    );
    return request;
  };
}

export function installLivePlaybackTrace(playerController, version) {
  controller = playerController;
  traceLive(`===== app start ${version} test-2340-fix11 =====`);
  openStore();
  const nativeFetch = globalThis.fetch.bind(globalThis);
  traceSourceRequests(nativeFetch);
  setInterval(() => readProxyTrace(nativeFetch), STATUS_INTERVAL_MS);

  let lastEventId = 0;
  subscribeToConsoleDebugEvents(() => {
    const events = getConsoleDebugEvents();
    for (const event of events) {
      if (event.id <= lastEventId) continue;
      lastEventId = event.id;
      // hls.js errors already have their own shorter line.
      if (!event.message.startsWith("[Nuvio playback] hls.js error")) traceLive(`${event.level}: ${event.message}`);
    }
  });

  let boundVideo = null;
  const bind = () => {
    const video = controller.video;
    if (!video || video === boundVideo) return;
    boundVideo = video;
    ["waiting", "avplaybufferingstart", "playing", "pause", "seeking", "seeked", "ended", "avplayprepared", "emptied", "stalled"].forEach(
      (name) => {
        video.addEventListener(name, () => status(`[${name}]`));
      }
    );
    video.addEventListener("error", (event) => {
      traceLive(`PLAYER ERROR ${JSON.stringify(event.detail || { code: video.error?.code, message: video.error?.message })}`);
      status("[error]");
    });
    video.addEventListener("timeupdate", () => {
      const seconds = playbackSeconds();
      const now = Date.now();
      if (lastTime != null) {
        const drift = seconds - lastTime - (now - lastTimeAt) / 1000;
        if (seconds < lastTime - 0.3 || drift > JUMP_SECONDS) {
          traceLive(`CLOCK JUMP ${lastTime.toFixed(1)} -> ${seconds.toFixed(1)}`);
        }
      }
      lastTime = seconds;
      lastTimeAt = now;
    });
  };

  setInterval(() => {
    try {
      bind();
      if (Date.now() - lastStatusAt >= STATUS_INTERVAL_MS) {
        status("status");
      }
    } catch (_) {
      // Diagnostics must never affect playback.
    }
  }, 1000);
}
