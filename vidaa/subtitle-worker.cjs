"use strict";
// Runs all embedded subtitle reading and extraction in a separate Node
// process: VIDAA's phoenix service restarts the whole service if the Matroska
// parser crashes or exhausts memory in the main service process.
const reader = require("../services/webos/src/bitmapSubtitles.js");
const mp4 = require("../services/tizen/runtime/tx3g-subtitle-parser.cjs");
const {
  parseMatroskaTracks,
  matroskaTracksOffset
} = require("../js/data/repository/matroskaTrackMetadata.js");

const containers = new Map();

async function readTracks(url) {
  const size = 1024 * 1024;
  const read = async (offset) =>
    (await reader.matroska.requestRange(url, offset, offset + size - 1, size)).buffer;
  const head = await read(0);
  const isMp4 = head.toString("latin1", 4, 8) === "ftyp";
  if (containers.size >= 48) containers.delete(containers.keys().next().value);
  containers.set(url, isMp4);
  if (isMp4) return { tracks: await mp4.listTx3gTracks({ url }) };
  let tracks = parseMatroskaTracks(head);
  if (!tracks.length) {
    const offset = matroskaTracksOffset(head);
    if (Number.isSafeInteger(offset) && offset > 0)
      tracks = parseMatroskaTracks(await read(offset));
  }
  return { tracks };
}

async function containerIsMp4(url) {
  if (!containers.has(url)) await readTracks(url);
  return Boolean(containers.get(url));
}

async function run(message) {
  const parameters = message && message.parameters ? { ...message.parameters } : {};
  if (message.method === "clear") {
    reader.clearBitmapSubtitleCaches();
    containers.clear();
    return { cleared: true };
  }
  const url = String(parameters.url || "");
  if (!url) throw Object.assign(new Error("Missing subtitle source URL"), { code: "INVALID_URL" });
  parameters.url = url;
  switch (message.method) {
    case "tracks":
      return readTracks(url);
    case "embeddedSubtitleTimeline": {
      const isMp4 = await containerIsMp4(url);
      return isMp4
        ? mp4.extractTx3gTimeline(parameters)
        : reader.getEmbeddedTextSubtitleTimeline(parameters);
    }
    case "embeddedSubtitleTextWindow": {
      const isMp4 = await containerIsMp4(url);
      return isMp4
        ? mp4.extractTx3gWindow(parameters)
        : reader.getEmbeddedTextSubtitleWindow(parameters);
    }
    case "bitmapSubtitlePrepare":
      await containerIsMp4(url);
      return reader.prepareBitmapSubtitleSource(parameters);
    case "bitmapSubtitleWindow":
      await containerIsMp4(url);
      return reader.getBitmapSubtitleWindow(parameters);
    default:
      throw Object.assign(new Error("Unknown subtitle method"), { code: "INVALID_REQUEST" });
  }
}

if (typeof process.send === "function") {
  process.on("disconnect", () => process.exit(0));
  process.on("message", (message) => {
    const id = message && message.id;
    Promise.resolve()
      .then(() => run(message))
      .then(
        (result) => {
          if (process.connected) process.send({ id, ok: true, result });
        },
        (error) => {
          if (process.connected) {
            process.send({
              id,
              ok: false,
              error: {
                code: String((error && error.code) || "SUBTITLE_EXTRACTION_FAILED"),
                message: String((error && error.message) || error).slice(0, 500),
                details: error && error.details != null ? error.details : null
              }
            });
          }
        }
      );
  });
}

module.exports = { run };
