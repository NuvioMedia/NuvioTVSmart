import { browserAdapter } from "./browserAdapter.js";

// Only selected by the VIDAA build. Hisense also ships TVs running other systems.
export const vidaaAdapter = {
  ...browserAdapter,
  name: "vidaa",
  init() {},
  getDeviceLabel() {
    return "VIDAA";
  },
  exitApp() {
    try {
      if (typeof globalThis.Hisense_Exit === "function") return globalThis.Hisense_Exit();
    } catch {
      // The TV browser may expose the method without granting access.
    }
    return browserAdapter.exitApp();
  },
  normalizeKey(event) {
    const key = browserAdapter.normalizeKey(event);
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
