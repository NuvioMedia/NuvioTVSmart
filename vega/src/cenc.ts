// Vega accepts the ClearKey key system but cannot create its MediaKeys, so
// protected fragments are decrypted here and reach the player as clear media.
type Box = { type: string; start: number; body: number; end: number };
type Protection = {
  scheme: string;
  key: Uint8Array;
  ivSize: number;
  constantIv: Uint8Array | null;
  crypt: number;
  skip: number;
};
export type BlockCipher = (
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array
) => Uint8Array | Promise<Uint8Array>;

const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);

function boxes(data: Uint8Array, start: number, end: number) {
  const found: Box[] = [];
  const bytes = view(data);
  while (start + 8 <= end) {
    let size = bytes.getUint32(start);
    let body = start + 8;
    if (size === 1) {
      size = Number(bytes.getBigUint64(start + 8));
      body += 8;
    } else if (size === 0) size = end - start;
    if (size < 8 || start + size > end) break;
    const type = String.fromCharCode(...data.subarray(start + 4, start + 8));
    found.push({ type, start, body, end: start + size });
    start += size;
  }
  return found;
}

function find(data: Uint8Array, parent: Box | undefined, ...path: string[]): Box | undefined {
  let box = parent;
  for (const type of path) {
    if (!box) return undefined;
    box = boxes(data, box.body, box.end).find((entry) => entry.type === type);
  }
  return box;
}

function rename(data: Uint8Array, box: Box, type: string) {
  for (let i = 0; i < 4; i++) data[box.start + 4 + i] = type.charCodeAt(i);
}

export function readTimescale(header: Uint8Array) {
  const moov = boxes(header, 0, header.length).find((box) => box.type === "moov");
  const mdhd = find(header, moov, "trak", "mdia", "mdhd");
  return mdhd ? view(header).getUint32(mdhd.body + (header[mdhd.body] ? 20 : 12)) : 0;
}

