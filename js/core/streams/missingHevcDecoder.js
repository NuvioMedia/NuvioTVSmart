import { canResolveMediaServerStream } from "../../data/mediaserver/mediaServerRepository.js";
import { parseStreamRankingFacts } from "./streamRanking.js";

// The Fire TV Stick HD (2026) has no HEVC decoder and the Vega shell reports it
// (vega/src/App.tsx). HDR releases that name no codec are HEVC in practice.
// Media servers convert the video instead.
export function needsMissingHevcDecoder(stream) {
  if (globalThis.__NUVIO_VEGA_HEVC__ !== false || !stream || canResolveMediaServerStream(stream)) {
    return false;
  }
  const { codec, visual } = parseStreamRankingFacts(
    [
      stream.behaviorHints?.filename || stream.raw?.behaviorHints?.filename,
      stream.name,
      stream.title,
      stream.description
    ]
      .filter(Boolean)
      .join(" ")
  );
  return codec === "HEVC" || (codec === "UNKNOWN" && (visual.has("HDR") || visual.has("DV")));
}
