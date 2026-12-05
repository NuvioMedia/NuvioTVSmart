// Remove audio AdaptationSets from a DASH manifest so dash.js opens only the
// video track. Used when the ClearKey audio key is missing and the user
// explicitly chooses video-only playback.
export function stripAudioAdaptationSets(mpd) {
  return String(mpd || "").replace(
    /<AdaptationSet\b[^>]*(?:contentType\s*=\s*["']audio["']|mimeType\s*=\s*["']audio\/[^"']*["'])[^>]*>[\s\S]*?<\/AdaptationSet>/gi,
    ""
  );
}
