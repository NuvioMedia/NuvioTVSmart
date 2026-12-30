import { browserAdapter } from "./browserAdapter.js";
import { isBackEvent, normalizeKeyEvent } from "../sharedKeys.js";
import { XboxBridge } from "../xbox/xboxBridge.js";

const XBOX_BACK_CODES = [27, 8, 461, 10009];

export const xboxAdapter = {
  ...browserAdapter,
  name: "xbox",

  init() {
    globalThis.document?.documentElement?.classList?.add("xbox-tv");
    globalThis.document?.body?.classList?.add("xbox-tv");
    if (XboxBridge.isAvailable()) {
      XboxBridge.attach();
      XboxBridge.send("app.hello");
    }
  },

  exitApp() {
    if (XboxBridge.isAvailable()) {
      XboxBridge.send("app.exit");
      return;
    }
    browserAdapter.exitApp();
  },

  isBackEvent(event) {
    return isBackEvent(event, XBOX_BACK_CODES);
  },

  normalizeKey(event) {
    return normalizeKeyEvent(event, XBOX_BACK_CODES);
  },

  getDeviceLabel() {
    return "Xbox Series X|S";
  },

  getCapabilities() {
    return {
      hlsJs: Boolean(globalThis.Hls?.isSupported?.()),
      dashJs: Boolean(globalThis.dashjs?.MediaPlayer),
      nativeVideo: true,
      webosAvplay: false,
      tizenAvplay: false
    };
  },

  prepareVideoElement() {}
};
