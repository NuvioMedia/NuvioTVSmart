import { createSingleServerPlaylists } from "./liveHlsServer.js";

// hls.js measures the live start from a clock that keeps running while a slow
// server answers, so it starts closer to the edge, in the middle of a segment and
// with little video ready. Android decides it from the playlist alone: the segment
// at three target durations from the end (Media3 HlsMediaSource, #2702).
export function withAndroidLiveStart(playlist) {
  const target = Number(/^#EXT-X-TARGETDURATION:\s*([\d.]+)/m.exec(playlist)?.[1]);
  if (!target || /^#EXT-X-(?:ENDLIST|START:)/m.test(playlist)) return playlist;
  const holdBack =
    Number(/^#EXT-X-SERVER-CONTROL:(?:.*,)?\s*HOLD-BACK=([\d.]+)/m.exec(playlist)?.[1]) ||
    3 * target;
  const durations = (playlist.match(/^#EXTINF:\s*[\d.]+/gm) || []).map((line) =>
    Number(line.slice(8))
  );
  let fromEnd = 0;
  while (durations.length && fromEnd < holdBack) fromEnd += durations.pop();
  // Counted from the start: hls.js adds the window shift twice to a negative offset.
  const start = durations.reduce((sum, duration) => sum + duration, 0);
  return playlist.replace(
    /^#EXTM3U.*$/m,
    (line) => `${line}\n#EXT-X-START:TIME-OFFSET=${start.toFixed(3)}`
  );
}

export function createLiveStartPlaylistLoader(BaseLoader) {
  const keepOneServer = createSingleServerPlaylists();
  return class LiveStartPlaylistLoader extends BaseLoader {
    load(context, config, callbacks) {
      super.load(context, config, {
        ...callbacks,
        onSuccess: (answer, stats, loaderContext, details) => {
          // A channel without a master playlist is reloaded from its final address.
          const key = context?.type === "manifest" ? answer?.url || context.url : context?.url;
          const response = keepOneServer(key, answer);
          if (typeof response?.data === "string")
            response.data = withAndroidLiveStart(response.data);
          callbacks.onSuccess(response, stats, loaderContext, details);
        }
      });
    }
  };
}
