/* global Buffer, module, require */
"use strict";

var http = require("http");
var urlModule = require("url");
var parser = require("./tx3g-subtitle-parser.cjs");
var embeddedTextParser = null;

// Keep this outside the media runtime's 2710-2714 candidate range so a media
// server recovery cannot collide with the subtitle extractor.
var DEFAULT_PORT = 2715;
var service = null;
var audioTranscode = null;
var mkv = null;

function getAudioTranscode() {
  if (!audioTranscode) {
    // Packaged from services/webos/src/audioTranscode.js; loaded only when a
    // DTS or TrueHD track is converted, never on the EngineFS startup path.
    audioTranscode = require("./audio-transcode.cjs");
  }
  return audioTranscode;
}

function handleAudioTranscodeRequest(request, response, parsed) {
  if (parsed.pathname === "/audio-transcode-create") {
    var sourceUrl = String(parsed.query.url || "").trim();
    if (!/^https?:\/\//i.test(sourceUrl)) {
      sendJson(response, 400, { returnValue: false, errorCode: "INVALID_REQUEST" });
      return true;
    }
    getAudioTranscode()
      .createSession({
        url: sourceUrl,
        trackNumber: parseNumber(parsed.query.trackNumber, 0),
        trackIndex: parseNumber(parsed.query.trackIndex, -1),
        ahead: parseNumber(parsed.query.ahead, 8)
      })
      .then(
        function (result) {
          result.returnValue = true;
          sendJson(response, 200, result);
        },
        function (error) {
          sendJson(response, 422, {
            returnValue: false,
            errorCode: "AUDIO_TRANSCODE_FAILED",
            errorText: String((error && error.message) || error || "Audio conversion unavailable")
          });
        }
      );
    return true;
  }
  if (parsed.pathname === "/audio-transcode-stop") {
    if (audioTranscode) audioTranscode.stop(String(parsed.query.id || ""));
    sendJson(response, 200, { returnValue: true });
    return true;
  }
  if (String(parsed.pathname || "").indexOf("/audio-transcode/") === 0) {
    return getAudioTranscode().handle(request, response);
  }
  return false;
}

function getEmbeddedTextParser() {
  if (!embeddedTextParser) {
    // Keep zlib and the Matroska parser out of the EngineFS startup path. The
    // parser is loaded only after a Tizen embedded text fallback is selected.
    embeddedTextParser = require("./embedded-text-subtitle-parser.cjs");
  }
  return embeddedTextParser;
}

function sendJson(response, statusCode, payload) {
  var body = JSON.stringify(payload || {});
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store"
  });
  response.end(body);
}

function parseNumber(value, fallback) {
  var number = Number(value);
  return isFinite(number) ? number : fallback;
}

function isLoopbackAddress(value) {
  var address = String(value || "").trim().toLowerCase();
  if (!address) return false;
  address = address.split("%", 1)[0];
  if (address === "::1" || address === "0:0:0:0:0:0:0:1") return true;
  address = address.replace(/^::ffff:/, "");
  return /^127(?:\.\d{1,3}){3}$/.test(address);
}

function isLoopbackRequest(request) {
  var socket = request && (request.socket || request.connection);
  return isLoopbackAddress(socket && socket.remoteAddress);
}

