import { fromByteArray } from "base64-js";
import { NuvioEngine } from "nuvio-engine-vega";

type Level = { timeMs: number; rms: number };
type AudioConfig = { codec: string; extradata: Uint8Array | null };
type AudioSample = { time: number; data: Uint8Array };

const MAX_BATCH = 1024;
// Keep the optional meter bounded even for incomplete or non-MP4 appends.
const MAX_PARTIAL_BYTES = 16 * 1024 * 1024;
const MAX_FRAGMENT_SAMPLES = 8192;
const MAX_RING_SAMPLES = 8192;
const MAX_RING_BYTES = 8 * 1024 * 1024;

const DECODER_NAMES: Record<string, string> = {
  aac: "aac",
  ac3: "ac3",
  eac3: "eac3",
  dts: "dts",
  truehd: "truehd",
  mp4a: "aac",
  "ac-3": "ac3",
  "ec-3": "eac3",
  opus: "opus",
  flac: "flac",
  fLaC: "flac",
  mp3: "mp3",
  vorbis: "vorbis",
  dtsc: "dts",
  dtsh: "dts",
  dtsl: "dts",
  dtse: "dts",
  mlpa: "truehd"
};

function decoderName(codec: string): string | null {
  const normalized = String(codec || "").trim();
  if (!normalized) return null;
  const key = normalized.toLowerCase().replace(/^\./, "");
  if (DECODER_NAMES[normalized]) return DECODER_NAMES[normalized];
  if (key.startsWith("mp4a.69") || key.startsWith("mp4a.6b")) return "mp3";
  if (key.startsWith("mp4a")) return "aac";
  if (key.startsWith("ec-3") || key.startsWith("eac3")) return "eac3";
  if (key.startsWith("ac-3") || key.startsWith("ac3")) return "ac3";
  if (key.startsWith("dts")) return "dts";
  if (key.startsWith("mlpa") || key.startsWith("truehd")) return "truehd";
  if (key.startsWith("flac")) return "flac";
  if (key.startsWith("opus")) return "opus";
  if (key.startsWith("mp3")) return "mp3";
  if (key.startsWith("vorbis")) return "vorbis";
  return DECODER_NAMES[normalized] || null;
}

function readU16(bytes: Uint8Array, offset: number) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}
function readU32(bytes: Uint8Array, offset: number) {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}
function readI32(bytes: Uint8Array, offset: number) {
  return readU32(bytes, offset) | 0;
}
function readU64(bytes: Uint8Array, offset: number) {
  return readU32(bytes, offset) * 4294967296 + readU32(bytes, offset + 4);
}
function fourcc(bytes: Uint8Array, offset: number) {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3]
  );
}
function boxHeader(bytes: Uint8Array, offset: number, end: number) {
  if (offset + 8 > end) return null;
  let size = readU32(bytes, offset);
  const type = fourcc(bytes, offset + 4);
  let header = 8;
  if (size === 1) {
    if (offset + 16 > end) return null;
    size = readU64(bytes, offset + 8);
    header = 16;
  } else if (size === 0) {
    size = end - offset;
  }
  if (size < header || offset + size > end) return null;
  return { type, size, header, start: offset, payload: offset + header, end: offset + size };
}

type Box = NonNullable<ReturnType<typeof boxHeader>>;

function childBoxes(bytes: Uint8Array, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    const box = boxHeader(bytes, offset, end);
    if (!box) break;
    if (boxes.length >= 4096) return [];
    boxes.push(box);
    offset += box.size;
  }
  return boxes;
}

function child(bytes: Uint8Array, box: Box, type: string): Box | null {
  return childBoxes(bytes, box.payload, box.end).find((item) => item.type === type) || null;
}

function pathBox(bytes: Uint8Array, box: Box, path: string[]): Box | null {
  let current: Box | null = box;
  for (const type of path) {
    if (!current) return null;
    current = child(bytes, current, type);
  }
  return current;
}

