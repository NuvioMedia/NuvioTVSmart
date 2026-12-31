// The same playlist address can be answered in turn by two servers with their own
// numbering. hls.js follows both: it replays scenes, then seeks to a position that has
// no video and stops (#2702). Stay with the first server and repeat its last playlist
// while the other one answers, as the AVPlay proxy does (#2340) and as Media3 ignores
// older playlists. Each hls.js instance starts over, so reopening the channel leaves a
// server that is gone.
export function createSingleServerPlaylists() {
  let entries = [];
  return (key, response) => {
    const text = response?.data;
    if (typeof text !== "string" || !/^#EXTINF:/m.test(text)) return response;
    const sequence = Number(/^#EXT-X-MEDIA-SEQUENCE:\s*(\d+)/m.exec(text)?.[1] || 0);
    const next = sequence + text.match(/^#EXTINF:/gm).length;
    const last = entries.find((entry) => entry.key === key);
    // shortcut: a slow server can skip segments, so up to 30 missing ones still count
    // as the same server; compare content if two servers get that close.
    if (last && (sequence < last.sequence || sequence > last.next + 30)) {
      return { ...response, url: last.url, data: last.text };
    }
    entries = entries.filter((entry) => entry.key !== key).slice(-3);
    entries.push({ key, sequence, next, text, url: response.url });
    return response;
  };
}
