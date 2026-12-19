// The embedded subtitle reader shared with the webOS companion service, bundled
// for the native shell by scripts/stage-vega.mjs.
import * as reader from "../../services/webos/src/bitmapSubtitles.js";
import {
  matroskaTracksOffset,
  parseMatroskaTracks
} from "../../js/data/repository/matroskaTrackMetadata.js";
import { setRequestHeaders } from "./http.js";

const HEADER_BYTES = 1024 * 1024;

async function readTracks({ url }) {
  const read = (start) =>
    reader.matroska
      .requestRange(url, start, start + HEADER_BYTES - 1, HEADER_BYTES)
      .then(({ buffer }) => buffer);
  const header = await read(0);
  let tracks = parseMatroskaTracks(header);
  if (!tracks.length) {
    const offset = matroskaTracksOffset(header);
    if (offset != null) tracks = parseMatroskaTracks(await read(offset));
  }
  // The player lists the audio tracks itself.
  return { tracks: tracks.filter((track) => track.type === "subtitle") };
}

const METHODS = {
  tracks: readTracks,
  embeddedSubtitleTextWindow: reader.getEmbeddedTextSubtitleWindow,
  embeddedSubtitleTimeline: reader.getEmbeddedTextSubtitleTimeline,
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