function readDescriptor(bytes: Uint8Array, offset: number, end: number) {
  if (offset + 2 > end) return null;
  const tag = bytes[offset++];
  let size = 0;
  let count = 0;
  while (offset < end && count < 4) {
    const value = bytes[offset++];
    size = (size << 7) | (value & 0x7f);
    count++;
    if (!(value & 0x80)) break;
  }
  if (offset + size > end) return null;
  return { tag, start: offset, end: offset + size };
}

function audioSpecificConfig(bytes: Uint8Array, start: number, end: number) {
  let offset = start;
  while (offset + 2 <= end) {
    const descriptor = readDescriptor(bytes, offset, end);
    if (!descriptor) break;
    if (descriptor.tag === 5) return bytes.slice(descriptor.start, descriptor.end);
    if (descriptor.tag === 3 || descriptor.tag === 4) {
      let content = descriptor.start;
      if (descriptor.tag === 3) {
        if (content + 3 > descriptor.end) return null;
        const flags = bytes[content + 2];
        content += 3;
        if (flags & 0x80) content += 2;
        if (flags & 0x40) {
          if (content >= descriptor.end) return null;
          content += 1 + bytes[content];
        }
        if (flags & 0x20) content += 2;
      } else {
        content += 13;
      }
      const nested = audioSpecificConfig(bytes, content, descriptor.end);
      if (nested) return nested;
    }
    offset = descriptor.end;
  }
  return null;
}

function parseEsds(bytes: Uint8Array, box: Box) {
  return audioSpecificConfig(bytes, box.payload + 4, box.end);
}

function parseInit(
  bytes: Uint8Array,
  moov: Box,
  hint: string
): { config: AudioConfig; timescale: number; trackId: number } | null {
  for (const trak of childBoxes(bytes, moov.payload, moov.end)) {
    if (trak.type !== "trak") continue;
    const mdia = child(bytes, trak, "mdia");
    if (!mdia) continue;
    const hdlr = child(bytes, mdia, "hdlr");
    if (!hdlr || hdlr.payload + 12 > hdlr.end) continue;
    if (fourcc(bytes, hdlr.payload + 8) !== "soun") continue;
    let timescale = 0;
    let trackId = 0;
    const tkhd = child(bytes, trak, "tkhd");
    if (tkhd && tkhd.payload + 4 <= tkhd.end) {
      const version = bytes[tkhd.payload];
      const trackOffset = version === 1 ? 20 : 12;
      if (tkhd.payload + trackOffset + 4 <= tkhd.end)
        trackId = readU32(bytes, tkhd.payload + trackOffset);
    }
    const mdhd = child(bytes, mdia, "mdhd");
    if (mdhd && mdhd.payload + 20 <= mdhd.end) {
      const version = bytes[mdhd.payload];
      timescale =
        version === 1 && mdhd.payload + 24 <= mdhd.end
          ? readU32(bytes, mdhd.payload + 20)
          : readU32(bytes, mdhd.payload + 12);
    }
    const stsd = pathBox(bytes, mdia, ["minf", "stbl", "stsd"]);
    if (!stsd || stsd.payload + 8 > stsd.end) continue;
    const entry = boxHeader(bytes, stsd.payload + 8, stsd.end);
    if (!entry) continue;
    let codec = hint || entry.type;
    if (!DECODER_NAMES[codec] && !decoderName(codec)) codec = entry.type;
    let extradata: Uint8Array | null = null;
    if (entry.payload + 28 <= entry.end) {
      const version = readU16(bytes, entry.payload + 8);
      const extra = version === 1 ? 16 : version === 2 ? 36 : 0;
      let offset = entry.payload + 28 + extra;
      while (offset + 8 <= entry.end) {
        const childBox = boxHeader(bytes, offset, entry.end);
        if (!childBox) break;
        if (childBox.type === "esds") {
          extradata = parseEsds(bytes, childBox);
        } else if (["dac3", "dec3", "dOps", "dfLa", "fLaC"].includes(childBox.type)) {
          extradata = bytes.slice(childBox.payload, childBox.end);
        }
        offset += childBox.size;
      }
    }
    const normalized = decoderName(codec) || decoderName(entry.type) || "";
    if (!normalized) continue;
    return { config: { codec: normalized, extradata }, timescale, trackId };
  }
  return null;
}

