const media = require("./bitmapSubtitles").matroska;
const LIMIT = 8 * 1024 * 1024;
const BLOCK = 4 * 1024 * 1024;
// Four 4 MB blocks share the bandwidth, so the first one took as long as all four.
// Small blocks at the start bring in first what the player is waiting for.
const START_BLOCK = 1024 * 1024;
const START_BLOCKS = 32;
// More blocks than the four sockets of a range context: blocks are used in order
// and only while the encoder takes data, so with five a TV averaged 3.2 requests
// in flight and 73 Mb/s, less than a 4K film needs (#2103).
const READ_AHEAD_BLOCKS = 8;
// A server error or a dropped connection is often temporary: like ExoPlayer on
// Android, try again three times before the conversion fails (#2103).
const RETRY_CODES = ["RANGE_ABORTED", "RANGE_TIMEOUT", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT"];
const RETRY_DELAYS_MS = [500, 1000, 2000];
async function withRetry(ctx, request) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      const status = Number(error.details && error.details.statusCode) || 0;
      const temporary = status >= 500 || status === 429 || RETRY_CODES.indexOf(error.code) >= 0;
      if (!temporary || attempt >= RETRY_DELAYS_MS.length || (ctx && ctx.cancelled)) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
}
// Stream addons answer with a redirect, resolved again for every range: a seek
// waited for that round trip several times, and some providers count each one
// against a rate limit. Keep the final address until it stops working.
function createSourceRequest(url, requestRange, resolvedUrl) {
  const source = { url: resolvedUrl || url };
  function request(start, end, maxBytes, ctx) {
    const used = source.url;
    return requestRange(used, start, end, maxBytes, 0, ctx).then(
      (result) => {
        if (result && result.finalUrl) source.url = result.finalUrl;
        return result;
      },
      (error) => {
        const failed = used !== url && !(ctx && ctx.cancelled);
        if (!failed) throw error;
        source.url = url;
        const status = Number(error.details && error.details.statusCode) || 0;
        // An expired address: the original one gives a new one. Other failures
        // follow the usual retries, which also start from the original address.
        if (status < 400 || status >= 500 || status === 429) throw error;
        return request(start, end, maxBytes, ctx);
      }
    );
  }
  request.resolvedUrl = () => source.url;
  return request;
}
// Cues locate seek points, not every Cluster. Discover bounded units only in
// oversized cue intervals; ordinary intervals retain the existing path.
function createUnits(cues, cuesOffset, fetchRange) {
  const cache = new Map();
  // `peek` reads headers for a caller that walks forward: `position` is then
  // the start of a unit, so the walk does not go back to the cue.
  async function at(position, ctx, peek) {
    if (ctx.cancelled) throw Error("cancelled");
    if (position >= cuesOffset) return null;
    let index = 0;
    for (let i = 0; i < cues.length && cues[i].start <= position; i++) index = i;
    const cue = cues[index],
      end = cues[index + 1]?.start ?? cuesOffset;
    if (end - cue.start <= LIMIT) return { start: cue.start, end, timeMs: cue.timeMs };
    const read = peek || ((from, to) => fetchRange(from, to, ctx).then((r) => r.buffer));
    let start = peek ? position : cue.start;
    while (start < end) {
      if (ctx.cancelled) throw Error("cancelled");
      let unit = cache.get(start);
      if (!unit) {
        // Only element headers are probed. Never read the whole cue interval.
        const probe = await read(start, Math.min(end - 1, start + 65535));
        const cluster = media.readElement(probe, 0, probe.length, true);
        if (!cluster || cluster.id !== 0x1f43b675 || !cluster.totalSize)
          throw Error("cluster-header");
        let next = start + cluster.totalSize;
        if (cluster.totalSize > LIMIT) throw Error("cluster-limit");
        if (next > end) throw Error("cluster-boundary");
        let p = cluster.dataStart,
          timeMs = null;
        while (p < cluster.dataEnd) {
          const child = media.readElement(probe, p, cluster.dataEnd, true);
          if (!child) break;
          if (child.id === 0xe7 && !child.truncated) {
            timeMs = 0;
            for (let j = child.dataStart; j < child.dataEnd; j++) timeMs = timeMs * 256 + probe[j];
            break;
          }
          p = child.declaredDataEnd;
        }
        if (timeMs === null) throw Error("cluster-timecode");
        // Preserve inter-cluster elements and offsets, without treating them as
        // independent audio units. Unknown sizes remain a protected failure.
        let elements = 0;
        while (next < end) {
          if (++elements > 1024 || ctx.cancelled)
            throw Error(ctx.cancelled ? "cancelled" : "element-budget");
          const bytes = await read(next, Math.min(end - 1, next + 15));
          const element = media.readElement(bytes, 0, bytes.length, true);
          if (!element || !element.totalSize) throw Error("cluster-header");
          if (element.id === 0x1f43b675) break;
          next += element.totalSize;
          if (next > end) throw Error("cluster-boundary");
          if (next - start > LIMIT) throw Error("cluster-limit");
        }
        unit = { start, end: next, timeMs, split: true };
        if (ctx.cancelled) throw Error("cancelled");
        cache.set(start, unit);
        while (cache.size > 64) cache.delete(cache.keys().next().value);
      }
      if (position < unit.end) return unit;
      start = unit.end;
    }
    throw Error("cluster-boundary");
  }
  return { at };
}
// Window to convert before a Tizen seek: from the video cue at or before the
// target through the cue interval after it, plus a bounded read-ahead so a
// player that buffers past the next cue still finds converted data. The first
// unit is always converted, then every one that starts before `untilMs`: a
// split interval holds many, and finding them all first took minutes (#2103).
function planPrepare(cues, timeMs, readAheadMs, maxAheadMs) {
  if (!cues || !cues.length) return null;
  const targetMs = Math.max(0, Number(timeMs) || 0);
  let cue = 0;
  for (let i = 0; i < cues.length && cues[i].timeMs <= targetMs; i++) cue = i;
  const nextCueMs = cues[cue + 2] ? cues[cue + 2].timeMs : cues[cue + 1] ? cues[cue + 1].timeMs : 0;
  let untilMs = targetMs + readAheadMs;
  if (nextCueMs > untilMs) untilMs = Math.max(untilMs, Math.min(nextCueMs, targetMs + maxAheadMs));
  return { start: cues[cue].start, untilMs };
}
// Units found by probing are single Clusters: at 100 Mb/s a fraction of a second
// each, so three requests in a row for every one of them cannot keep up with
// playback (#2103). Read them from large blocks, with the next ones on their way.
// Whole cue intervals above one block need it too: 6 MB for 0.75 s, one request
// at a time, gave 31 Mb/s.
// `eager` also reads ahead small intervals: one request at a time for each second
// of video held back the start of a conversion and every seek.
function createReadAhead(fetchRange, limit, eager) {
  let blocks = [];
  let started = 0;
  const find = (pos) => blocks.find((b) => pos >= b.start && pos <= b.end);
  function fill(pos) {
    const last = blocks[blocks.length - 1];
    if (last && pos > last.end) blocks = [];
    while (blocks.length < READ_AHEAD_BLOCKS) {
      const start = blocks.length ? blocks[blocks.length - 1].end + 1 : pos;
      if (start >= limit) return;
      const size = eager && started++ < START_BLOCKS ? START_BLOCK : BLOCK;
      const end = Math.min(limit, start + size) - 1;
      const data = fetchRange(start, end).then((r) => r.buffer);
      data.catch(() => {});
      blocks.push({ start, end, data });
    }
  }
  async function copy(start, end, consume) {
    const out = Buffer.alloc(end - start + 1);
    let pos = start;
    while (pos <= end) {
      if (consume) fill(pos);
      const block = find(pos);
      const to = block ? Math.min(end, block.end) : end;
      const from = block ? block.start : pos;
      const data = await (block ? block.data : fetchRange(pos, end).then((r) => r.buffer));
      if (data.length <= to - from) throw Error("source-range");
      data.copy(out, pos - start, pos - from, to - from + 1);
      pos = to + 1;
      if (consume) while (blocks.length && blocks[0].end < pos) blocks.shift();
    }
    return out;
  }
  return {
    covers: (unit) => eager || unit.split || unit.end - unit.start > BLOCK || blocks.length > 0,
    prime: fill,
    peek: (start, end) => copy(start, end, false),
    read: (start, end) => copy(start, end, true)
  };
}
module.exports = { createUnits, planPrepare, createReadAhead, createSourceRequest, withRetry };
