// The embedded subtitle readers and phone pages shared with the webOS and Tizen
// services, bundled for the native shell by scripts/stage-vega.mjs.
import * as reader from "../../services/webos/src/bitmapSubtitles.js";
import * as mp4 from "../../services/tizen/runtime/tx3g-subtitle-parser.cjs";
import {
  matroskaTracksOffset,
  parseMatroskaTracks
} from "../../js/data/repository/matroskaTrackMetadata.js";
export { resolveAspectScale } from "../../js/core/player/playerAspect.js";
import { setRequestHeaders } from "./http.js";
import { native } from "./native.js";
import { handlePhoneService } from "../../services/phone-services.js";
export { setNativeBridge } from "./native.js";

// Track numbers only make sense to the reader of the same container.
const mp4Urls = new Set();
const HEADER_BYTES = 1024 * 1024;

async function readTracks({ url }) {
  const read = (start) =>
    reader.matroska
      .requestRange(url, start, start + HEADER_BYTES - 1, HEADER_BYTES)
      .then(({ buffer }) => buffer);
  const header = await read(0);
  if (header.toString("latin1", 4, 8) === "ftyp") {
    mp4Urls.add(url);
    return { tracks: await mp4.listTx3gTracks({ url }) };
  }
  let tracks = parseMatroskaTracks(header);
  if (!tracks.length) {
    const offset = matroskaTracksOffset(header);
    if (offset != null) tracks = parseMatroskaTracks(await read(offset));
  }
  // The player lists the audio tracks itself.
  return { tracks: tracks.filter((track) => track.type === "subtitle") };
}

// Usenet runs in Nuvio Usenet Engine, behind the routes of the other TVs' media
// service. Starting it again returns the running one.
const startMediaService = ({ memoryMiB }) =>
  native("usenet", {
    caBundle: "/pkg/assets/trackers-ca.pem",
    cacheDir: "/cache/nuvio-usenet",
    memoryMiB
  });

const METHODS = {
  mediaService: startMediaService,
  phoneService: handlePhoneService,
  tracks: readTracks,
  embeddedSubtitleTextWindow: (request) =>
    mp4Urls.has(request.url)
      ? mp4.extractTx3gWindow(request)
      : reader.getEmbeddedTextSubtitleWindow(request),
  embeddedSubtitleTimeline: (request) =>
    mp4Urls.has(request.url)
      ? mp4.extractTx3gTimeline(request)
      : reader.getEmbeddedTextSubtitleTimeline(request),
  bitmapSubtitlePrepare: reader.prepareBitmapSubtitleSource,
  bitmapSubtitleWindow: reader.getBitmapSubtitleWindow
};

export async function handleCompanionRequest(method, parameters, headers) {
  try {
    if (!Object.hasOwn(METHODS, method)) throw new Error(`Unsupported method: ${method}`);
    setRequestHeaders(headers);
    return { ...(await METHODS[method](parameters)), returnValue: true };
  } catch (error) {
    return {
      returnValue: false,
      errorCode: String(error?.code || "COMPANION_FAILED"),
      errorText: String(error?.message || error),
      errorDetails: error?.details || null
    };
  }
}
