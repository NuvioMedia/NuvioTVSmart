// FFmpeg exports Annex B headers. Keep the original configuration record,
// including its NAL length size and extensions, and replace only its single SPS.
export function replaceSequenceHeader(original: Uint8Array, annex: Uint8Array, hevc: boolean) {
  const isSps = (byte: number) => (hevc ? ((byte >> 1) & 63) === 33 : (byte & 31) === 7);
  if (original[0] !== 1) return null;
  let offset = -1;
  if (hevc) {
    if (original.length < 23) return null;
    let pos = 23;
    for (let i = 0; i < original[22]; i++) {
      if (pos + 3 > original.length) return null;
      const type = original[pos++] & 63;
      const count = original[pos++] * 256 + original[pos++];
      if (type === 33) {
        if (count !== 1 || offset !== -1) return null;
        offset = pos;
      }
      for (let n = 0; n < count; n++) {
        if (pos + 2 > original.length) return null;
        pos += 2 + original[pos] * 256 + original[pos + 1];
        if (pos > original.length) return null;
      }
    }
  } else if ((original[5] & 31) === 1) offset = 6;
  if (offset < 0 || offset + 2 >= original.length || !isSps(original[offset + 2])) return null;
  const end = offset + 2 + original[offset] * 256 + original[offset + 1];
  if (end > original.length) return null;
  const starts: { prefix: number; data: number }[] = [];
  for (let i = 2; i < annex.length; i++) {
    if (annex[i] === 1 && annex[i - 1] === 0 && annex[i - 2] === 0)
      starts.push({ prefix: i - (i >= 3 && annex[i - 3] === 0 ? 3 : 2), data: i + 1 });
  }
  const headers = starts.filter((s) => isSps(annex[s.data]));
  if (headers.length !== 1) return null;
  const header = headers[0];
  const sps = annex.subarray(
    header.data,
    starts[starts.indexOf(header) + 1]?.prefix ?? annex.length
  );
  if (sps.length < 4 || sps.length > 65535) return null;
  const result = new Uint8Array(offset + 2 + sps.length + original.length - end);
  result.set(original.subarray(0, offset));
  result[offset] = sps.length >> 8;
  result[offset + 1] = sps.length & 255;
  result.set(sps, offset + 2);
  result.set(original.subarray(end), offset + 2 + sps.length);
  return result;
}
