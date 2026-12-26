// Test build for #2485: records why an add-on ends a source search without results.
// Lines go to Settings > Console debug through console.warn. Never log URLs: they carry add-on keys.
export function logSources(text) {
  console.warn(`[2485] ${text}`);
}

export function shortError(value) {
  return String(value || "none")
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<link>")
    .replace(/\s+/g, " ")
    .slice(0, 90);
}

export function countStates(streams = []) {
  const counts = {};
  streams.forEach((stream) => {
    const state = stream?.debridCacheStatus?.state || (stream?.infoHash ? "torrent" : "link");
    counts[state] = (counts[state] || 0) + 1;
  });
  return JSON.stringify(counts);
}
