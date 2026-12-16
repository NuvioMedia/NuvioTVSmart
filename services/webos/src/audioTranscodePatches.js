// A prepared Tizen seek keeps the rewritten audio blocks of each unit without
// retaining the unchanged video bytes. The few audio slots are copied into one
// compact pool and overlaid on the source bytes when AVPlay reads the unit.
function compact(ctx, out) {
  const ranges = [];
  let total = 0;
  for (const slot of ctx.slots) {
    const offset = slot.e.start;
    const length = slot.e.declaredDataEnd - offset;
    if (length <= 0) continue;
    ranges.push({ offset, length, poolOffset: total });
    total += length;
  }
  const pool = Buffer.allocUnsafe(total);
  for (const range of ranges)
    out.copy(pool, range.poolOffset, range.offset, range.offset + range.length);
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
    entry.pool.copy(
      buffer,
      start,
      range.poolOffset + start - range.offset,
      range.poolOffset + end - range.offset
    );
  }
  return buffer;
}
module.exports = {
  compact: compact,
  entryBytes: entryBytes,
  evictable: evictable,
  apply: apply
};