type PendingMoof = {
  samples: { offset: number; size: number; time: number }[];
};

export class Fmp4AudioParser {
  private pending = new Uint8Array(0);
  private baseOffset = 0;
  private config: AudioConfig | null = null;
  private timescale = 0;
  private trackId = 0;
  private moofs: PendingMoof[] = [];

  constructor(
    readonly mimeType: string,
    private readonly onConfig: (config: AudioConfig) => void,
    private readonly onSamples: (samples: AudioSample[], config: AudioConfig) => void
  ) {}

  private get codecHint() {
    const match = /codecs?\s*=\s*"([^"]+)"/i.exec(this.mimeType);
    if (!match) return "";
    for (const codec of match[1].split(",").map((item) => item.trim())) {
      const normalized = decoderName(codec);
      if (normalized) return normalized;
    }
    return "";
  }

  push(chunk: Uint8Array) {
    if (!chunk?.byteLength) return;
    let merged = chunk;
    if (this.pending.length) {
      if (this.pending.length + chunk.length > MAX_PARTIAL_BYTES) {
        this.pending = new Uint8Array(0);
        this.moofs = [];
        this.baseOffset = 0;
        return;
      }
      merged = new Uint8Array(this.pending.length + chunk.length);
      merged.set(this.pending);
      merged.set(chunk, this.pending.length);
    }
    this.pending = new Uint8Array(0);
    let offset = 0;
    while (offset + 8 <= merged.length) {
      const box = boxHeader(merged, offset, merged.length);
      if (!box) break;
      this.handleBox(merged, box);
      offset += box.size;
    }
    this.baseOffset += offset;
    if (offset < merged.length) {
      const remaining = merged.length - offset;
      const declared = remaining >= 8 ? readU32(merged, offset) : 0;
      if (
        (declared === 1 && remaining >= 16 && readU64(merged, offset + 8) > MAX_PARTIAL_BYTES) ||
        remaining > MAX_PARTIAL_BYTES ||
        declared > MAX_PARTIAL_BYTES ||
        (declared > 1 && declared < 8)
      ) {
        this.moofs = [];
        this.baseOffset = 0;
        return;
      }
      this.pending = new Uint8Array(merged.subarray(offset));
    }
  }

  private handleBox(bytes: Uint8Array, box: Box) {
    if (box.type === "moov") {
      const parsed = parseInit(bytes, box, this.codecHint);
      if (parsed) {
        this.config = parsed.config;
        if (parsed.timescale > 0) this.timescale = parsed.timescale;
        this.trackId = parsed.trackId;
        this.moofs = [];
        this.onConfig(parsed.config);
      }
      return;
    }
    if (box.type === "moof") {
      this.parseMoof(bytes, box);
      return;
    }
    if (box.type === "mdat") {
      this.emitMdat(bytes, box);
    }
  }

  private parseMoof(bytes: Uint8Array, moof: Box) {
    const moofStart = this.baseOffset + moof.start;
    const parsed: PendingMoof = { samples: [] };
    let runningDataOffset = 0;
    for (const traf of childBoxes(bytes, moof.payload, moof.end)) {
      if (traf.type !== "traf") continue;
      let defaultDuration = 0;
      let defaultSize = 0;
      let baseDecodeTime = 0;
      let trafTrackId = 0;
      const trafChildren = childBoxes(bytes, traf.payload, traf.end);
      for (const box of trafChildren) {
        if (box.type === "tfhd") {
          if (box.payload + 8 > box.end) continue;
          const flags = readU32(bytes, box.payload) & 0xffffff;
          trafTrackId = readU32(bytes, box.payload + 4);
          let pos = box.payload + 8;
          if (flags & 0x01) pos += 8;
          if (flags & 0x02) pos += 4;
          if (flags & 0x08 && pos + 4 <= box.end) {
            defaultDuration = readU32(bytes, pos);
            pos += 4;
          }
          if (flags & 0x10 && pos + 4 <= box.end) {
            defaultSize = readU32(bytes, pos);
            pos += 4;
          }
        } else if (box.type === "tfdt") {
          if (box.payload + 8 > box.end) continue;
          const version = bytes[box.payload];
          baseDecodeTime =
            version === 1 && box.payload + 12 <= box.end
              ? readU64(bytes, box.payload + 4)
              : readU32(bytes, box.payload + 4);
        }
      }
      if (this.trackId && trafTrackId && trafTrackId !== this.trackId) continue;
      let timeUnits = baseDecodeTime;
      for (const box of trafChildren) {
        if (box.type !== "trun" || box.payload + 8 > box.end) continue;
        const flags = readU32(bytes, box.payload) & 0xffffff;
        const count = readU32(bytes, box.payload + 4);
        if (count > MAX_FRAGMENT_SAMPLES - parsed.samples.length) return;
        let pos = box.payload + 8;
        if (flags & 0x01) {
          runningDataOffset = readI32(bytes, pos);
          pos += 4;
        }
        if (flags & 0x04) pos += 4;
        let dataOffset = moofStart + runningDataOffset;
        for (let index = 0; index < count; index++) {
          let duration = defaultDuration;
          let size = defaultSize;
          if (flags & 0x100) {
            if (pos + 4 > box.end) return;
            duration = readU32(bytes, pos);
            pos += 4;
          }
          if (flags & 0x200) {
            if (pos + 4 > box.end) return;
            size = readU32(bytes, pos);
            pos += 4;
          }
          if (flags & 0x400) pos += 4;
          if (flags & 0x800) pos += 4;
          if (pos > box.end) return;
          if (size > 0 && this.timescale > 0) {
            parsed.samples.push({
              offset: dataOffset,
              size,
              time: timeUnits / this.timescale
            });
          }
          dataOffset += size;
          timeUnits += duration || 0;
        }
        runningDataOffset = dataOffset - moofStart;
      }
    }
    if (this.moofs.length >= 4) this.moofs = [];
    if (parsed.samples.length) this.moofs.push(parsed);
  }

  private emitMdat(bytes: Uint8Array, mdat: Box) {
    const moof = this.moofs.shift();
    if (!moof || !this.config) return;
    const payloadStart = this.baseOffset + mdat.start + mdat.header;
    const samples: AudioSample[] = [];
    let total = 0;
    for (const sample of moof.samples) {
      const relative = sample.offset - payloadStart;
      if (relative < 0 || relative + sample.size > mdat.size - mdat.header) continue;
      total += sample.size;
      if (total > MAX_RING_BYTES) return;
      const start = mdat.start + mdat.header + relative;
      samples.push({
        time: sample.time,
        data: new Uint8Array(bytes.subarray(start, start + sample.size))
      });
    }
    if (samples.length) this.onSamples(samples, this.config);
  }
}

