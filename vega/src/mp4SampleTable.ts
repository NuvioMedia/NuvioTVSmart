// An MP4 film lists every frame of every track, hundreds of thousands of entries.
// Mediabunny reads them in one go, which on a Fire TV Stick holds the interface
// long enough for the system to close the app. The long lists are read here in
// short turns, and Mediabunny builds the rest of the table around them.
type Entry = {
  startIndex: number;
  count: number;
  offset: number;
  startTimestamp: number;
  lastTimestamp: number;
  maxLastTimestamp: number;
};

const HEADER = 8;
// Checking the clock costs more than reading an entry.
const BATCH = 512;

export async function prepareSampleTable(track: any, turn: () => Promise<boolean>) {
  const internal = track?._backing?.internalTrack;
  const demuxer = internal?.demuxer;
  const moov = demuxer?.moovSlice;
  const position = internal?.sampleTableByteOffset;
  if (!moov?.view || !(position >= 0) || internal.sampleTable) return;
  // Raw audio gets its table rewritten.
  if (/^(pcm|ulaw|alaw)/.test(internal.info?.codec || "")) return;

  const { view } = moov;
  const start = position - moov.offset;
  const end = start + view.getUint32(start);
  const found = new Map<string, number>();
  for (let at = start + HEADER; at + HEADER <= end;) {
    const size = view.getUint32(at);
    if (size < HEADER || at + size > end) return;
    const name = String.fromCharCode(...[4, 5, 6, 7].map((i) => view.getUint8(at + i)));
    // The lists start after the version and flags.
    if (!found.has(name)) found.set(name, at + HEADER + 4);
    at += size;
  }
  const sizesAt = found.get("stsz");
  const timesAt = found.get("stts");
  const wide = !found.has("stco");
  const chunksAt = found.get(wide ? "co64" : "stco");
  if (!sizesAt || !timesAt || !chunksAt || !found.has("stsc")) return;
  const shiftsAt = found.get("ctts");
  // Calls back for each entry, giving way to the interface in between.
  const each = async (count: number, read: (index: number) => void) => {
    for (let index = 0; index < count;) {
      for (const stop = Math.min(count, index + BATCH); index < stop; index += 1) read(index);
      if (!(await turn())) return false;
    }
    return true;
  };

  const sameSize = view.getUint32(sizesAt);
  const sampleCount = view.getUint32(sizesAt + 4);
  const sizes: number[] = sameSize ? [sameSize] : [];
  const totals = [0];
  if (!sameSize) {
    const read = (index: number) => {
      const size = view.getUint32(sizesAt + 8 + index * 4);
      sizes.push(size);
      totals.push(totals[index] + size);
    };
    if (!(await each(sampleCount, read))) return;
  }
  const chunks: number[] = [];
  const readChunk = (index: number) => {
    const at = chunksAt + 4 + index * (wide ? 8 : 4);
    chunks.push(wide ? view.getUint32(at) * 2 ** 32 + view.getUint32(at + 4) : view.getUint32(at));
  };
  if (!(await each(view.getUint32(chunksAt), readChunk))) return;
  const times: any[] = [];
  let index = 0;
  let timestamp = 0;
  const readTime = (entry: number) => {
    const count = view.getUint32(timesAt + 4 + entry * 8);
    const delta = view.getUint32(timesAt + 8 + entry * 8);
    times.push({ startIndex: index, startDecodeTimestamp: timestamp, count, delta });
    index += count;
    timestamp += count * delta;
  };
  if (!(await each(view.getUint32(timesAt), readTime))) return;

  // Mediabunny reads what is left with the long lists already in place.
  const traverse = demuxer.traverseBox;
  demuxer.traverseBox = function (slice: any) {
    const at = slice.filePos - moov.offset;
    const name = String.fromCharCode(...[4, 5, 6, 7].map((i) => view.getUint8(at + i)));
    if (!["stsz", "stco", "co64", "stts", "ctts"].includes(name)) return traverse.call(this, slice);
    slice.filePos += view.getUint32(at);
    return true;
  };
  let table: any;
  try {
    const lists = {
      sampleCount,
      sampleSizes: [],
      chunkOffsets: chunks,
      sampleTimingEntries: times
    };
    // The table is created inside the call: fill it as soon as it is attached.
    Object.defineProperty(internal, "sampleTable", {
      configurable: true,
      enumerable: true,
      get: () => table,
      set: (value) => {
        table = value && Object.assign(value, lists);
      }
    });
    demuxer.getSampleTableForTrack(internal);
  } finally {
    delete demuxer.traverseBox;
    Object.defineProperty(internal, "sampleTable", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: table ?? null
    });
  }
  table.sampleSizes = sizes;
  if (sizes.length > 1) table.cumulativeSampleSizes = totals;

  if (!shiftsAt || !view.getUint32(shiftsAt)) return;
  const entries: Entry[] = [];
  const sorted: Entry[] = [];
  let next = 0;
  let time = 0;
  const decodeTime = (sample: number) => {
    while (time + 1 < times.length && times[time + 1].startIndex <= sample) time += 1;
    return times[time].startDecodeTimestamp + (sample - times[time].startIndex) * times[time].delta;
  };
  const add = (declared: number, offset: number) => {
    const startIndex = next;
    next += declared;
    // The count of samples is the smallest that the lists agree on.
    const count = Math.min(declared, table.sampleCount - startIndex);
    if (startIndex >= table.sampleCount) return;
    const entry = {
      startIndex,
      count,
      offset,
      startTimestamp: -1,
      lastTimestamp: -1,
      maxLastTimestamp: -1
    };
    entries.push(entry);
    if (count <= 0) return;
    entry.startTimestamp = decodeTime(startIndex) + offset;
    entry.lastTimestamp = decodeTime(startIndex + count - 1) + offset;
    // Frames are shown a few places from where they are decoded.
    let at = sorted.length;
    while (at > 0 && sorted[at - 1].startTimestamp > entry.startTimestamp) at -= 1;
    if (at === sorted.length) sorted.push(entry);
    else sorted.splice(at, 0, entry);
  };
  const readShift = (entry: number) =>
    add(view.getUint32(shiftsAt + 4 + entry * 8), view.getInt32(shiftsAt + 8 + entry * 8));
  const complete = await each(view.getUint32(shiftsAt), readShift);
  if (complete && next < table.sampleCount) add(table.sampleCount - next, 0);
  let last = -Infinity;
  const mark = (entry: number) => {
    last = Math.max(last, sorted[entry].lastTimestamp);
    sorted[entry].maxLastTimestamp = last;
  };
  if (!complete || !(await each(sorted.length, mark))) {
    // Closed halfway: nobody may use half a table.
    internal.sampleTable = null;
    return;
  }
  table.sampleCompositionTimeOffsets = entries;
  table.sortedCompositionTimeOffsets = sorted;
}