function handleRequest(request, response) {
  if (!isLoopbackRequest(request)) {
    sendJson(response, 403, {
      returnValue: false,
      errorCode: "FORBIDDEN",
      errorText: "Subtitle service accepts loopback clients only"
    });
    return;
  }
  var parsed = urlModule.parse(request.url || "/", true);
  if (String(parsed.pathname || "").indexOf("/mkv/") === 0) {
    if (!mkv) mkv = require("./mkv-stream.cjs").handler(getEmbeddedTextParser().matroska);
    mkv.handle(request, response, parsed);
    return;
  }
  if (handleAudioTranscodeRequest(request, response, parsed)) {
    return;
  }
  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    response.end();
    return;
  }

  if (parsed.pathname === "/settings") {
    sendJson(response, 200, { tx3g: true, embeddedText: true, bitmapSubtitle: true, audioTranscode: true, service: "nuvio-tx3g" });
    return;
  }

  var isEmbeddedTextRequest = parsed.pathname === "/embedded-text";
  var isTx3gRequest = parsed.pathname === "/tx3g";
  var isEmbeddedTextTimelineRequest = parsed.pathname === "/embedded-text-timeline";
  var isTx3gTimelineRequest = parsed.pathname === "/tx3g-timeline";
  var isBitmapSubtitleRequest = parsed.pathname === "/bitmap-subtitle";
  if (
    (!isEmbeddedTextRequest &&
      !isTx3gRequest &&
      !isEmbeddedTextTimelineRequest &&
      !isTx3gTimelineRequest &&
      !isBitmapSubtitleRequest) ||
    request.method !== "GET"
  ) {
    sendJson(response, 404, { returnValue: false, errorCode: "NOT_FOUND" });
    return;
  }

  var sourceUrl = String(parsed.query.url || "").trim();
  var trackNumber = parseNumber(parsed.query.trackNumber, 0);
  var trackOrdinal = parseNumber(parsed.query.trackOrdinal, -1);
  var startSeconds = Math.max(0, parseNumber(parsed.query.startSeconds, 0));
  var endSeconds = parseNumber(parsed.query.endSeconds, startSeconds + 120);
  var isTimelineRequest = isEmbeddedTextTimelineRequest || isTx3gTimelineRequest;
  if (
    !/^https?:\/\//i.test(sourceUrl) ||
    (!isTimelineRequest &&
      (isEmbeddedTextRequest
        ? !isFinite(trackOrdinal) || trackOrdinal < 0
        : !isFinite(trackNumber) || trackNumber <= 0))
  ) {
    sendJson(response, 400, {
      returnValue: false,
      errorCode: "INVALID_REQUEST",
      errorText: isTimelineRequest
        ? "Subtitle source URL is required"
        : isEmbeddedTextRequest
          ? "Embedded text source URL and trackOrdinal are required"
          : isBitmapSubtitleRequest
            ? "Bitmap subtitle source URL and trackNumber are required"
            : "TX3G source URL and trackNumber are required"
    });
    return;
  }

  var extraction = Promise.resolve().then(function () {
    if (isEmbeddedTextTimelineRequest) {
      return getEmbeddedTextParser().getEmbeddedTextSubtitleTimeline({
        url: sourceUrl,
        trackNumber: isFinite(trackNumber) && trackNumber > 0 ? trackNumber : undefined,
        trackOrdinal: isFinite(trackOrdinal) && trackOrdinal >= 0 ? trackOrdinal : undefined
      });
    }
    if (isTx3gTimelineRequest) {
      return parser.extractTx3gTimeline({
        url: sourceUrl,
        trackNumber: isFinite(trackNumber) && trackNumber > 0 ? trackNumber : undefined
      });
    }
    if (isBitmapSubtitleRequest) {
      return getEmbeddedTextParser().getBitmapSubtitleWindow({
        url: sourceUrl,
        trackNumber: trackNumber,
        startSeconds: startSeconds,
        endSeconds: endSeconds
      });
    }
    return isEmbeddedTextRequest
      ? getEmbeddedTextParser().getEmbeddedTextSubtitleWindow({
          url: sourceUrl,
          trackOrdinal: trackOrdinal,
          startSeconds: startSeconds,
          endSeconds: endSeconds
        })
      : parser.extractTx3gWindow({
          url: sourceUrl,
          trackNumber: trackNumber,
          startSeconds: startSeconds,
          endSeconds: endSeconds
        });
  });

  extraction
    .then(function (payload) {
      sendJson(response, 200, payload);
    })
    .catch(function (error) {
      var errorCode = String(
        (error && error.code) ||
          (isBitmapSubtitleRequest
            ? "BITMAP_SUBTITLE_FAILED"
            : isEmbeddedTextRequest
              ? "EMBEDDED_TEXT_PARSE_FAILED"
              : "TX3G_PARSE_FAILED")
      );
      console.warn(
        isBitmapSubtitleRequest
          ? "[Nuvio bitmap subtitle] extraction failed"
          : isEmbeddedTextRequest || isEmbeddedTextTimelineRequest
            ? "[Nuvio embedded text] extraction failed"
            : "[Nuvio TX3G] extraction failed",
        errorCode,
        error && error.message ? error.message : error
      );
      sendJson(response, 422, {
        returnValue: false,
        errorCode: errorCode,
        errorText: String(
          error && error.message
            ? error.message
            : error || (isBitmapSubtitleRequest
                ? "Bitmap subtitle extraction failed"
                : isEmbeddedTextRequest || isEmbeddedTextTimelineRequest
                  ? "Embedded text extraction failed"
                  : "TX3G extraction failed")
        )
      });
    });
}

function start(port) {
  if (service) {
    return service;
  }
  service = http.createServer(handleRequest);
  service.on("error", function (error) {
    console.warn("[Nuvio TX3G] local subtitle server unavailable", error && error.message ? error.message : error);
  });
  service.listen(Number(port || process.env.TX3G_PORT || DEFAULT_PORT), "127.0.0.1");
  return service;
}

function stop() {
  if (mkv) mkv.close();
  mkv = null;
  if (!service) {
    return;
  }
  try {
    service.close();
  } catch (_) {}
  service = null;
}

module.exports = {
  start: start,
  stop: stop,
  handleRequest: handleRequest
};