type RingEntry = AudioSample & { config: AudioConfig; fed: boolean };

const LOOKAHEAD_SECONDS = 0.35;
const BACKFILL_SECONDS = 8;

export class AdaptiveAudioMeter {
  private ring: RingEntry[] = [];
  private ringBytes = 0;
  private levels: Level[] = [];
  private config: AudioConfig | null = null;
  private enabled = false;
  private failed = false;
  private closed = false;
  private startTime = 0;
  private decoderKey = "";
  private decoderOpen = false;

  constructor(private readonly playbackTime: () => number) {}

  get canMeasure() {
    return !this.failed && !this.closed && Boolean(this.config && decoderName(this.config.codec));
  }

  setConfig(config: AudioConfig) {
    if (this.closed || !config || !decoderName(config.codec)) return;
    if (this.config && this.configKey(this.config) !== this.configKey(config)) {
      this.resetTrack();
    }
    this.config = config;
  }

  private configKey(config: AudioConfig) {
    return (
      decoderName(config.codec) + ":" + (config.extradata ? fromByteArray(config.extradata) : "")
    );
  }

  private closeDecoder() {
    if (this.decoderOpen) NuvioEngine.convertAudio("meter:close", "");
    this.decoderOpen = false;
    this.decoderKey = "";
  }

