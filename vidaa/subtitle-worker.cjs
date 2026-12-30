"use strict";
// Runs embedded subtitle extraction in a separate Node process. VIDAA's
// phoenix service process restarts the whole service if this parser crashes
// or runs out of memory, so the parser is isolated from the HTTP service.
const reader = require("../services/webos/src/bitmapSubtitles.js");
const mp4 = require("../services/tizen/runtime/tx3g-subtitle-parser.cjs");

async function run(message) {
  const parameters = message && message.parameters ? { ...message.parameters } : {};
  if (message.method === "clear") {
    reader.clearBitmapSubtitleCaches();
    return { cleared: true };
  }
  const url = String(parameters.url || "");
  if (!url) throw Object.assign(new Error("Missing subtitle source URL"), { code: "INVALID_URL" });
  parameters.url = url;
  switch (message.method) {
    case "embeddedSubtitleTimeline":
      return message.isMp4
        ? mp4.extractTx3gTimeline(parameters)
        : reader.getEmbeddedTextSubtitleTimeline(parameters);
    case "embeddedSubtitleTextWindow":
      return message.isMp4
        ? mp4.extractTx3gWindow(parameters)
        : reader.getEmbeddedTextSubtitleWindow(parameters);
    case "bitmapSubtitlePrepare":
      return reader.prepareBitmapSubtitleSource(parameters);
    case "bitmapSubtitleWindow":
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
