const t = require("./bitmapSubtitles").matroska;
function children(b, s, end) {
  const out = [];
  while (s < end) {
    const e = t.readElement(b, s, end, false);
    if (!e || e.truncated) throw Error("truncated");
    out.push(e);
    s = e.declaredDataEnd;
  }
  return out;
}
function size(n, w) {
  if (!w) for (w = 1; w <= 8 && n >= 2 ** (7 * w) - 1; w++);
  if (n >= 2 ** (7 * w) - 1) throw Error("size");
  const b = Buffer.alloc(w);
  for (let i = w - 1; i >= 0; i--) {
    b[i] = n % 256;
    n = Math.floor(n / 256);
  }
  b[0] |= 1 << (8 - w);
  return b;
}
function voidPad(n) {
  for (let w = 1; w <= 8; w++) {
    const p = n - w - 1;
    if (p >= 0 && p < 2 ** (7 * w) - 1)
      return Buffer.concat([Buffer.from([0xec]), size(p, w), Buffer.alloc(p)]);
  }
  throw Error("padding");
}
function vint(b, p, signed) {
  let w = 1;
  for (; w <= 8 && !(b[p] & (1 << (8 - w))); w++);
  if (w > 8 || p + w > b.length) throw Error("vint");
  let n = b[p] & ((1 << (8 - w)) - 1);
  for (let i = 1; i < w; i++) n = n * 256 + b[p + i];
  return { n: signed ? n - (2 ** (7 * w - 1) - 1) : n, w };
}
function packets(b, e) {
  let p = e.dataStart;
  const tn = vint(b, p);
  p += tn.w;
  const relative = b.readInt16BE(p),
    flags = b[p + 2];
  p += 3;
  const lace = flags & 6,
    sizes = [];
  if (!lace) sizes.push(e.dataEnd - p);
  else {
    const count = b[p++] + 1;
    if (lace === 4) {
      if ((e.dataEnd - p) % count) throw Error("fixed-lacing");
      for (let i = 0; i < count; i++) sizes.push((e.dataEnd - p) / count);
    } else {
      let total = 0;
      for (let i = 0; i < count - 1; i++) {
        let n;
        if (lace === 2) {
          n = 0;
          let x;
          do {
            x = b[p++];
            n += x;
          } while (x === 255 && p < e.dataEnd);
        } else {
          let v = vint(b, p, i !== 0);
          p += v.w;
          n = i === 0 ? v.n : sizes[i - 1] + v.n;
        }
        if (n < 0 || n > 1048576) throw Error("packet-size");
        sizes.push(n);
        total += n;
      }
      sizes.push(e.dataEnd - p - total);
    }
  }
  const frames = [];
  for (const n of sizes) {
    if (n < 0 || p + n > e.dataEnd) throw Error("lacing");
    frames.push(b.subarray(p, p + n));
    p += n;
  }
  if (p !== e.dataEnd) throw Error("lacing-end");
  return { track: tn.n, relative, frames };
}
function hasDtsCore(b) {
  return b.length >= 8 && b.readUInt32BE(0) === 0x7ffe8001;
}
function dtsSamples(b) {
  if (!hasDtsCore(b)) throw Error("dts-header");
  return ((((b[4] & 1) << 6) | (b[5] >> 2)) + 1) * 32;
}
// FLAC frame header: the block size code, then a UTF-8 coded frame number
// after which codes 6 and 7 store the size explicitly.
function flacSamples(b) {
  if (b.length < 6 || b[0] !== 0xff || (b[1] & 0xfe) !== 0xf8) throw Error("flac-header");
  const code = b[2] >> 4;
  if (code === 1) return 192;
  if (code >= 2 && code <= 5) return 576 << (code - 2);
  if (code >= 8) return 256 << (code - 8);
  if (code !== 6 && code !== 7) throw Error("flac-block-size");
  let ones = 0;
  while (ones < 8 && b[4] & (0x80 >> ones)) ones++;
  const p = 4 + (ones || 1);
  if (p + (code === 7 ? 2 : 1) > b.length) throw Error("flac-header");
  return (code === 7 ? b.readUInt16BE(p) : b[p]) + 1;
}
function trueHdSamples(b) {
  if (b.length < 8 || (b.readUInt16BE(0) & 4095) * 2 !== b.length) throw Error("truehd-header");
  // This bounded path accepts only the 48 kHz family declared by the track.
  if (b.readUInt32BE(4) === 0xf8726fba && (b.length < 9 || b[8] >> 4 !== 0))
    throw Error("truehd-rate");
  return 40;
}
// spare: tracks this player cannot use. Their blocks split the TrueHD audio into
// pieces smaller than an AC3 frame, so they join the slot they follow (#2103).
function parse(b, start, track, format, rate, spare) {
  const samples =
    format === "truehd" ? trueHdSamples : format === "flac" ? flacSamples : dtsSamples;
  const perMs = (rate || 48000) / 1000;
  const slots = [],
    input = [];
  let sourceSamples = 0;
  let skippedDtsBlocks = 0;
  let first = null,
    last = null;
  const inputPts = [];
  let previousSlot = null;
  for (const c of children(b, 0, b.length)) {
    if (c.id !== 0x1f43b675) continue;
    const list = children(b, c.dataStart, c.dataEnd),
      tc = list.find((e) => e.id === 0xe7);
    let clock = 0;
    for (let i = tc.dataStart; i < tc.dataEnd; i++) clock = clock * 256 + b[i];
    for (const e of list) {
      if (e.id === 0xbf) {
        slots.push({ e, crc: true });
        continue;
      }
      // Muxers store a block with its own duration (the last one of a track) in
      // a BlockGroup; the converted frames replace the whole group.
      const block =
        e.id === 0xa3
          ? e
          : e.id === 0xa0
            ? children(b, e.dataStart, e.dataEnd).find((x) => x.id === 0xa1)
            : null;
      if (!block) {
        previousSlot = null;
        continue;
      }
      const p = packets(b, block);
      if (p.track !== track) {
        if (
          format === "truehd" &&
          spare &&
          spare.indexOf(p.track) >= 0 &&
          previousSlot?.e.declaredDataEnd === e.start
        )
          previousSlot.e = { ...previousSlot.e, declaredDataEnd: e.declaredDataEnd };
        else previousSlot = null;
        continue;
      }
      // A damaged first lace must not prevent decoding the following DTS core.
      if (format === "dts" && !input.length && !hasDtsCore(p.frames[0])) {
        const firstCore = p.frames.findIndex(hasDtsCore);
        if (firstCore < 0) {
          if (++skippedDtsBlocks >= 8) throw Error("dts-header");
          slots.push({ e, drop: true });
          continue;
        }
        p.relative += (firstCore * dtsSamples(p.frames[firstCore])) / perMs;
        p.frames = p.frames.slice(firstCore);
      }
      if (format === "truehd" && input.length + p.frames.length > 16384)
        throw Error("audio-packet-budget");
      const pts = clock + p.relative,
        duration = p.frames.reduce((n, f) => n + samples(f) / perMs, 0);
      const sampleCount = p.frames.reduce((n, f) => n + samples(f), 0);
      sourceSamples += sampleCount;
      if (format === "truehd" && previousSlot?.e.declaredDataEnd === e.start) {
        previousSlot.e = { ...previousSlot.e, declaredDataEnd: e.declaredDataEnd };
        previousSlot.end = pts + duration;
        previousSlot.sampleCount += sampleCount;
      } else {
        previousSlot = { e, clock, pts, end: pts + duration, cluster: c.start, sampleCount };
        slots.push(previousSlot);
      }
      if (format === "truehd") p.frames.forEach((f, i) => inputPts.push(pts + (i * 40) / 48));
      Array.prototype.push.apply(input, p.frames);
      if (first === null) first = pts;
      last = pts + duration;
    }
  }
  if (first === null && skippedDtsBlocks) throw Error("dts-header");
  if (first === null)
    // Video after the selected audio ends is valid; leave this unit untouched.
    return {
      start,
      b,
      slots: [],
      input: [],
      inputPts: [],
      first: null,
      last: null,
      sourceSamples: 0,
      trackNumber: track,
      format
    };
  return {
    start,
    b,
    slots,
    input,
    inputPts,
    first,
    last,
    sourceSamples,
    trackNumber: track,
    format
  };
}
// frameBytes: the AC3 frame size of the session. drop: frames the Cluster has
// no room for are left out (FLAC, where only near-silence compresses that far).
function project(ctx, frames, anchor, firstFrame, frameBytes, drop) {
  const slotBytes = frameBytes + 5 + size(frameBytes + 4).length;
  const out = ctx.b;
  const groups = new Map();
  for (const slot of ctx.slots) {
    if (slot.drop || slot.crc) continue;
    if (!groups.has(slot.cluster)) groups.set(slot.cluster, []);
    groups.get(slot.cluster).push(slot);
  }
  // Plan before touching the source bytes. A 32 ms AC3 frame need not fit in
  // the original 10.67 ms DTS block; its timestamp is relative to the Cluster,
  // so another audio slot in that same Cluster can hold it at the original PTS.
  const assignments = new Map();
  const capacity = (slot) =>
    Math.max(0, Math.floor((slot.e.declaredDataEnd - slot.e.start - 2) / slotBytes));
  // Fill the slots in time order from frame `from`; with skip, frames left
  // 200 ms behind are left out, so the space that follows goes to the audio
  // that resumes after a stretch with no room (FLAC digital silence).
  const fill = (slots, from, target, skip) => {
    let used = from;
    for (const slot of slots) {
      while (skip && used < target && anchor + (firstFrame + used + 1) * 32 < slot.pts - 200)
        used++;
      let count = 0;
      while (
        used < target &&
        count < capacity(slot) &&
        anchor + (firstFrame + used) * 32 < slot.end - 0.5
      ) {
        used++;
        count++;
      }
      assignments.set(slot, { first: used - count, count });
    }
    return used;
  };
  let used = 0,
    incomplete = false;
  for (const slots of groups.values()) {
    const first = used;
    const end = slots[slots.length - 1].end;
    let target = first;
    while (target < frames.length && anchor + (firstFrame + target) * 32 < end - 0.5) target++;
    used = fill(slots, first, target, false);
    if (used < target) {
      // A small final slot may require spare space earlier in the Cluster.
      // Repack only this Cluster, retaining frame order and original timestamps.
      used = first;
      for (const slot of slots) {
        const count = Math.min(capacity(slot), target - used);
        assignments.set(slot, { first: used, count });
        used += count;
      }
      if (used !== target) {
        if (!drop) incomplete = true;
        else fill(slots, first, target, true);
      }
    }
    used = target;
    for (const slot of slots) {
      const assignment = assignments.get(slot);
      for (let i = 0; i < assignment.count; i++) {
        const relative = Math.round(anchor + (firstFrame + assignment.first + i) * 32 - slot.clock);
        if (relative < -32768 || relative > 32767) throw Error("slot-timestamp");
        if (frames[assignment.first + i].length !== frameBytes) throw Error("ac3-frame-size");
      }
    }
  }
  if (!drop && (incomplete || used < frames.length)) {
    // A small tail Cluster can lack room for the last frame while the
    // preceding Cluster still has unused capacity. An AC3 frame may be stored
    // ahead of the source block it replaces, so keep the frame timestamps and
    // use the earliest free capacity in the unit instead of failing.
    used = 0;
    for (const slots of groups.values()) {
      for (const slot of slots) {
        const count = Math.min(capacity(slot), frames.length - used);
        assignments.set(slot, { first: used, count });
        used += count;
      }
    }
    if (used !== frames.length) {
      // TrueHD digital silence shrinks to about 10 bytes per access unit, less
      // than any AC3 frame: those frames can be left out, as for FLAC (#2103).
      if (ctx.format === "truehd" && !drop)
        return project(ctx, frames, anchor, firstFrame, frameBytes, true);
      throw Error("slot-capacity");
    }
    for (const slots of groups.values()) {
      for (const slot of slots) {
        const assignment = assignments.get(slot);
        for (let i = 0; i < assignment.count; i++) {
          const relative = Math.round(
            anchor + (firstFrame + assignment.first + i) * 32 - slot.clock
          );
          if (relative < -32768 || relative > 32767) throw Error("slot-timestamp");
          if (frames[assignment.first + i].length !== frameBytes) throw Error("ac3-frame-size");
        }
      }
    }
  }
  if (drop && ctx.format === "truehd") {
    // Digital silence encodes to identical frames; losing any other is an error.
    const written = new Set();
    for (const slot of assignments.values())
      for (let i = 0; i < slot.count; i++) written.add(slot.first + i);
    const same = (frame, other) => Boolean(other && frame.equals(other));
    frames.forEach((frame, i) => {
      if (written.has(i)) return;
      if (!same(frame, i ? frames[i - 1] : ctx.previousFrame) && !same(frame, frames[i + 1]))
        throw Error("slot-capacity");
    });
  }
  for (const slot of ctx.slots) {
    const e = slot.e;
    if (slot.drop || slot.crc) {
      voidPad(e.declaredDataEnd - e.start).copy(out, e.start);
      continue;
    }
    const assignment = assignments.get(slot),
      parts = [];
    for (let i = 0; i < assignment.count; i++) {
      const index = assignment.first + i,
        block = Buffer.alloc(4);
      block[0] = 0x80 | ctx.trackNumber;
      block.writeInt16BE(Math.round(anchor + (firstFrame + index) * 32 - slot.clock), 1);
      block[3] = 128;
      parts.push(Buffer.concat([Buffer.from([0xa3]), size(frameBytes + 4), block, frames[index]]));
    }
    const payload = Buffer.concat(parts);
    const remaining = e.declaredDataEnd - e.start - payload.length;
    if (remaining < 2) throw Error("slot-overflow");
    Buffer.concat([payload, voidPad(remaining)]).copy(out, e.start);
  }
  return { out, used };
}
// Replace the audio of a unit with silent frames, in place. Only its first `known`
// bytes hold data: the rest of the Cluster they reach, and whatever follows, is empty.
function silence(b, known, track, frame) {
  const blank = (from, to) => {
    if (to - from >= 2) voidPad(to - from).copy(b, from);
  };
  const silent = (e, block) => {
    const number = vint(b, block.dataStart);
    if (number.n !== track) return;
    const relative = b.readInt16BE(block.dataStart + number.w);
    const content = Buffer.concat([
      b.subarray(block.dataStart, block.dataStart + number.w + 2),
      Buffer.from([0x80]),
      frame
    ]);
    const element = Buffer.concat([Buffer.from([0xa3]), size(content.length), content]);
    const spare = e.declaredDataEnd - e.start - element.length;
    // A frame lasts 32 ms, longer than most of the blocks it replaces.
    if (spare < 0 || spare === 1 || relative < nextMs) return blank(e.start, e.declaredDataEnd);
    element.copy(b, e.start);
    blank(e.start + element.length, e.declaredDataEnd);
    nextMs = relative + 32;
  };
  let nextMs = -Infinity;
  let p = 0;
  let end = b.length;
  while (p < b.length) {
    if (p >= end) end = b.length;
    const limit = Math.min(known, end);
    const e = p < limit ? t.readElement(b, p, limit, true) : null;
    if (e && e.id === 0x1f43b675 && e.totalSize && end === b.length) {
      p = e.dataStart;
      end = Math.min(b.length, e.declaredDataEnd);
      nextMs = -Infinity;
      continue;
    }
    if (!e || e.truncated || e.declaredDataEnd <= p) {
      blank(p, end);
      p = end;
      continue;
    }
    if (e.id === 0xbf) blank(e.start, e.declaredDataEnd);
    else if (e.id === 0xa3) silent(e, e);
    else if (e.id === 0xa0) {
      const block = children(b, e.dataStart, e.dataEnd).find((x) => x.id === 0xa1);
      if (block) silent(e, block);
    }
    p = e.declaredDataEnd;
  }
}
module.exports = {
  parse,
  project,
  silence,
  children,
  packets,
  size,
  voidPad,
  dtsSamples,
  hasDtsCore,
  flacSamples
};
