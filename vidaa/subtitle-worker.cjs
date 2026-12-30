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
const http = require("node:http");
const https = require("node:https");

const containers = new Map();
// Resolve a signed media link once and keep it for the current extraction,
// like the 1.8.3 extractor did: the Lumio link redirects and each range read
// would otherwise replay the redirect chain.
const LINK_TTL_MS = 10 * 60 * 1000;
const links = new Map();

function resolveLink(url, hops = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      reject(new Error("Invalid media URL"));
      return;
    }
    const client = parsed.protocol === "https:" ? https : http;
    const request = client.get(
      url,
      {
        headers: {
          Range: "bytes=0-0",
          "Accept-Encoding": "identity",
          "User-Agent": "NuvioTV/bitmap-subtitles"
        },
        timeout: 7000
      },
      (response) => {
        const location = response.headers.location;
        response.resume();
        if (response.statusCode >= 300 && response.statusCode < 400 && location) {
          if (hops >= 5) {
            reject(new Error("Too many media redirects"));
            return;
          }
          let next;
          try {
            next = new URL(location, url).href;
          } catch (_) {
            reject(new Error("Invalid media redirect"));
            return;
          }
          resolveLink(next, hops + 1).then(resolve, reject);
          return;
        }
        resolve(url);
      }
    );
    request.on("timeout", () => request.destroy(new Error("Media link timeout")));
    request.on("error", reject);
  });
}

async function directUrl(url) {
  const cached = links.get(url);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  let direct = url;
  try {
    direct = await resolveLink(url);
  } catch (_) {
    direct = url;
  }
  if (links.size >= 48) links.delete(links.keys().next().value);
  links.set(url, { url: direct, expiresAt: Date.now() + LINK_TTL_MS });
  return direct;
}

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

async function runOnce(message) {
  const parameters = message && message.parameters ? { ...message.parameters } : {};
  if (message.method === "clear") {
    reader.clearBitmapSubtitleCaches();
    containers.clear();
    links.clear();
    return { cleared: true };
  }
  const originalUrl = String(parameters.url || "");
  if (!originalUrl)
    throw Object.assign(new Error("Missing subtitle source URL"), { code: "INVALID_URL" });
  const url = await directUrl(originalUrl);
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

async function run(message) {
  const original = String(message?.parameters?.url || "");
  try {
    return await runOnce(message);
  } catch (error) {
    // A cached signed link may have expired: forget it and retry once.
    if (original && links.has(original)) {
      links.delete(original);
      return await runOnce(message);
    }
    throw error;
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
