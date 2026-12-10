const LIVE_CONTENT_TYPES = new Set([
  "channel",
  "channels",
  "live",
  "tvchannel",
  "tvchannels",
  "stream"
]);

// The player never stores a live item: a live stream has no position worth
// resuming. A row can still arrive from Nuvio sync on another device or from an
// older build, so Continue Watching and Next Up filter it again here.
// `tv` is live unless the row carries an episode identity, the same rule the
// player uses for add-on live TV catalogs.
export function isLiveContinueWatchingItem(item = {}) {
  const type = String(item?.contentType || item?.type || "")
    .trim()
    .toLowerCase();
  if (LIVE_CONTENT_TYPES.has(type)) {
    return true;
  }
  if (type !== "tv") {
    return false;
  }
  const hasEpisodeIdentity =
    item?.season != null &&
    item?.episode != null &&
    Number.isFinite(Number(item.season)) &&
    Number.isFinite(Number(item.episode));
  return !hasEpisodeIdentity;
}
