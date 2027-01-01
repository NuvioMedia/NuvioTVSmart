import { normalizeKeyEvent, isBackEvent } from "../sharedKeys.js";
import {
  TIZEN_STANDARD_VIEWPORT,
  TIZEN_ULTRAWIDE_VIEWPORT,
  isTizenUltrawideViewport
} from "../tizen/tizenViewport.js";

function getAvplayApi() {
  const webapis = globalThis.webapis;
  const avplay =
    webapis?.avplay ||
    webapis?.avPlay ||
    globalThis.avplay ||
    globalThis.document?.getElementById?.("avPlayerObject") ||
    null;
  if (!avplay || typeof avplay.open !== "function") {
    return null;
  }
  return avplay;
}

function applyTizenViewport() {
  const documentRef = globalThis.document;
  if (!documentRef?.head) {
    return;
  }

  let viewport = documentRef.querySelector("meta[name='viewport']");
  if (!viewport) {
    viewport = documentRef.createElement("meta");
    viewport.name = "viewport";
    documentRef.head.appendChild(viewport);
  }

  const width = Number(
    globalThis.innerWidth ||
      documentRef.documentElement?.clientWidth ||
      globalThis.screen?.width ||
      0
  );
  const height = Number(
    globalThis.innerHeight ||
      documentRef.documentElement?.clientHeight ||
      globalThis.screen?.height ||
      0
  );
  const ultrawide = isTizenUltrawideViewport(width, height);
  viewport.setAttribute("content", ultrawide ? TIZEN_ULTRAWIDE_VIEWPORT : TIZEN_STANDARD_VIEWPORT);
  const rootClassList = documentRef.documentElement?.classList;
  rootClassList?.add("tizen-tv");
  if (rootClassList) {
    if (ultrawide) {
      rootClassList.add("tizen-ultrawide");
    } else {
      rootClassList.remove("tizen-ultrawide");
    }
  }
  const bodyClassList = documentRef.body?.classList;
  bodyClassList?.add("tizen-tv");
  if (bodyClassList) {
    if (ultrawide) {
      bodyClassList.add("tizen-ultrawide");
    } else {
      bodyClassList.remove("tizen-ultrawide");
    }
  }

  try {
    globalThis.dispatchEvent?.(new Event("resize"));
  } catch (_) {
    // Ignore resize dispatch failures on older Tizen engines.
  }
}

export const tizenAdapter = {
  name: "tizen",

  init() {
    applyTizenViewport();

    const tvInputDevice = globalThis.tizen?.tvinputdevice || null;
    if (!tvInputDevice) {
      return;
    }
    // The packaged main.js already registered these (plus Back/Return) before
    // the bundle loaded; each registerKey is a synchronous WRT bridge call.
    if (globalThis.__NUVIO_TIZEN_MEDIA_KEYS_REGISTERED__ === true) {
      return;
    }

    const mediaKeys = [
      "Info",
      "MediaPlayPause",
      "MediaPlay",
      "MediaPause",
      "MediaStop",
      "MediaFastForward",
      "MediaRewind",
      "MediaTrackPrevious",
      "MediaTrackNext"
    ];

    if (typeof tvInputDevice.registerKeyBatch === "function") {
      try {
        tvInputDevice.registerKeyBatch(mediaKeys);
        return;
      } catch (_) {
        // Fall through to per-key registration.
      }
    }

    mediaKeys.forEach((keyName) => {
      try {
        tvInputDevice.registerKey?.(keyName);
      } catch (_) {
        // Ignore missing media-key support on older firmware.
      }
    });
  },

  exitApp() {
    try {
      globalThis.tizen?.application?.getCurrentApplication?.().exit?.();
    } catch (_) {
      try {
        globalThis.close?.();
      } catch (_) {
        // Ignore unsupported app-exit APIs in non-TV browsers.
      }
    }
  },

  isBackEvent(event) {
    return isBackEvent(event, [461, 10009, 27, 8]);
  },

  normalizeKey(event) {
    return normalizeKeyEvent(event, [461, 10009, 27, 8]);
  },

  getDeviceLabel() {
    return "Tizen TV";
  },

  getCapabilities() {
    return {
      hlsJs: Boolean(globalThis.Hls?.isSupported?.()),
      dashJs: Boolean(globalThis.dashjs?.MediaPlayer),
      nativeVideo: true,
      webosAvplay: false,
      tizenAvplay: Boolean(getAvplayApi())
    };
  },

  prepareVideoElement() {}
};
