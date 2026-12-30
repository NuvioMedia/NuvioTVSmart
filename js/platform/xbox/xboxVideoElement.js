import { XboxBridge } from "./xboxBridge.js";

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

function normalizeTrackList(entries, onSelect) {
  const listeners = new EventTarget();
  const list = entries.map((entry, index) => ({
    id: String(entry.id ?? index),
    vlcTrackId: Number(entry.id),
    index,
    kind: index === 0 ? "main" : "alternative",
    label: String(entry.title || entry.name || "").trim() || `Track ${index + 1}`,
    language: String(entry.lang || "").trim(),
    codec: String(entry.codec || "").trim(),
    get enabled() {
      return Boolean(entry.selected);
    },
    set enabled(value) {
      if (!value || entry.selected) return;
      entries.forEach((other) => {
        other.selected = other === entry;
      });
      onSelect(Number(entry.id));
      listeners.dispatchEvent(new Event("change"));
    }
  }));
  list.addEventListener = listeners.addEventListener.bind(listeners);
  list.removeEventListener = listeners.removeEventListener.bind(listeners);
  list.dispatchEvent = listeners.dispatchEvent.bind(listeners);
  return list;
}

function normalizeTextTrackList(entries, onSelect) {
  const listeners = new EventTarget();
  const list = entries.map((entry, index) => ({
    id: String(entry.id ?? index),
    vlcTrackId: Number(entry.id),
    index,
    kind: "subtitles",
    label: String(entry.title || entry.name || "").trim() || `Subtitle ${index + 1}`,
    language: String(entry.lang || "").trim(),
    codec: String(entry.codec || "").trim(),
    cues: [],
    activeCues: [],
    get mode() {
      return entry.selected ? "showing" : "disabled";
    },
    set mode(value) {
      const wantShowing = value === "showing";
      if (wantShowing) {
        if (entry.selected) return;
        entries.forEach((other) => {
          other.selected = other === entry;
        });
        onSelect(Number(entry.id));
        listeners.dispatchEvent(new Event("change"));
      } else if (entry.selected) {
        entry.selected = false;
        const anyShowing = entries.some((other) => other.selected);
        if (!anyShowing) {
          onSelect(-1);
        }
        listeners.dispatchEvent(new Event("change"));
      }
    }
  }));
  list.addEventListener = listeners.addEventListener.bind(listeners);
  list.removeEventListener = listeners.removeEventListener.bind(listeners);
  list.dispatchEvent = listeners.dispatchEvent.bind(listeners);
  return list;
}

