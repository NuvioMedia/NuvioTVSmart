import { browserAdapter } from "./browserAdapter.js";
import { installVegaVideoElement } from "../vega/vegaVideoElement.js";

// The page lives in a window above the video, which never takes remote focus.
// The native shell forwards the keys instead; Back already reaches the WebView.
const REMOTE_KEYS = {
  up: ["ArrowUp", 38],
  down: ["ArrowDown", 40],
  left: ["ArrowLeft", 37],
  right: ["ArrowRight", 39],
  select: ["Enter", 13],
  play: ["MediaPlayPause", 10252],
  playpause: ["MediaPlayPause", 10252],
  skipbackward: ["MediaRewind", 412],
  skipforward: ["MediaFastForward", 417]
};
let heldKey = "";

function dispatchRemoteKey(name, released) {
  const [key, keyCode] =
    REMOTE_KEYS[
      String(name)
        .toLowerCase()
        .replace(/[^a-z]/g, "")
    ] || [];
  if (!key) return;
  const event = new KeyboardEvent(released ? "keyup" : "keydown", {
    key,
    code: key,
    keyCode,
    which: keyCode,
    repeat: !released && heldKey === key,
    bubbles: true,
    cancelable: true
  });
  heldKey = released ? "" : key;
  (document.activeElement || document.body).dispatchEvent(event);
}

export const vegaAdapter = {
  ...browserAdapter,
  name: "vega",
  getDeviceLabel: () => "Amazon Vega OS",

  prepareVideoElement(video) {
    if (!globalThis.ReactNativeWebView) return;
    installVegaVideoElement(video);
    globalThis.__NUVIO_VEGA_KEY__ = dispatchRemoteKey;
  }
};