  private ensureDecoder(config: AudioConfig) {
    const decoder = decoderName(config.codec);
    if (!decoder) {
      this.failed = true;
      return false;
    }
    const key = this.configKey(config);
    if (this.decoderOpen && key === this.decoderKey) return true;
    this.closeDecoder();
    const extra = config.extradata ? fromByteArray(config.extradata) : "";
    if (NuvioEngine.convertAudio("meter:" + decoder, extra) === "!") {
      this.failed = true;
      return false;
    }
    this.decoderOpen = true;
    this.decoderKey = key;
    return true;
  }

  private feed(entry: RingEntry) {
    if (!this.enabled || this.closed || this.failed) return;
    if (!this.ensureDecoder(entry.config)) return;
    const result = NuvioEngine.convertAudio("meter:push", fromByteArray(entry.data));
    if (result === "!") {
      this.failed = true;
      this.closeDecoder();
      return;
    }
    if (result && Number.isFinite(Number(result))) {
      this.levels.push({
        timeMs: Math.max(0, Math.round(entry.time * 1000)),
        rms: Math.max(0, Number(result))
      });
      if (this.levels.length > 36000) this.levels = this.levels.slice(-30000);
    }
  }

  private remember(entry: RingEntry) {
    const last = this.ring[this.ring.length - 1];
    if (!last || last.time <= entry.time) {
      this.ring.push(entry);
    } else {
      // A seek can leave buffered samples ahead of the new position in the ring.
      let low = 0;
      let high = this.ring.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (this.ring[middle].time <= entry.time) low = middle + 1;
        else high = middle;
      }
      this.ring.splice(low, 0, entry);
    }
    this.ringBytes += entry.data.byteLength;
    const cutoff = this.playbackTime() - BACKFILL_SECONDS;
    while (
      this.ring.length &&
      (this.ring[0].time < cutoff ||
        this.ringBytes > MAX_RING_BYTES ||
        this.ring.length > MAX_RING_SAMPLES)
    ) {
      this.ringBytes -= this.ring.shift()!.data.byteLength;
    }
  }

  // Decode only the audio near the playback clock, not everything Shaka buffered.
  tick() {
    if (this.closed || !this.enabled || this.failed) return;
    const cutoff = this.startTime - 0.05;
    const ahead = this.playbackTime() + LOOKAHEAD_SECONDS;
    for (const entry of this.ring) {
      if (entry.time > ahead) break;
      if (entry.fed || entry.time < cutoff) continue;
      entry.fed = true;
      this.feed(entry);
      if (this.failed) return;
    }
  }

  samples(samples: AudioSample[], config: AudioConfig) {
    if (this.closed) return;
    const activeConfig = config || this.config;
    if (!activeConfig) return;
    if (!this.config || this.configKey(this.config) !== this.configKey(activeConfig)) {
      this.setConfig(activeConfig);
    }
    for (const sample of samples) {
      this.remember({ ...sample, config: activeConfig, fed: false });
    }
    this.tick();
  }

  measure(enable: boolean, start = this.playbackTime()) {
    if (this.closed) return;
    if (!enable) {
      this.enabled = false;
      this.levels.length = 0;
      this.closeDecoder();
      return;
    }
    if (this.enabled) return;
    this.enabled = true;
    this.startTime = Number.isFinite(Number(start)) ? Math.max(0, Number(start)) : 0;
    this.levels.length = 0;
    this.closeDecoder();
    const cutoff = this.startTime - 0.05;
    for (const entry of this.ring) {
      if (entry.time >= cutoff) entry.fed = false;
    }
    this.tick();
  }

  resetTrack() {
    this.ring = [];
    this.ringBytes = 0;
    this.levels.length = 0;
    this.failed = false;
    this.closeDecoder();
    this.startTime = this.playbackTime();
  }

  seek(time: number) {
    const next = Number.isFinite(Number(time)) ? Math.max(0, Number(time)) : 0;
    this.startTime = next;
    if (!this.enabled) return;
    this.levels.length = 0;
    this.closeDecoder();
    const cutoff = next - 0.05;
    this.ring = this.ring.filter((entry) => {
      if (entry.time < cutoff) return false;
      entry.fed = false;
      return true;
    });
    this.ringBytes = this.ring.reduce((total, entry) => total + entry.data.byteLength, 0);
    this.tick();
  }

  takeLevels() {
    if (!this.levels.length) return undefined;
    return this.levels.splice(0, MAX_BATCH);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.enabled = false;
    this.closeDecoder();
    this.ring = [];
    this.levels = [];
    this.ringBytes = 0;
  }
}