// Adds the same amount to every composition offset of a fragment header. A
// fragment without reordered frames has no offsets, so they are written in.
export function shiftCompositionOffsets(moof: Uint8Array, amount: number) {
  const root = boxes(moof, 0, moof.length)[0];
  const traf = find(moof, root, "traf");
  const trun = find(moof, traf, "trun");
  if (!traf || !trun) return moof;
  const source = view(moof);
  const flags = source.getUint32(trun.body) & 0xffffff;
  const count = source.getUint32(trun.body + 4);
  const present = (flags & 0x800) !== 0;
  const size = [0x100, 0x200, 0x400].filter((flag) => flags & flag).length * 4;
  const added = present ? 0 : count * 4;
  const result = new Uint8Array(moof.length + added);
  const bytes = view(result);
  let from = trun.body + 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
  let to = from;
  result.set(moof.subarray(0, from));
  for (let left = count; left > 0; left--) {
    result.set(moof.subarray(from, from + size), to);
    from += size;
    to += size;
    bytes.setInt32(to, (present ? source.getInt32(from) : 0) + amount);
    if (present) from += 4;
    to += 4;
  }
  result.set(moof.subarray(from), to);
  if (added) {
    for (const { start } of [root, traf, trun]) {
      bytes.setUint32(start, bytes.getUint32(start) + added);
    }
    bytes.setUint32(trun.body, bytes.getUint32(trun.body) | 0x800);
    // The media data now starts further from the fragment header.
    if (flags & 1) bytes.setInt32(trun.body + 8, bytes.getInt32(trun.body + 8) + added);
  }
  return result;
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (text: string) =>
  Uint8Array.from(text.match(/../g) || [], (pair) => parseInt(pair, 16));

// Without its DRM signaling the player treats the decrypted stream as clear.
export function removeDrmSignaling(manifest: string) {
  return manifest
    .replace(/<((?:\w+:)?ContentProtection)\b(?:[^>]*\/>|[\s\S]*?<\/\1>)/g, "")
    .replace(/^#EXT-X-(?:SESSION-)?KEY:(?=.*METHOD=SAMPLE-AES).*$/gm, "");
}

export function hasFragments(data: Uint8Array) {
  return boxes(data, 0, data.length).some((box) => box.type === "moof");
}

// Links media segments to the init segment that describes them. The player names
// the stream for most requests; HLS probing does not, and there the init whose
// address is most alike belongs to the same rendition.
export class InitRegistry<T> {
  private entries = new Map<string, { promise: Promise<T>; resolve: (value: T) => void }>();
  private streams = new Map<number, string>();

  expect(uri: string, stream?: number) {
    if (stream !== undefined) this.streams.set(stream, uri);
    if (this.entries.has(uri)) return;
    let resolve = (_value: T) => {};
    const promise = new Promise<T>((done) => (resolve = done));
    this.entries.set(uri, { promise, resolve });
  }

  resolve(uri: string, value: T) {
    this.expect(uri);
    this.entries.get(uri)!.resolve(value);
  }

  find(uri: string, stream?: number): Promise<T> | undefined {
    const known = stream === undefined ? undefined : this.streams.get(stream);
    if (known !== undefined) return this.entries.get(known)!.promise;
    let best: string | undefined;
    let bestLength = -1;
    for (const candidate of this.entries.keys()) {
      let length = 0;
      while (length < uri.length && candidate[length] === uri[length]) length++;
      if (length > bestLength) [best, bestLength] = [candidate, length];
    }
    return best === undefined ? undefined : this.entries.get(best)!.promise;
  }
}

export class CencDecryptor {
  private keys: Record<string, string>;
  private ctr: BlockCipher;
  private cbc: BlockCipher;

  constructor(keys: Record<string, string>, ctr: BlockCipher, cbc: BlockCipher) {
    this.keys = keys;
    this.ctr = ctr;
    this.cbc = cbc;
  }

  // Reads the protection of an init segment and rewrites it as a clear one.
  readInit(data: Uint8Array): Protection | null {
    const top = boxes(data, 0, data.length);
    const moov = top.find((box) => box.type === "moov");
    if (!moov) return null;
    let protection: Protection | null = null;
    for (const box of boxes(data, moov.body, moov.end)) {
      if (box.type === "pssh") rename(data, box, "free");
      if (box.type !== "trak") continue;
      const stsd = find(data, box, "mdia", "minf", "stbl", "stsd");
      if (!stsd) continue;
      for (const entry of boxes(data, stsd.body + 8, stsd.end)) {
        if (entry.type !== "encv" && entry.type !== "enca") continue;
        const fields = entry.body + (entry.type === "encv" ? 78 : 28);
        const sinf = boxes(data, fields, entry.end).find((child) => child.type === "sinf");
        const format = find(data, sinf, "frma");
        const scheme = find(data, sinf, "schm");
        const tenc = find(data, sinf, "schi", "tenc");
        if (!sinf || !format || !scheme || !tenc) throw new Error("Unreadable protection data");
        protection = this.readTenc(
          data,
          tenc,
          String.fromCharCode(...data.subarray(scheme.body + 4, scheme.body + 8))
        );
        rename(data, entry, String.fromCharCode(...data.subarray(format.body, format.body + 4)));
        rename(data, sinf, "free");
      }
    }
    return protection;
  }

  private readTenc(data: Uint8Array, tenc: Box, scheme: string): Protection | null {
    const version = data[tenc.body];
    const pattern = version > 0 ? data[tenc.body + 5] : 0;
    if (!data[tenc.body + 6]) return null;
    const ivSize = data[tenc.body + 7];
    const kid = hex(data.subarray(tenc.body + 8, tenc.body + 24));
    const key = this.keys[kid];
    if (!key) throw new Error(`No ClearKey for key id ${kid}`);
    const constant = tenc.body + 25;
    return {
      scheme,
      key: fromHex(key),
      ivSize,
      constantIv: ivSize ? null : data.slice(constant, constant + data[constant - 1]),
      crypt: pattern >> 4,
      skip: pattern & 15
    };
  }

  async decrypt(data: Uint8Array, protection: Protection) {
    let moof: Box | undefined;
    for (const box of boxes(data, 0, data.length)) {
      if (box.type === "moof") moof = box;
      if (box.type !== "mdat" || !moof) continue;
      for (const traf of boxes(data, moof.body, moof.end)) {
        if (traf.type === "pssh") rename(data, traf, "free");
        if (traf.type === "traf") await this.decryptTrack(data, moof, box, traf, protection);
      }
      moof = undefined;
    }
  }

  private async decryptTrack(
    data: Uint8Array,
    moof: Box,
    mdat: Box,
    traf: Box,
    protection: Protection
  ) {
    const bytes = view(data);
    const children = boxes(data, traf.body, traf.end);
    const senc = children.find((box) => box.type === "senc");
    const tfhd = children.find((box) => box.type === "tfhd");
    if (!tfhd) return;
    // With a constant IV whole samples need no table; a sample group marks the
    // fragments that are exempt.
    const wholeSamples = protection.constantIv && !children.some((box) => box.type === "sbgp");
    if (!senc && !wholeSamples) return;
    const tfhdFlags = bytes.getUint32(tfhd.body) & 0xffffff;
    let field = tfhd.body + 8;
    for (const [flag, size] of [
      [1, 8],
      [2, 4],
      [8, 4]
    ])
      if (tfhdFlags & flag) field += size;
    const defaultSize = tfhdFlags & 16 ? bytes.getUint32(field) : 0;

    const subsampled = senc ? bytes.getUint32(senc.body) & 2 : 0;
    let aux = senc ? senc.body + 8 : 0;
    let position = mdat.body;
    for (const trun of children.filter((box) => box.type === "trun")) {
      const flags = bytes.getUint32(trun.body) & 0xffffff;
      const count = bytes.getUint32(trun.body + 4);
      let entry = trun.body + 8;
      if (flags & 1) {
        position = moof.start + bytes.getInt32(entry);
        entry += 4;
      }
      if (flags & 4) entry += 4;
      for (let sample = 0; sample < count; sample++) {
        if (flags & 0x100) entry += 4;
        const size = flags & 0x200 ? bytes.getUint32(entry) : defaultSize;
        if (flags & 0x200) entry += 4;
        if (flags & 0x400) entry += 4;
        if (flags & 0x800) entry += 4;
        const iv = new Uint8Array(16);
        iv.set(protection.constantIv || data.subarray(aux, aux + protection.ivSize));
        aux += protection.ivSize;
        const ranges: [number, number][] = [];
        if (subsampled) {
          let offset = position;
          const entries = bytes.getUint16(aux);
          aux += 2;
          for (let i = 0; i < entries; i++, aux += 6) {
            offset += bytes.getUint16(aux);
            const length = bytes.getUint32(aux + 2);
            if (length) ranges.push([offset, offset + length]);
            offset += length;
          }
        } else if (size) ranges.push([position, position + size]);
        await this.decryptSample(data, ranges, iv, protection);
        position += size;
      }
    }
    if (senc) rename(data, senc, "free");
  }

  private async decryptSample(
    data: Uint8Array,
    ranges: [number, number][],
    iv: Uint8Array,
    { scheme, key, crypt, skip }: Protection
  ) {
    const pattern = scheme === "cbcs" || scheme === "cens";
    const cipher = scheme === "cbcs" || scheme === "cbc1" ? this.cbc : this.ctr;
    const blocks: [number, number][] = [];
    const run = async () => {
      const size = blocks.reduce((total, [start, end]) => total + end - start, 0);
      if (!size) return;
      const joined = new Uint8Array(size);
      let offset = 0;
      for (const [start, end] of blocks) {
        joined.set(data.subarray(start, end), offset);
        offset += end - start;
      }
      const clear = await cipher(key, iv, joined);
      offset = 0;
      for (const [start, end] of blocks) {
        data.set(clear.subarray(offset, offset + end - start), start);
        offset += end - start;
      }
      blocks.length = 0;
    };
    for (const [start, end] of ranges) {
      if (pattern && crypt) {
        for (let at = start; at + 16 * crypt <= end; at += 16 * (crypt + skip)) {
          blocks.push([at, at + 16 * crypt]);
        }
      } else if (cipher === this.cbc) blocks.push([start, end - ((end - start) % 16)]);
      else blocks.push([start, end]);
      // cbcs restarts its constant IV on every subsample.
      if (scheme === "cbcs") await run();
    }
    await run();
  }
}
