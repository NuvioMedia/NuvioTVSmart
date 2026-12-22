import { browserAdapter } from "./browserAdapter.js";
import { installVegaFetch } from "../vega/vegaFetch.js";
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
let openedKeyboard = false;

function dispatchRemoteKey(name, released) {
  const [key, keyCode] =
    REMOTE_KEYS[
      String(name)
        .toLowerCase()
        .replace(/[^a-z]/g, "")
    ] || [];
  if (!key) return;
  // OK on a text field edits it; the page would take Enter as a submission.
  if (key === "Enter") {
    if (released ? openedKeyboard : openKeyboard()) {
      openedKeyboard = !released;
      return;
    }
    openedKeyboard = false;
  }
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

// The system keyboard only opens for the focused window, so a native field
// takes the text and mirrors it into the page's input.
let editedField = null;

function openKeyboard() {
  const field = document.activeElement;
  if (!field?.matches?.("input, textarea") || field.readOnly || field.disabled) return false;
  if (/^(?:button|checkbox|radio|range|submit)$/.test(field.type)) return false;
  editedField = field;
  globalThis.ReactNativeWebView.postMessage(
    JSON.stringify({
      type: "keyboard",
      value: field.value,
      secure: field.type === "password",
      numeric: field.type === "number" || field.inputMode === "numeric"
    })
  );
  return true;
}

function receiveText(value, submitted) {
  const field = editedField;
  if (!field?.isConnected) return;
  if (field.value !== value) {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  if (!submitted) return;
  editedField = null;
  field.dispatchEvent(new Event("change", { bubbles: true }));
  for (const type of ["keydown", "keyup"]) {
    field.dispatchEvent(
      new KeyboardEvent(type, {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true
      })
    );
  }
}

export const vegaAdapter = {
  ...browserAdapter,
  name: "vega",
  getDeviceLabel: () => "Amazon Vega OS",

  // The WebView does not close itself: only the shell can end the app.
  exitApp() {
    if (!globalThis.ReactNativeWebView) return browserAdapter.exitApp();
    globalThis.ReactNativeWebView.postMessage(JSON.stringify({ type: "exit" }));
  },

  init() {
    if (globalThis.ReactNativeWebView) installVegaFetch();
  },

  prepareVideoElement(video) {
    if (!globalThis.ReactNativeWebView) return;
    installVegaVideoElement(video);
    globalThis.__NUVIO_VEGA_KEY__ = dispatchRemoteKey;
    globalThis.__NUVIO_VEGA_TEXT__ = receiveText;
  }
};