export interface AdaptiveAudioSink {
  setConfig(config: AudioConfig): void;
  samples(samples: AudioSample[], config: AudioConfig): void;
  setPlaybackTime?(time: () => number): void;
}

const AUDIO_CODEC_PATTERN =
  /(mp4a|ac-3|ec-3|opus|flac|mp3|vorbis|dtsc|dtsh|dtsl|dtse|mlpa|truehd)/i;

function isAudioSourceBufferType(type: string) {
  if (/^audio\//i.test(type)) return true;
  const codecs = /codecs\s*=\s*"([^"]+)"/i.exec(type)?.[1] || "";
  return AUDIO_CODEC_PATTERN.test(codecs);
}

let activeSink: AdaptiveAudioSink | null = null;
let tapInstalled = false;

export function setAdaptiveAudioSink(sink: AdaptiveAudioSink | null) {
  activeSink = sink;
}

export function clearAdaptiveAudioSink(sink: AdaptiveAudioSink) {
  if (activeSink === sink) activeSink = null;
}

export function installAdaptiveAudioTap() {
  if (tapInstalled) return;
  const MediaSourceClass = (globalThis as any).MediaSource;
  if (!MediaSourceClass?.prototype?.addSourceBuffer) return;
  tapInstalled = true;
  const addSourceBuffer = MediaSourceClass.prototype.addSourceBuffer;
  MediaSourceClass.prototype.addSourceBuffer = function (type: string) {
    const sourceBuffer = addSourceBuffer.call(this, type);
    if (typeof type !== "string" || !isAudioSourceBufferType(type) || /webm/i.test(type))
      return sourceBuffer;
    const sink = activeSink;
    if (!sink) return sourceBuffer;
    const parser = new Fmp4AudioParser(
      type,
      (config) => sink.setConfig(config),
      (samples, config) => {
        // Shaka maps each period onto the presentation timeline via MSE.
        const offset = Number(sourceBuffer.timestampOffset);
        if (Number.isFinite(offset) && offset !== 0) {
          for (const sample of samples) sample.time += offset;
        }
        sink.samples(samples, config);
      }
    );
    const append = sourceBuffer.appendBuffer.bind(sourceBuffer);
    sourceBuffer.appendBuffer = function (data: ArrayBuffer | ArrayBufferView) {
      try {
        const bytes =
          data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : ArrayBuffer.isView(data)
              ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
              : null;
        if (bytes) parser.push(bytes);
      } catch {
        // Audio metering must never interfere with playback.
      }
      return append(data);
    };
    return sourceBuffer;
  };
}
