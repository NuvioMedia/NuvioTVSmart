import { Platform } from "../../platform/index.js";
import { loadStreamingLibs } from "../../runtime/loadStreamingLibs.js";
import { dashJsEngine } from "../player/engines/dashJsEngine.js";
import { hlsJsEngine } from "../player/engines/hlsJsEngine.js";

// Android's ExoPlayer detects HLS/DASH from the resolved trailer URL itself.
// Chromium on Tizen/webOS can only play progressive files from a bare <video>,
// so manifest URLs get the same MSE pipelines the player already uses.
const attachedEngines = new WeakMap();

export function resolveTrailerManifestKind(url = "") {
  const raw = String(url || "").trim();
  if (!raw) {
    return "";
  }
  let path = raw.split(/[?#]/)[0].toLowerCase();
  try {
    path = new URL(raw).pathname.toLowerCase();
  } catch (_) {}
  if (path.endsWith(".m3u8")) {
    return "hls";
  }
  if (path.endsWith(".mpd")) {
    return "dash";
  }
  return "";
}

function playQuietly(video) {
  try {
    const attempt = video?.play?.();
    attempt?.catch?.(() => {});
  } catch (_) {}
}

function applyNativeSource(video, source, startTime = 0) {
  video.setAttribute("src", source);
  if (startTime > 0) {
    const applySeek = () => {
      try {
        video.currentTime = startTime;
      } catch (_) {}
    };
    if (video.readyState >= 1) {
      applySeek();
    } else {
      video.addEventListener?.("loadedmetadata", applySeek, { once: true });
    }
  }
  try {
    video.load?.();
  } catch (_) {}
}

export function detachTrailerVideoSource(video) {
  const state = video ? attachedEngines.get(video) : null;
  if (!state) {
    return;
  }
  attachedEngines.delete(video);
  state.destroy();
}

export function attachTrailerVideoSource(video, url = "", { startTime = 0 } = {}) {
  const source = String(url || "").trim();
  const normalizedStartTime =
    Number.isFinite(Number(startTime)) && Number(startTime) > 0 ? Number(startTime) : 0;
  if (!video || !source) {
    return;
  }
  detachTrailerVideoSource(video);
  const kind = resolveTrailerManifestKind(source);
  if (!kind) {
    applyNativeSource(video, source, normalizedStartTime);
    return;
  }
  let instance = null;
  let destroyed = false;
  const destroy = () => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    try {
      instance?.destroy?.();
    } catch (_) {}
    instance = null;
  };
  // hls.js gives up without an error on the video, unlike a file the video cannot play.
  const fail = () => {
    if (destroyed) {
      return;
    }
    destroy();
    video.dispatchEvent(new Event("error"));
  };
  attachedEngines.set(video, { destroy });
  void loadStreamingLibs({ hls: kind === "hls", dash: kind === "dash" }).then(() => {
    if (destroyed || video.isConnected === false) {
      destroy();
      return;
    }
    if (kind === "hls" && hlsJsEngine.isSupported()) {
      const Hls = hlsJsEngine.getConstructor();
      const hls = hlsJsEngine.create({
        enableWorker: !Platform.isWebOS(),
        lowLatencyMode: false,
        ...(normalizedStartTime > 0 ? { startPosition: normalizedStartTime } : {})
      });
      if (!hls) {
        applyNativeSource(video, source, normalizedStartTime);
        playQuietly(video);
        return;
      }
      instance = hls;
      hls.on(Hls.Events.ERROR, (_event, data = {}) => {
        if (data?.fatal) {
          fail();
        }
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!destroyed) {
          playQuietly(video);
        }
      });
      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        if (destroyed) {
          return;
        }
        try {
          hls.loadSource(source);
        } catch (_) {
          fail();
        }
      });
      hls.attachMedia(video);
      return;
    }
    if (kind === "dash" && dashJsEngine.isSupported()) {
      const player = dashJsEngine.createPlayer();
      if (!player) {
        applyNativeSource(video, source, normalizedStartTime);
        playQuietly(video);
        return;
      }
      instance = player;
      if (normalizedStartTime > 0) {
        player.initialize(video, source, true, normalizedStartTime);
      } else {
        player.initialize(video, source, true);
      }
      return;
    }
    // No MSE pipeline available: keep the previous native element behavior.
    applyNativeSource(video, source, normalizedStartTime);
    playQuietly(video);
  });
}
