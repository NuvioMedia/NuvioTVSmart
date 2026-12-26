// The index of a film lists every subtitle line of every track. Mediabunny turns
// each entry into objects in one go, which on a Fire TV Stick holds the interface
// long enough for the system to close the app. Only the video entries are used.
type CuePoint = { time: number; trackId: number; clusterPosition: number };

const CRC32 = 0xbf;
const VOID = 0xec;
const CUE_POINT = 0xbb;
const CUE_TIME = 0xb3;
const CUE_TRACK_POSITIONS = 0xb7;
const CUE_TRACK = 0xf7;
const CUE_CLUSTER_POSITION = 0xf1;

// Null when the bytes are not a plain index.
export function readVideoCues(
  bytes: Uint8Array,
  start: number,
  end: number,
  video: Set<number>,
  segmentStart: number
): CuePoint[] | null {
  const found: CuePoint[] = [];
  let at = start;
  // Reads the element header at the cursor: its id, and its size in `size`.
  let size = 0;
  const header = () => {
    let first = bytes[at];
    let id = first;
    for (let bit = 0x80, next = at + 1; bit && !(first & bit); bit >>= 1)
      id = id * 256 + bytes[next++];
    at += Math.max(1, Math.clz32(first) - 23);
    first = bytes[at];
    const width = Math.clz32(first) - 23;
    size = first & (0xff >> width);
    for (let i = 1; i < width; i++) size = size * 256 + bytes[at + i];
    // An unknown size has every bit set.
    if (width > 8 || size === 2 ** (7 * width) - 1) size = Infinity;
    at += width;
    return id;
  };
  const number = () => {
    let value = 0;
    for (let i = 0; i < size; i++) value = value * 256 + bytes[at + i];
    return value;
  };

  while (at < end) {
    const id = header();
    const pointEnd = at + size;
    if (!(pointEnd <= end)) return null;
    if (id !== CUE_POINT) {
      if (id !== CRC32 && id !== VOID) return null;
      at = pointEnd;
      continue;
    }
    let time = -1;
    while (at < pointEnd) {
      const child = header();
      const childEnd = at + size;
      if (!(childEnd <= pointEnd)) return null;
      if (child === CUE_TIME) time = number();
      else if (child === CUE_TRACK_POSITIONS && time >= 0) {
        let trackId = -1;
        let clusterPosition = -1;
        while (at < childEnd) {
          const field = header();
          if (!(at + size <= childEnd)) return null;
          if (field === CUE_TRACK) {
            trackId = number();
            if (!video.has(trackId)) break;
          } else if (field === CUE_CLUSTER_POSITION) clusterPosition = segmentStart + number();
          at += size;
        }
        if (video.has(trackId) && clusterPosition >= 0) {
          found.push({ time, trackId, clusterPosition });
        }
      }
      at = childEnd;
    }
  }
  return found;
}

// Tracks without entries of their own borrow the video ones, as Mediabunny
// already does for files that index the video alone.
export function readOnlyVideoCues(demuxer: any) {
  const read = demuxer?.readContiguousElements;
  if (typeof read !== "function") return;
  demuxer.readContiguousElements = function (slice: any, stopIds?: number[]) {
    const segment = this.currentSegment;
    if (segment?.cuesSeen && this.elementNestingDepth === 0) {
      const video = new Set<number>(
        segment.tracks.filter((track: any) => track.info?.type === "video").map(({ id }: any) => id)
      );
      const from = slice.bufferPos;
      const cues =
        video.size > 0 &&
        readVideoCues(slice.bytes, from, from + slice.remainingLength, video, segment.dataStartPos);
      if (cues && cues.length) {
        for (const cue of cues) segment.cuePoints.push(cue);
        return slice.end;
      }
    }
    return read.call(this, slice, stopIds);
  };
}
