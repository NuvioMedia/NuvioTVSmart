const MAX_EXPIRING_LINKS = 200;

/** Links with a known expiry found by the last plugin searches, by URL. */
const links = new Map();

/** `expiresAt` of a plugin result in epoch milliseconds; signed links usually carry seconds. */
export function normalizeExpiresAtMs(value) {
  const number = Math.floor(Number(value));
  if (value == null || !(number > 0)) return null;
  return number < 100000000000 ? number * 1000 : number;
}

function isSameSource(a, b) {
  return ["name", "title", "quality", "description"].every(
    (key) => (a?.[key] || null) === (b?.[key] || null)
  );
}

/** The same source in a new search: the one in its place, or the only one that looks like it. */
export function findRenewedStream(streams, original, index) {
  if (streams[index] && isSameSource(streams[index], original)) return streams[index];
  const matches = streams.filter((stream) => isSameSource(stream, original));
  return matches.length === 1 ? matches[0] : null;
}

function createLink(stream, index, search, now) {
  if (!stream?.url || !stream.expiresAtMs) return null;
  return {
    url: stream.url,
    obtainedAtMs: now(),
    expiresAtMs: stream.expiresAtMs,
    async renew() {
      const streams = (await search()) || [];
      return createLink(findRenewedStream(streams, stream, index), index, search, now);
    }
  };
}

/** Remembers which of the streams of a plugin expire; `search` runs that plugin again. */
export function registerExpiringStreams(streams, search, now = Date.now) {
  (Array.isArray(streams) ? streams : []).forEach((stream, index) => {
    const link = createLink(stream, index, search, now);
    if (!link) return;
    links.delete(link.url);
    links.set(link.url, link);
    while (links.size > MAX_EXPIRING_LINKS) links.delete(links.keys().next().value);
  });
}

export function findExpiringLink(url = "") {
  return links.get(String(url || "").trim()) || null;
}
