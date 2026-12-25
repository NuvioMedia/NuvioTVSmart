// A prepared Tizen seek keeps the rewritten audio blocks of each unit without
// retaining the unchanged video bytes. The few audio slots are copied into one
// compact pool and overlaid on the source bytes when AVPlay reads the unit.
// A slot is as large as the TrueHD and DTS-HD audio it replaces, but only its AC3
// frames matter: the padding after them is zeros and is not stored. Storing it
// used up the buffer budget before the seek window was converted (#2103).
function compact(ctx, out) {
  const ranges = [];
  let total = 0;
  for (const slot of ctx.slots) {
    const offset = slot.e.start;
    const length = slot.e.declaredDataEnd - offset;
    if (length <= 0) continue;
    let used = length;
    while (used > 0 && out[offset + used - 1] === 0) used--;
    ranges.push({ offset, length, used, poolOffset: total });
    total += used;
  }
  const pool = Buffer.allocUnsafe(total);
  for (const range of ranges)
    out.copy(pool, range.poolOffset, range.offset, range.offset + range.used);
  // Account for the range descriptors as well as the payload bytes so the
  // existing 24 MiB cache budget limits the whole compact representation.
  return {
    prepared: true,
    length: out.length,
    bytes: total + ranges.length * 64,
    pool,
    ranges
  };
}
function entryBytes(entry) {
  return entry && entry.prepared ? entry.bytes : entry.length;
}
function evictable(entry, key, pinned, protectFrom) {
  return !pinned.has(key) && !(entry && entry.prepared && key >= protectFrom);
}
function apply(entry, buffer, from, to) {
  for (const range of entry.ranges) {
    const start = Math.max(from, range.offset);
    const end = Math.min(to, range.offset + range.length);
    if (start >= end) continue;
    buffer.fill(0, start, end);
    const poolStart = range.poolOffset + start - range.offset;
    const poolEnd = range.poolOffset + Math.min(range.used, end - range.offset);
    if (poolStart < poolEnd) entry.pool.copy(buffer, start, poolStart, poolEnd);
  }
  return buffer;
}
module.exports = {
  compact: compact,
  entryBytes: entryBytes,
  evictable: evictable,
  apply: apply
};
