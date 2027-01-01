import { hasVidaaRuntime, requestVidaaService } from "../../platform/vidaa/companion.js";
import { Platform } from "../../platform/index.js";
import { requestVegaCompanionService } from "../../platform/vega/vegaCompanionService.js";
import {
  TORRENT_CACHE_SIZES,
  TorrentSettingsStore
} from "../../data/local/torrentSettingsStore.js";
import { selectDebridFile } from "../debrid/debridFileSelection.js";
import { DEFAULT_TORRENT_TRACKERS } from "./defaultTorrentTrackers.js";

// Torrents on Vega run in Nuvio Engine, the library the mobile and desktop apps
// use, inside the native shell (vega/src/torrentEngine.ts).
// The shell gives up on a torrent without peers after 90 seconds.
const METADATA_TIMEOUT_MS = 100000;
const PROFILES = { SOFT: 0, BALANCED: 1, FAST: 2 };

function engineSettings() {
  const settings = TorrentSettingsStore.get();
  return {
    profile: PROFILES[settings.torrentProfile] ?? PROFILES.FAST,
    upload: settings.enableUpload !== false,
    cacheBytes: TORRENT_CACHE_SIZES[settings.torrentCacheSize]
  };
}

async function request(method, parameters = {}, timeoutMs = 15000) {
  const transport = hasVidaaRuntime() ? requestVidaaService : requestVegaCompanionService;
  const { payload } = await transport({ method, parameters, timeoutMs });
  return payload;
}

export function buildMagnet(infoHash, trackers = []) {
  const unique = new Set([...DEFAULT_TORRENT_TRACKERS, ...trackers]);
  const query = [...unique].map((tracker) => `&tr=${encodeURIComponent(tracker)}`).join("");
  return `magnet:?xt=urn:btih:${infoHash}${query}`;
}

// -1 leaves the choice to the engine, which takes the best matching video.
export function selectTorrentFile(files, { fileIdx, filename, season, episode }) {
  if (Number.isInteger(fileIdx) && files.some((file) => file.index === fileIdx)) return fileIdx;
  const match = selectDebridFile(files, { filename }, { season, episode });
  return match ? match.index : -1;
}

export const VegaTorrentService = {
  isAvailable() {
    return (hasVidaaRuntime() && globalThis.__NUVIO_VIDAA_ENGINE__ === true) ||
      (Platform.getName() === "vega" && Boolean(globalThis.ReactNativeWebView));
  },

  async open({ infoHash, trackers, fileIdx, filename, season, episode }) {
    const { files } = await request(
      "torrentOpen",
      { infoHash, magnet: buildMagnet(infoHash, trackers), settings: engineSettings() },
      METADATA_TIMEOUT_MS
    );
    const fileIndex = selectTorrentFile(files, { fileIdx, filename, season, episode });
    if (fileIndex < 0 && season != null && episode != null && files.length > 1) {
      throw new Error("The episode was not found in this torrent");
    }
    const stream = await request("torrentStream", { infoHash, fileIndex, filename }, 30000);
    const path = files.find((file) => file.index === stream.fileIndex)?.path || "";
    return { ...stream, filename: path.split("/").pop() };
  },

  stop(infoHash) {
    return request("torrentStop", { infoHash });
  },

  // Same fields as the EngineFS statistics of the other TVs.
  async stats() {
    const stats = await request("torrentStats");
    if (!stats.running) return null;
    return {
      downloaded: stats.verified,
      downloadSpeed: stats.downloadRate,
      uploadSpeed: stats.uploadRate,
      peers: stats.peers,
      unique: stats.knownPeers,
      seeds: stats.seeds,
      progress: stats.fileSize > 0 ? stats.verified / stats.fileSize : 0
    };
  },

  async cacheState() {
    const stats = await request("torrentStats");
    return { supported: true, available: stats.running, usedBytes: stats.cacheUsed || 0 };
  },

  async clearCache() {
    const { reclaimedBytes } = await request(
      "torrentCacheClear",
      { settings: engineSettings() },
      30000
    );
    return { cleared: true, reclaimedBytes };
  }
};
