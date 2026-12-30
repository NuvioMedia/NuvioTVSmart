import { hasVidaaRuntime } from "./vidaa/companion.js";
import { Platform } from "./index.js";

export const Environment = {
  isWebOS() {
    return Platform.isWebOS();
  },

  // These platforms read embedded subtitles from the file and draw them in HTML.
  extractsEmbeddedSubtitles() {
    return Platform.isWebOS() || Platform.getName() === "vega" || hasVidaaRuntime();
  },

  isVidaa() {
    return Platform.isVidaa();
  },

  isVega() {
    return Platform.getName() === "vega";
  },

  isXbox() {
    return Platform.isXbox();
  },

  isTizen() {
    return Platform.isTizen();
  },

  getWebOsMajorVersion() {
    return Platform.getWebOsMajorVersion();
  },

  isBrowser() {
    return Platform.isBrowser();
  },

  isTv() {
    return Platform.isTv();
  },

  isBackEvent(event) {
    return Platform.isBackEvent(event);
  },

  getDeviceLabel() {
    return Platform.getDeviceLabel();
  }
};
