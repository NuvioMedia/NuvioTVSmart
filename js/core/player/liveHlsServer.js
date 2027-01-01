const segmentsOf = (text) => {
  const segments = [];
  let duration = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("#EXTINF:")) duration = parseFloat(line.slice(8));
    else if (line && !line.startsWith("#"))
      segments.push({ name: line.split("?")[0].split("/").pop(), duration });
  }
  return segments;
};

// Some servers give new numbers to segments they already sent, with the path signed
// again. hls.js takes them for new video: it seeks away from ready video, and moves the
// picture of a segment that goes back in time but not its sound (#2702). Returns how
// many old segments left the window, or -1 when the window is really new.
function renumberedShift(before, after, elapsed) {
  // A channel that loops the same files needs the time to play them.
  if (after.reduce((sum, { duration }) => sum + duration, 0) <= elapsed) return -1;
  if (new Set(after.map(({ name }) => name)).size < after.length) return -1;
  return before.findIndex((_, shift) =>
    before.slice(shift).every(({ name }, index) => after[index]?.name === name)
  );
}

// The same playlist address can be answered in turn by two servers with their own
// numbering. hls.js follows both: it replays scenes, then seeks to a position that has
// no video and stops (#2702). Stay with the first server and repeat its last playlist
// while the other one answers, as the AVPlay proxy does (#2340) and as Media3 ignores
// older playlists. Each hls.js instance starts over, so reopening the channel leaves a
// server that is gone.
export function createSingleServerPlaylists(now = () => performance.now() / 1000) {
  let entries = [];
  return (key, response) => {
    const text = response?.data;
    if (typeof text !== "string" || !/^#EXTINF:/m.test(text)) return response;
    const sequence = Number(/^#EXT-X-MEDIA-SEQUENCE:\s*(\d+)/m.exec(text)?.[1] || 0);
    const segments = segmentsOf(text);
    const next = sequence + segments.length;
    const last = entries.find((entry) => entry.key === key);
    // shortcut: a slow server can skip segments, so up to 30 missing ones still count
    // as the same server; compare content if two servers get that close.
    if (last && (sequence < last.sequence || sequence > last.next + 30)) {
      return { ...response, url: last.url, data: last.text };
    }
    let time = now();
    let offset = last?.offset || 0;
    // Without an IV the sequence number is part of the decryption.
    if (sequence === last?.next && !/^#EXT-X-KEY:METHOD=AES-128(?!.*IV=)/m.test(text)) {
      const shift = renumberedShift(last.segments, segments, time - last.time);
      if (shift >= 0) offset = last.sequence + last.offset + shift - sequence;
    }
    // The time counts from the last change of the playlist, not from its last reading.
    if (next === last?.next) time = last.time;
    const data = offset
      ? text.replace(/^(#EXT-X-MEDIA-SEQUENCE:\s*)\d+/m, `$1${sequence + offset}`)
      : text;
    entries = entries.filter((entry) => entry.key !== key).slice(-3);
    entries.push({ key, sequence, next, offset, segments, time, text: data, url: response.url });
    return offset ? { ...response, data } : response;
  };
}
