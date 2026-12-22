import { routeAdaptiveProxyRequest } from "./adaptiveRequestHeaders.js";

export const INLINE_HLS_MIME_TYPE = "application/vnd.apple.mpegurl";

// Addons can embed a whole HLS playlist in the stream URL. As on Android TV the
// part before the comma identifies it, including the hierarchical form
// data://application/m3u8/;base64, that some plugins use for mpv.
export function isInlineHlsUrl(url = "") {
  const match = /^\s*data:([^,]*),/i.exec(String(url || ""));
  return Boolean(match) && /mpegurl|m3u8/i.test(match[1]);
}

export function decodeInlineHlsPlaylist(url = "") {
  if (!isInlineHlsUrl(url)) return null;
  const value = String(url).trim();
  const comma = value.indexOf(",");
  try {
    let text = decodeURIComponent(value.slice(comma + 1));
    if (/;\s*base64\s*(;|$)/i.test(value.slice(0, comma))) {
      const binary = atob(
        text
          .split("#", 1)[0]
          .replace(/=+\s*$/, "")
          .replace(/-/g, "+")
          .replace(/_/g, "/")
      );
      text = new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
    }
    text = text.replace(/^[\s\uFEFF]+/, "");
    return text.startsWith("#EXTM3U") ? text : null;
  } catch (_) {
    return null;
  }
}

function mapRemoteUrls(playlist, mapUrl) {
  const map = (value) => (/^https?:\/\//i.test(value) ? mapUrl(value) : value);
  return playlist
    .split(/\r\n|\r|\n/)
    .map((line) =>
      line.startsWith("#")
        ? line.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${map(uri)}"`)
        : map(line.trim())
    )
    .join("\n");
}

function toInlineHlsUrl(playlist) {
  return `data:${INLINE_HLS_MIME_TYPE},${encodeURIComponent(playlist)}`;
}

// Engines disagree on hierarchical data URLs, "#" hints and bare CR line breaks.
export function normalizeInlineHlsUrl(url) {
  const playlist = decodeInlineHlsPlaylist(url);
  return playlist ? toInlineHlsUrl(mapRemoteUrls(playlist, (value) => value)) : url;
}

// The local proxy only fetches http(s) sources, so it can never forward headers
// for the data: URL itself. Point the playlist entries at the proxy instead; it
// already rewrites everything below them. Returns the proxy's result shape.
export async function resolveInlineHlsSource(playbackProxy, url, headers = {}, options = {}) {
  const playlist = decodeInlineHlsPlaylist(url);
  let firstRemoteUrl = "";
  if (playlist) {
    mapRemoteUrls(playlist, (value) => {
      firstRemoteUrl = firstRemoteUrl || value;
      return value;
    });
  }
  if (!firstRemoteUrl) return { status: "not-required", url, proxied: false };
  const result = await playbackProxy.resolve(firstRemoteUrl, headers, options);
  if (!result?.proxied) return { ...result, url };
  const routed = mapRemoteUrls(playlist, (value) => routeAdaptiveProxyRequest(value, result.url));
  return {
    ...result,
    url: toInlineHlsUrl(routed),
    redirectReportUrl: null
  };
}