export function installXboxVideoElement(video, bridge = XboxBridge) {
  let sessionSeq = 0;
  let currentId = "";
  let source = "";
  let state = emptyState();
  let seekTarget = null;
  let rate = 1;
  let volume = 1;
  let muted = false;
  let error = null;
  let ready = false;
  let pendingPlay = null;
  let audioTracks = normalizeTrackList([], () => {});
  let textTracks = normalizeTextTrackList([], () => {});

  const emit = (name) => video.dispatchEvent(new Event(name));
  const settlePlay = (failure) => {
    const play = pendingPlay;
    pendingPlay = null;
    if (failure) play?.reject(failure);
    else play?.resolve();
  };

  const close = () => {
    if (source) {
      bridge.send("player.stop");
    }
    sessionSeq += 1;
    currentId = "";
    source = "";
    state = emptyState();
    seekTarget = null;
    error = null;
    ready = false;
    audioTracks = normalizeTrackList([], () => {});
    textTracks = normalizeTextTrackList([], () => {});
    settlePlay(new DOMException("Playback interrupted", "AbortError"));
    globalThis.document?.documentElement?.classList?.remove("xbox-native-video");
  };

  const define = (name, get, set) =>
    Object.defineProperty(video, name, { configurable: true, get, set });

  define(
    "src",
    () => source,
    () => {}
  );
  define("currentSrc", () => source);
  define("srcObject", () => null);
  define("error", () => error);
  define("audioTracks", () => audioTracks);
  define("textTracks", () => textTracks);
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
      const elapsed = Math.min(1, (Date.now() - state.at) / 1000) * rate;
      return Math.min(state.time + elapsed, state.duration || Infinity);
    },
    (value) => {
      const time = Math.max(0, Number(value) || 0);
      if (!source) return;
      seekTarget = time;
      state.time = time;
      state.ended = false;
      emit("seeking");
      bridge.send("player.seek", { time });
    }
  );
  define(
    "playbackRate",
    () => rate,
    (value) => {
      rate = Number(value) || 1;
      if (source) bridge.send("player.rate", { rate });
      emit("ratechange");
    }
  );
  define(
    "volume",
    () => volume,
    (value) => {
      volume = Math.min(1, Math.max(0, Number(value)));
      if (source) bridge.send("player.volume", { volume: Math.round(volume * 100) });
      emit("volumechange");
    }
  );
  define(
    "muted",
    () => muted,
    (value) => {
      muted = Boolean(value);
      if (source) bridge.send("player.mute", { muted });
      emit("volumechange");
    }
  );

  video.canPlayType = (type) =>
    /mpegurl|dash\+xml|mp4|matroska|webm|quicktime|mp2t|x-msvideo/i.test(String(type || ""))
      ? "maybe"
      : "";

  video.loadNativeSource = (
    url,
    mimeType = "",
    headers = {},
    clearKeys = null,
    audioDelay = null
  ) => {
    close();
    sessionSeq += 1;
    currentId = `xbox-stream-${sessionSeq}`;
    source = String(url || "");
    state.paused = false;
    state.readyState = 1;
    globalThis.document?.documentElement?.classList?.add("xbox-native-video");
    bridge.send("player.open", {
      id: currentId,
      url: source,
      start: 0,
      headers: headers && typeof headers === "object" ? headers : {},
      hwdec: true
    });
    if (audioDelay && Number.isFinite(Number(audioDelay.delayMs))) {
      bridge.send("player.audioDelay", { ms: Number(audioDelay.delayMs) });
    }
    bridge.send("player.volume", { volume: Math.round(volume * 100) });
    bridge.send("player.mute", { muted });
    if (rate !== 1) {
      bridge.send("player.rate", { rate });
    }
    emit("loadstart");
    return true;
  };

  video.setNativeAspect = (mode) => {
    if (source) {
      bridge.send("player.aspect", { mode: String(mode || "fit") });
    }
  };

  video.setNativeSubtitleDelay = (ms) => {
    if (source) {
      bridge.send("player.subtitleDelay", { ms: Number(ms) || 0 });
    }
  };

  video.setNativeAudioDelay = (ms) => {
    if (source) {
      bridge.send("player.audioDelay", { ms: Number(ms) || 0 });
    }
  };

  video.load = () => {};

  video.removeAttribute = (name) => {
    if (name === "src") {
      const hadSource = Boolean(source);
      close();
      if (hadSource) emit("emptied");
    } else if (typeof globalThis.HTMLVideoElement !== "undefined") {
      globalThis.HTMLVideoElement.prototype.removeAttribute.call(video, name);
    }
  };

  video.play = () => {
    if (!source) {
      return Promise.reject(new DOMException("No media loaded", "AbortError"));
    }
    if (!state.paused && state.readyState >= 3) {
      return Promise.resolve();
    }
    state.paused = false;
    emit("play");
    bridge.send("player.play");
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
    bridge.send("player.pause", { paused: true });
    settlePlay(new DOMException("Playback paused", "AbortError"));
    emit("pause");
  };

  const isCurrentEvent = (message) => Boolean(source && message && message.id === currentId);

  const emitMetadataIfReady = () => {
    if (ready) return;
    ready = true;
    state.readyState = Math.max(state.readyState, 3);
    emit("durationchange");
    emit("loadedmetadata");
    emit("loadeddata");
    emit("canplay");
  };

  const unsubscribers = [
    bridge.on("player.duration", (message) => {
      if (!isCurrentEvent(message)) return;
      const duration = Number(message.duration);
      if (Number.isFinite(duration) && duration > 0) {
        state.duration = duration;
        emit("durationchange");
      }
    }),

    bridge.on("player.video", (message) => {
      if (!isCurrentEvent(message)) return;
      state.width = Number(message.width) || 0;
      state.height = Number(message.height) || 0;
      emit("resize");
    }),

    bridge.on("player.ready", (message) => {
      if (!isCurrentEvent(message)) return;
      state.readyState = 4;
      emitMetadataIfReady();
      if (!state.paused) {
        state.advancing = true;
        state.at = Date.now();
        settlePlay();
        emit("playing");
      }
    }),

    bridge.on("player.state", (message) => {
      if (!isCurrentEvent(message)) return;
      const nextState = String(message.state || "");
      if (nextState === "opening" || nextState === "buffering") {
        state.advancing = false;
        emit("waiting");
        return;
      }
      if (nextState === "paused") {
        state.paused = true;
        state.advancing = false;
        emit("pause");
        return;
      }
      if (nextState === "playing") {
        state.paused = false;
        state.readyState = Math.max(state.readyState, 3);
        state.advancing = true;
        state.at = Date.now();
        emitMetadataIfReady();
        settlePlay();
        emit("playing");
      }
    }),

    bridge.on("player.buffering", (message) => {
      if (!isCurrentEvent(message)) return;
      const pct = Number(message.percent);
      if (Number.isFinite(pct) && state.duration > 0) {
        state.buffered = Math.min(state.duration, state.time + (pct / 100) * 15);
        emit("progress");
      }
    }),

    bridge.on("player.time", (message) => {
      if (!isCurrentEvent(message)) return;
      const reportedTime = Math.max(0, Number(message.time) || 0);
      const reportedDuration = Number(message.duration);
      if (
        Number.isFinite(reportedDuration) &&
        reportedDuration > 0 &&
        !Number.isFinite(state.duration)
      ) {
        state.duration = reportedDuration;
        emit("durationchange");
      }
      state.time = reportedTime;
      state.at = Date.now();
      if (seekTarget !== null) {
        if (Math.abs(reportedTime - seekTarget) <= 3 || reportedTime >= seekTarget) {
          seekTarget = null;
          emit("seeked");
        } else {
          return;
        }
      }
      emit("timeupdate");
    }),

    bridge.on("player.tracks", (message) => {
      if (!isCurrentEvent(message)) return;
      const rawAudio = Array.isArray(message.audio)
        ? message.audio.map((item) => ({ ...item }))
        : [];
      const rawSubtitles = Array.isArray(message.subtitles)
        ? message.subtitles.map((item) => ({ ...item }))
        : [];
      audioTracks = normalizeTrackList(rawAudio, (trackId) => {
        bridge.send("player.audioTrack", { trackId });
      });
      textTracks = normalizeTextTrackList(rawSubtitles, (trackId) => {
        bridge.send("player.subtitleTrack", { trackId });
      });
      audioTracks.dispatchEvent(new Event("addtrack"));
      audioTracks.dispatchEvent(new Event("change"));
      textTracks.dispatchEvent(new Event("addtrack"));
      textTracks.dispatchEvent(new Event("change"));
    }),

    bridge.on("player.ended", (message) => {
      if (!isCurrentEvent(message)) return;
      state.advancing = false;
      state.paused = true;
      if (message.reason === "error") {
        error = { code: 4, message: String(message.message || "Playback failed") };
        settlePlay(new Error(error.message));
        emit("error");
      } else {
        state.ended = true;
        emit("ended");
      }
    })
  ];

  return () => {
    close();
    unsubscribers.forEach((fn) => fn());
  };
}
