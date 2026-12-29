import { browserAdapter } from "./browserAdapter.js";
import {
  handleVidaaTextInputKey,
  installVidaaKeyboardFix,
  isVidaaTextInputEditingActive
} from "../vidaa/vidaaKeyboard.js";

// Only selected by the VIDAA build. Hisense also ships TVs running other systems.
export const vidaaAdapter = {
  ...browserAdapter,
  name: "vidaa",
  handleTextInputKey: handleVidaaTextInputKey,
  init() {
    globalThis.document?.documentElement?.classList?.add("vidaa-tv");
    installVidaaKeyboardFix();
  },
  getDeviceLabel() {
    try {
      const model = globalThis.Hisense_GetModelName?.();
      if (model) return `VIDAA (${model})`;
    } catch {
      // The model is optional.
    }
    return "VIDAA";
  },
  isBackEvent(event) {
    if (event?.keyCode === 8 || event?.key === "Backspace") {
      if (isVidaaTextInputEditingActive(event)) return false;
      // A dismissed keyboard can leave the text field as the event target.
      return browserAdapter.isBackEvent({ key: event.key, keyCode: event.keyCode, target: null });
    }
    return browserAdapter.isBackEvent(event);
  },
  exitApp() {
    if (
      globalThis.location?.pathname === "/smart/index.html" &&
      globalThis.__NUVIO_VIDAA_PREVIEW__
    ) {
      globalThis.location.replace("/");
      return;
    }
    try {
      if (typeof globalThis.Hisense_Exit === "function") return globalThis.Hisense_Exit();
      if (typeof globalThis.Hisense_CloseApp === "function") return globalThis.Hisense_CloseApp();
    } catch {
      // The TV browser may expose the method without granting access.
    }
    return browserAdapter.exitApp();
  },
  normalizeKey(event) {
    const key = browserAdapter.normalizeKey(event);
    key.isBack = this.isBackEvent(event);
    if (key.keyCode === 463) {
      key.keyName = "MediaPlayPause";
      key.keyCode = 10252;
    }
    if (key.keyCode === 427 || key.keyCode === 428) {
      key.keyName = key.keyCode === 427 ? "MediaFastForward" : "MediaRewind";
      key.keyCode = key.keyCode === 427 ? 417 : 412;
    }
    return key;
  },
  prepareVideoElement(video) {
    video.setAttribute("playsinline", "");
  }
};
