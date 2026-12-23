import { resumeId } from "./vegaResume.js";
import { parseClearKeys } from "../../core/streams/clearKeys.js";

// Makes the shared <video> element drive the native Vega player, which renders
// under the transparent WebView (vega/src/NativePlayer.tsx). The page keeps its
// own controls, subtitles, resume and progress code.
const RELAYED_EVENTS = new Set([
  "loadedmetadata",
  "canplay",
  "playing",
  "waiting",
  "pause",
  "seeked",
  "ended",
  "error"
]);

function emptyState() {
  return {
    time: 0,
    duration: NaN,
    readyState: 0,
    paused: true,
    ended: false,
    buffered: 0,
    width: 0,
    height: 0,
    at: 0,
    advancing: false
  };
}

export function installVegaVideoElement(video) {
  const listeners = new EventTarget();
  let session = 0;
  let source = "";
  let state = emptyState();
  let seekTarget = null;
  let rate = 1;
  let volume = 1;
  let muted = false;
  let error = null;
  let tracks = [];
  let ready = false;
  let pendingPlay = null;
  let levelsListener = null;

  const post = (op, values = {}) =>
    globalThis.ReactNativeWebView.postMessage(
      JSON.stringify({ type: "player", session, op, ...values })
    );
  const emit = (name) => video.dispatchEvent(new Event(name));
  const settlePlay = (failure) => {
    const play = pendingPlay;
    pendingPlay = null;
    if (failure) play?.reject(failure);
    else play?.resolve();
  };
  const setTracks = (entries) => {
    tracks = entries.map((entry, index) => ({
      ...entry,
      id: String(index),
      index,
      kind: index === 0 ? "main" : "alternative",
      get enabled() {
        return entry.enabled;
      },
      set enabled(value) {
        if (!value || entry.enabled) return;
        entries.forEach((other) => {
          other.enabled = other === entry;
        });
        post("audio", { index });
        listeners.dispatchEvent(new Event("change"));
      }
    }));
    tracks.addEventListener = listeners.addEventListener.bind(listeners);
    tracks.removeEventListener = listeners.removeEventListener.bind(listeners);
  };
  setTracks([]);

  const close = () => {
    if (source) post("close");
    session += 1;
    source = "";
    state = emptyState();
    seekTarget = null;
    error = null;
    ready = false;
    setTracks([]);
    settlePlay(new DOMException("Playback interrupted", "AbortError"));
    document.documentElement.classList.remove("vega-native-video");
  };

  const define = (name, get, set) =>
    Object.defineProperty(video, name, { configurable: true, get, set });

  // Only loadNativeSource() opens media; ignore MediaSource URLs from web players.
  define(
    "src",
    () => source,
    () => {}
  );
  define("currentSrc", () => source);
  define("srcObject", () => null);
  define("error", () => error);
  define("audioTracks", () => tracks);
  define("paused", () => state.paused);
  define("ended", () => state.ended);
  define("seeking", () => seekTarget !== null);
  define("readyState", () => state.readyState);
  define("networkState", () => (source ? (state.readyState >= 3 ? 1 : 2) : 0));
  define("duration", () => state.duration);
  define("videoWidth", () => state.width);
  define("videoHeight", () => state.height);
  define("buffered", () => ({
    length: state.buffered > 0 ? 1 : 0,
    start: () => Math.min(state.time, state.buffered),
    end: () => state.buffered
  }));
  define(
    "currentTime",
    () => {
      if (seekTarget !== null) return seekTarget;
      if (!state.advancing) return state.time;
      // Native reports arrive four times a second; subtitles need finer steps.
      const elapsed = Math.min(1, (Date.now() - state.at) / 1000) * rate;
      return Math.min(state.time + elapsed, state.duration || Infinity);
    },
    (value) => {
      const time = Math.max(0, Number(value) || 0);
      if (!source) return;
      seekTarget = time;
      state.ended = false;
      emit("seeking");
      post("seek", { time });
    }
  );
  define(
    "playbackRate",
    () => rate,
    (value) => {
      rate = Number(value) || 1;
      if (source) post("rate", { rate });
      emit("ratechange");
    }
  );
  const postVolume = () => source && post("volume", { volume: muted ? 0 : volume });
  define(
    "volume",
    () => volume,
    (value) => {
      volume = Math.min(1, Math.max(0, Number(value)));
      postVolume();
    }
  );
  define(
    "muted",
    () => muted,
    (value) => {
      muted = Boolean(value);
      postVolume();
    }
  );

  video.canPlayType = (type) =>
    /mpegurl|dash\+xml|mp4|matroska|webm|quicktime|mp2t|x-msvideo/i.test(type) ? "maybe" : "";
  video.canMeasureAudio = () => Boolean(state.canMeasureAudio);
  video.setAudioLevelListener = (listener) => {
    levelsListener = listener;
    if (source) post("meter", { enable: Boolean(listener) });
  };
  video.loadNativeSource = (
    url,
    mimeType = "",
    headers = {},
    clearKeys = null,
    audioDelay = null
  ) => {
    close();
    source = String(url);
    document.documentElement.classList.add("vega-native-video");
    post("open", {
      url: source,
      resumeId: resumeId(source),
      sampling: Boolean(levelsListener),
      mimeType: mimeType || "",
      headers,
      clearKeys: Object.fromEntries(parseClearKeys(clearKeys).map(({ kid, key }) => [kid, key])),
      audioDelay: audioDelay && { delayMs: audioDelay.delayMs, language: audioDelay.language },
      rate
    });
    postVolume();
    emit("loadstart");
    return true;
  };
  video.setNativeAspect = (mode) => source && post("aspect", { mode });
  video.load = () => {};
  video.removeAttribute = (name) => {
    if (name === "src") {
      const hadSource = Boolean(source);
      close();
      if (hadSource) emit("emptied");
    } else HTMLVideoElement.prototype.removeAttribute.call(video, name);
  };
  video.play = () => {
    if (!source) return Promise.reject(new DOMException("No media loaded", "AbortError"));
    if (!state.paused && state.readyState >= 3) return Promise.resolve();
    state.paused = false;
    emit("play");
    post("play");
    if (!pendingPlay) {
      pendingPlay = {};
      pendingPlay.promise = new Promise((resolve, reject) => {
        Object.assign(pendingPlay, { resolve, reject });
      });
    }
    return pendingPlay.promise;
  };
  video.pause = () => {
    if (!source || state.paused) return;
    state.time = video.currentTime;
    state.paused = true;
    state.advancing = false;
    post("pause");
    settlePlay(new DOMException("Playback paused", "AbortError"));
    emit("pause");
  };

  globalThis.__NUVIO_VEGA_PLAYER__ = (messageSession, message) => {
    if (messageSession !== session || !source) return;
    const { event } = message;
    const pausedByPage = state.paused;
    state = { ...state, ...message.state, at: Date.now() };
    // The page owns the intent; native reports may predate the last command.
    if (event !== "pause" && event !== "playing") state.paused = pausedByPage;
    state.advancing = !state.paused && message.state.advancing;
    if (message.tracks) setTracks(message.tracks);
    if (message.audioLevels?.length && seekTarget === null) levelsListener?.(message.audioLevels);
    if (event === "seeked") {
      if (message.time !== undefined && message.time !== seekTarget) return;
      seekTarget = null;
    }
    if (event === "timeupdate") {
      if (seekTarget === null) emit(event);
      return;
    }
    if (!RELAYED_EVENTS.has(event)) return;
    if (event === "loadedmetadata") {
      // Switching audio reopens the file: the page must not start over.
      if (ready) return;
      ready = true;
      emit("durationchange");
      emit("loadedmetadata");
      emit("loadeddata");
      return;
    }
    if (event === "pause" && pausedByPage) return;
    if (event === "ended") state.paused = true;
    if (event === "playing") settlePlay();
    if (event === "error") {
      error = { code: message.code || 4, message: message.message || "Playback failed" };
      settlePlay(new Error("Playback failed"));
    }
    emit(event);
  };
}
