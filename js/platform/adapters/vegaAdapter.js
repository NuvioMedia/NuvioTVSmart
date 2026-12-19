import { I18n } from "../../i18n/index.js";
import { browserAdapter } from "./browserAdapter.js";

export const vegaAdapter = {
  ...browserAdapter,
  name: "vega",
  getDeviceLabel: () => "Amazon Vega OS",

  openLiveStream(params) {
    const bridge = globalThis.ReactNativeWebView;
    if (
      !bridge?.postMessage ||
      !["tv", "channel", "live", "tvchannel", "stream"].includes(params.itemType)
    )
      return false;
    if (params.season != null || params.episode != null) return false;
    const url = params.streamUrl;
    const stream = params.streamCandidates?.find((entry) => entry.id === params.preferredStreamId);
    if (!stream || stream.url !== url || !/^https:\/\//i.test(url)) return false;
    if (!/\.m3u8(?:[?#]|$)/i.test(url) && !/mpegurl/i.test(stream.mimeType || "")) return false;
    if (
      stream.clearKeys ||
      stream.drm ||
      stream.behaviorHints?.proxyHeaders ||
      stream.headers ||
      stream.requestHeaders
    )
      return false;
    bridge.postMessage(
      JSON.stringify({
        type: "live-hls",
        url,
        error: I18n.t("player_error_title"),
        back: I18n.t("player_go_back")
      })
    );
    return true;
  }
};
