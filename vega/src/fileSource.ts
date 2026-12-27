import { replaceSequenceHeader } from "./videoCrop";
import { NuvioEngine } from "nuvio-engine-vega";
import { fromByteArray, toByteArray } from "base64-js";
import {
  audioSupported,
  maxDecoderWidth,
  missingHevcDecoder,
  UnsupportedVideoCodec
} from "./videoCapabilities";
import {
  CustomSource,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  NullTarget,
  Output,
  QTFF,
  WEBM,
  WebMOutputFormat
} from "mediabunny";
import { readTimescale, shiftCompositionOffsets } from "./cenc";
import { readOnlyVideoCues } from "./matroskaCues";
import { prepareSampleTable } from "./mp4SampleTable";
import { MediaSource } from "@amazon-devices/react-native-w3cmedia";

// Reads MP4 and Matroska files by range and feeds their compressed samples to the
// native player through Media Source Extensions. Playing the URL directly cannot
// seek Matroska files or list audio tracks on Vega.
const AHEAD = 30;
const BEHIND = 15;
// Vega refuses media past a quota it does not publish (about 100 MB on the
// simulator) and closes apps above about 420 MB. Each track stays under this
// size, or under the quota once it is met, down to these few seconds.
const MAX_BYTES = 48 * 1024 * 1024;
const MIN_AHEAD = 3;
const MIN_BEHIND = 2;
// Extra bytes per read while the video is waiting for data.
const WAITING_READ_BYTES = 6 * 1024 * 1024;
// Every request waits for the server first, so a long read is split into a few
// at the same time.
const PART_BYTES = 1.5 * 1024 * 1024;
const MAX_CONNECTIONS = 4;
const FIRST_READ_BYTES = 512 * 1024;
const TAIL_BYTES = 4 * 1024 * 1024;

class CancelledRead extends Error {}
// How far the video may be read ahead of the audio.
const MAX_LEAD = 5;
// Vega misplaces frames with negative composition offsets, which streams with
// reordered frames have. They are raised by this many seconds and the buffer
// takes the same amount back.
const REORDER_MARGIN = 0.5;
// Longest stretch of work before the remote and the interface get a turn.
const SLICE_MS = 12;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function request(
  url: string,
  headers: Record<string, string>,
  range: string,
  active?: Set<() => void>
) {
  return new Promise<XMLHttpRequest>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.responseType = "arraybuffer";
    for (const name of Object.keys(headers)) xhr.setRequestHeader(name, headers[name]);
    xhr.setRequestHeader("Range", range);
    xhr.onreadystatechange = () => {
      const { readyState, status } = xhr;
      // Vega also reports the headers of every redirect it follows.
      if (readyState !== 2 || status === 206 || (status >= 300 && status < 400)) return;
      // Without range support the server is sending the whole file.
      xhr.abort();
      reject(new Error(`HTTP ${status}`));
    };
    const cancel = () => {
      xhr.abort();
      reject(new CancelledRead("Read cancelled"));
    };
    xhr.onload = () =>
      xhr.status === 206 ? resolve(xhr) : reject(new Error(`HTTP ${xhr.status}`));
    xhr.onerror = () => reject(new Error("Network request failed"));
    xhr.onloadend = () => active?.delete(cancel);
    active?.add(cancel);
    xhr.send();
  });
}

class Pump {
  buffer: any = null;
  type = "";
  generation = 0;
  ended = false;
  filled = false;
  // Appended media by start time: how much is buffered and where it can be cut.
  chunks: { start: number; size: number; key: boolean }[] = [];
  position = 0;
  limit = MAX_BYTES;
  constructor(
    readonly owner: FileSource,
    public track: any,
    readonly kind: "video" | "audio"
  ) {}

  get convert() {
    return this.kind === "audio" && this.owner.converted.has(this.track);
  }

  // The simulator advertises VP9 in MP4 but stalls on its first sample.
  // Feed VP9 as WebM when available, without transcoding or shifting MP4 timestamps.
  webm = false;

  async mime() {
    if (this.convert) return 'audio/mp4; codecs="mp4a.40.2"';
    const codec = await this.track.getCodecParameterString();
    const webmType = `video/webm; codecs="${codec}"`;
    this.webm =
      this.kind === "video" && this.track.codec === "vp9" && MediaSource.isTypeSupported(webmType);
    return this.webm ? webmType : `${this.kind}/mp4; codecs="${codec}"`;
  }

  // A closed player is being released: its buffers must not be asked again.
  async idle(generation = this.generation) {
    while (generation === this.generation && this.buffer.updating) await wait(5);
  }

  async append(parts: Uint8Array[], generation: number) {
    const size = parts.reduce((total, part) => total + part.length, 0);
    const data = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      data.set(part, offset);
      offset += part.length;
    }
    await this.idle();
    if (generation !== this.generation) return;
    while (!this.accepts(data)) {
      await this.makeRoom(generation);
      if (generation !== this.generation) return;
    }
    this.filled = true;
    await this.idle();
    return size;
  }

  get held() {
    return this.chunks.reduce((total, { size }) => total + size, 0);
  }

  get full() {
    return this.held >= this.limit;
  }

  // Seconds that can play from here. The latest group of pictures may still be
  // on its way to the buffer.
  ahead(now: number) {
    const { buffered } = this.buffer;
    return buffered.length ? buffered.end(buffered.length - 1) - now : 0;
  }

  holds(time: number) {
    const { buffered } = this.buffer;
    for (let i = 0; i < buffered.length; i += 1) {
      if (buffered.start(i) <= time && buffered.end(i) > time + 1) return true;
    }
    return false;
  }

  accepts(data: Uint8Array) {
    try {
      this.buffer.appendBuffer(data.buffer);
      return true;
    } catch (error) {
      if ((error as any)?.name !== "QuotaExceededError" || !this.chunks.length) throw error;
      return false;
    }
  }

  async makeRoom(generation: number) {
    this.limit = Math.min(this.limit, this.held);
    await this.trim(generation);
    if (generation !== this.generation) return;
    if (this.ahead(this.owner.video.currentTime) < 0.2) {
      // Everything has played and the next media starts with a key frame.
      this.buffer.remove(0, Infinity);
      this.chunks = [];
      await this.idle();
    } else await wait(250);
  }

  // Removing media also drops everything up to the next key frame, so cut just
  // before one that has already been played.
  async trim(generation: number) {
    if (generation !== this.generation) return;
    const { currentTime } = this.owner.video;
    const limit = currentTime - (this.full ? MIN_BEHIND : BEHIND);
    let cut = 0;
    this.chunks.forEach(({ start, key }, index) => {
      if (key && start <= limit && start > this.chunks[0].start) cut = index;
    });
    if (!cut || (!this.full && this.chunks[cut].start < this.chunks[0].start + 10)) return;
    await this.idle();
    if (generation !== this.generation) return;
    this.buffer.remove(0, this.chunks[cut].start - 0.01);
    this.chunks.splice(0, cut);
    await this.idle();
  }

  mustWait(timestamp: number, time: number) {
    // The audio of an interleaved file sits next to its video: reading further
    // would download the same bytes twice.
    const lead = this.owner.pumps.find((pump) => pump.kind === "video");
    if (this.kind === "audio" && lead && !lead.ended && timestamp > lead.position + 1) return true;
    // A new audio track starts again from the current position: let it catch up
    // instead of sharing the connection with video that is not needed yet.
    const sound = this.owner.pumps.find((pump) => pump.kind === "audio");
    if (this.kind === "video" && sound && !sound.ended && timestamp > sound.position + MAX_LEAD) {
      return true;
    }
    const now = Math.max(this.owner.video.currentTime, time);
    if (timestamp > now + AHEAD) return true;
    return this.full && this.ahead(now) > MIN_AHEAD;
  }

  async start(time: number) {
    const generation = ++this.generation;
    this.ended = false;
    this.position = time;
    this.chunks = [];
    if (this.filled) {
      await this.idle();
      if (generation !== this.generation) return;
      this.buffer.remove(0, Infinity);
      await this.idle();
    }
    void this.run(time, generation).catch((error) => {
      if (generation === this.generation) this.owner.onError(error);
    });
  }

  async run(time: number, generation: number) {
    let pending: Uint8Array[] = [];
    let timescale = 0;
    const keep = (data: Uint8Array) => {
      pending.push(data.slice());
    };
    const output = new Output({
      format: this.webm
        ? new WebMOutputFormat({
            appendOnly: true,
            onEbmlHeader: keep,
            onSegmentHeader: keep,
            onCluster: keep
          })
        : new Mp4OutputFormat({
            fastStart: "fragmented",
            minimumFragmentDuration: 1,
            onFtyp: keep,
            onMoov: (data) => {
              keep(data);
              timescale = readTimescale(data);
            },
            onMoof: (data) => {
              if (this.kind !== "video") return keep(data);
              keep(shiftCompositionOffsets(data, REORDER_MARGIN * timescale));
            },
            onMdat: keep
          }),
      target: new NullTarget()
    });
    const codec = this.convert ? "aac" : this.track.codec;
    const source: any =
      this.kind === "video"
        ? new EncodedVideoPacketSource(codec)
        : new EncodedAudioPacketSource(codec);
    if (this.kind === "video") output.addVideoTrack(source);
    else output.addAudioTrack(source);
    await output.start();
    const config =
      this.kind === "video" && this.owner.cropped
        ? this.owner.cropped
        : await this.track.getDecoderConfig();
    const surround =
      this.convert && config?.numberOfChannels >= 6 && audioSupported("aac", 6) === true;
    const meta = {
      decoderConfig: this.convert
        ? {
            codec: "mp4a.40.2",
            sampleRate: 48000,
            numberOfChannels: surround ? 6 : 2,
            description: new Uint8Array([0x11, surround ? 0xb0 : 0x90])
          }
        : config
    };
    const sink = new EncodedPacketSink(this.track);
    const first = (await sink.getKeyPacket(time)) || (await sink.getFirstKeyPacket());
    if (generation !== this.generation) return;
    if (!first) {
      // Nothing to play in this track: the other one must not wait for it.
      this.ended = true;
      return this.owner.finish();
    }
    let nextTime = first.timestamp;
    const convert = async (data: Uint8Array) => {
      const encoded = NuvioEngine.convertAudio("push", fromByteArray(data));
      if (encoded === "!") throw new Error("Audio conversion failed");
      if (!encoded) return;
      for (const bytes of encoded.split(",")) {
        if (generation !== this.generation) return;
        const duration = 1024 / 48000;
        await source.add(new EncodedPacket(toByteArray(bytes), "key", nextTime, duration), meta);
        nextTime += duration;
      }
    };
    if (this.convert) {
      const extra = new Uint8Array(config?.description || 0);
      if (
        NuvioEngine.convertAudio(
          (surround ? "5.1:" : "") + this.track.codec,
          fromByteArray(extra)
        ) === "!"
      ) {
        throw new Error("Cannot initialize audio converter");
      }
    }
    let chunk = { start: first.timestamp, key: true };
    let slice = Date.now();
    for await (const packet of sink.packets(first)) {
      if (Date.now() - slice > SLICE_MS) {
        await wait(0);
        slice = Date.now();
      }
      if (generation !== this.generation) return void output.cancel();
      if (this.convert) await convert(packet.data);
      else await source.add(packet, meta);
      if (pending.length) {
        const parts = pending;
        pending = [];
        const size = await this.append(parts, generation);
        if (size === undefined || generation !== this.generation) return void output.cancel();
        this.chunks.push({ ...chunk, size });
        chunk = { start: packet.timestamp, key: packet.type === "key" };
      }
      this.position = packet.timestamp;
      await this.trim(generation);
      while (generation === this.generation && this.mustWait(packet.timestamp, time)) {
        await wait(250);
        await this.trim(generation);
      }
    }
    if (generation !== this.generation) return;
    if (this.convert) await convert(new Uint8Array());
    if (generation !== this.generation) return void output.cancel();
    await output.finalize();
    if (pending.length) await this.append(pending, generation);
    this.ended = true;
    this.owner.finish();
  }
}

export class FileSource {
  input!: Input;
  width = 0;
  height = 0;
  cropped: any = null;
  canZoom = false;

  private async prepareVideo(track: any, zoom: number) {
    this.width = await track.getDisplayWidth();
    this.height = await track.getDisplayHeight();
    this.canZoom = track.codec === "avc" || track.codec === "hevc";
    if (!this.canZoom || zoom === 100) return;
    const config = await track.getDecoderConfig();
    if (!config?.description) return;
    const bytes = new Uint8Array(config.description);
    const result = NuvioEngine.cropVideo(
      track.codec,
      fromByteArray(bytes),
      config.codedWidth,
      config.codedHeight,
      zoom
    );
    if (!result) return;
    const [w, h, data] = result.split(",");
    const description = replaceSequenceHeader(bytes, toByteArray(data), track.codec === "hevc");
    if (!description) return;
    this.cropped = {
      ...config,
      description,
      codedWidth: Number(w),
      codedHeight: Number(h),
      displayAspectWidth: this.width,
      displayAspectHeight: this.height
    };
  }

  media: any;
  closed = false;
  // The player still looks ready until it is told to jump.
  private jumping = false;
  private reads = new Set<() => void>();
  private first: Promise<XMLHttpRequest> | null = null;
  private beginning: Uint8Array | null = null;
  private connections = MAX_CONNECTIONS;
  tooWide = false;
  pumps: Pump[] = [];
  converted = new Set<any>();
  audioTracks: { track: any; codec: string; playable: boolean }[] = [];
  onError: (error: unknown) => void = () => {};
  constructor(
    readonly video: any,
    private url: string,
    readonly headers: Record<string, string> = {}
  ) {}

  async open(wantedAudio: number, start: () => number, zoom = 100) {
    const { headers } = this;
    const source = new CustomSource({
      getSize: async () => {
        const xhr = await this.begin();
        this.beginning = new Uint8Array(xhr.response);
        // Skip the add-on redirect on every later read.
        this.url = xhr.responseURL || this.url;
        const size = Number(xhr.getResponseHeader("content-range")?.split("/")[1]);
        if (!size) throw new Error("Source size unavailable");
        return size;
      },
      read: (start, end) => this.load(start, end),
      // Reading ahead can fail or be cancelled: the data is asked again when it is needed.
      handleUnhandledError: () => {},
      maxCacheSize: 16 * 1024 * 1024,
      prefetchProfile: "network"
    });
    this.planReads(source);
    this.input = new Input({ formats: [MATROSKA, WEBM, MP4, QTFF], source });
    readOnlyVideoCues(await (this.input as any)._getDemuxer?.());
    const videoTrack = await this.input.getPrimaryVideoTrack();
    if (videoTrack?.codec === "hevc" && missingHevcDecoder()) {
      throw new UnsupportedVideoCodec(
        "HEVC is unavailable on this device. Choose an H.264 source."
      );
    }
    // Only explains a failure: some devices play more than their decoder declares.
    if (videoTrack) {
      this.tooWide = (await videoTrack.getDisplayWidth()) > maxDecoderWidth(videoTrack.codec);
    }
    if (videoTrack) await this.prepareVideo(videoTrack, zoom);
    for (const track of await this.input.getAudioTracks()) {
      const codec = (await track.getCodecParameterString()) || track.codec || "";
      const playable =
        (!(track.codec === "ac3" || track.codec === "eac3") ||
          audioSupported(track.codec) !== false) &&
        Boolean(codec) &&
        MediaSource.isTypeSupported(`audio/mp4; codecs="${codec}"`);
      if (
        (["dts", "truehd"].includes(track.codec || "") ||
          (!playable && ["flac", "ac3", "eac3"].includes(track.codec || ""))) &&
        MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"')
      ) {
        this.converted.add(track);
      }
      this.audioTracks.push({ track, codec, playable: playable || this.converted.has(track) });
    }
    const audioIndex = this.canPlayAudio(wantedAudio)
      ? wantedAudio
      : this.audioTracks.findIndex((entry) => entry.playable);
    if (audioIndex < 0 && this.audioTracks.length) throw new Error("No supported audio track");
    const selected = [videoTrack, this.audioTracks[audioIndex]?.track].filter(Boolean);
    for (const track of selected) await this.prepare(track);
    if (this.closed) throw new Error("Closed while opening");
    // Computing it reads the end of the file, several megabytes before playback.
    const duration =
      (await this.input.getDurationFromMetadata(selected)) || (await this.input.computeDuration());
    if (videoTrack) this.pumps.push(new Pump(this, videoTrack, "video"));
    if (audioIndex >= 0)
      this.pumps.push(new Pump(this, this.audioTracks[audioIndex].track, "audio"));
    this.media = new MediaSource();
    const opened = new Promise<void>((resolve) =>
      this.media.addEventListener("sourceopen", () => resolve())
    );
    this.video.srcObject = this.media;
    if (this.media.readyState !== "open") await opened;
    for (const pump of this.pumps) {
      pump.type = await pump.mime();
      pump.buffer = this.media.addSourceBuffer(pump.type);
      if (pump.kind === "video" && !pump.webm) pump.buffer.timestampOffset = -REORDER_MARGIN;
    }
    this.media.duration = duration;
    const startAt = start();
    await Promise.all(this.pumps.map((pump) => pump.start(startAt)));
    if (startAt > 0) this.video.currentTime = startAt;
    return audioIndex;
  }

  // The size and the beginning, always the first thing needed. The session asks
  // for them while the player is still being prepared.
  begin() {
    this.first ??= request(this.url, this.headers, `bytes=0-${FIRST_READ_BYTES - 1}`, this.reads);
    // A failure is reported when the file is opened.
    this.first.catch(() => {});
    return this.first;
  }

  private async load(start: number, end: number): Promise<Uint8Array> {
    if (this.beginning && end <= this.beginning.length) return this.beginning.slice(start, end);
    const part = async (from: number, to: number) =>
      new Uint8Array(
        (await request(this.url, this.headers, `bytes=${from}-${to - 1}`, this.reads)).response
      );
    const count = Math.min(this.connections, Math.ceil((end - start) / PART_BYTES));
    if (count <= 1) return part(start, end);
    const size = Math.ceil((end - start) / count);
    try {
      const starts = Array.from({ length: count }, (_, index) => start + index * size);
      const parts = await Promise.all(starts.map((from) => part(from, Math.min(end, from + size))));
      const bytes = new Uint8Array(end - start);
      parts.forEach((data, index) => bytes.set(data, index * size));
      return bytes;
    } catch (error) {
      if (error instanceof CancelledRead) throw error;
      // Some hosts refuse more than one connection.
      this.connections = 1;
      return part(start, end);
    }
  }

  // Reading ahead normally grows step by step. A video that waits to start needs
  // a known amount at once, and the index at the end of the file all of it.
  private planReads(source: any) {
    const orchestrator = source._orchestrator;
    const profile = orchestrator?.options?.prefetchProfile;
    if (typeof profile !== "function") return;
    orchestrator.options.prefetchProfile = (start: number, end: number, workers: unknown[]) => {
      const range = profile(start, end, workers);
      const left = (orchestrator.fileSize ?? Infinity) - end;
      if (left < TAIL_BYTES) return { start: range.start, end: end + left };
      if (!this.media || (this.video.readyState >= 3 && !this.jumping)) return range;
      return { start: range.start, end: end + WAITING_READ_BYTES };
    };
  }

  private async prepare(track: any) {
    let slice = Date.now();
    await prepareSampleTable(track, async () => {
      if (Date.now() - slice > SLICE_MS) {
        await wait(0);
        slice = Date.now();
      }
      return !this.closed;
    });
  }

  // Opening the file again would detach the media from the player, and Vega holds
  // the interface until the old pipeline has started. Only the audio is replaced.
  async selectAudio(index: number, time: number) {
    const pump = this.pumps.find(({ kind }) => kind === "audio");
    if (!pump) return false;
    pump.generation++;
    if (pump.convert) NuvioEngine.convertAudio("close", "");
    pump.track = this.audioTracks[index].track;
    await this.prepare(pump.track);
    const type = await pump.mime();
    await pump.idle();
    if (this.closed) return false;
    if (type !== pump.type) {
      try {
        pump.buffer.changeType(type);
      } catch {
        return false;
      }
      pump.type = type;
    }
    // The video stays buffered: only the audio is read again. Setting the
    // position drops the old audio that the platform has already queued.
    if (this.sampling) this.measure(true, time);
    await pump.start(time);
    this.video.currentTime = time;
    return true;
  }

  canPlayAudio(index: number) {
    return Boolean(this.audioTracks[index]?.playable);
  }

  describeAudio(selected: number) {
    return this.audioTracks.map(({ track, codec }, index) => ({
      label: track.name || "",
      language: track.languageCode === "und" ? "" : track.languageCode,
      codec,
      enabled: index === selected
    }));
  }

  private sampling = false;
  private meterGeneration = 0;
  private levels: { timeMs: number; rms: number }[] = [];
  private meterFailed = false;

  get canMeasure() {
    const track = this.pumps.find((p) => p.kind === "audio")?.track;
    return (
      !this.meterFailed &&
      ["aac", "dts", "truehd", "flac", "ac3", "eac3", "mp3", "opus", "vorbis"].includes(
        track?.codec
      )
    );
  }

  takeLevels() {
    if (!this.levels.length) return undefined;
    return this.levels.splice(0, 32);
  }

  measure(enable: boolean, start = this.video.currentTime || 0) {
    const generation = ++this.meterGeneration;
    this.levels.length = 0;
    if (this.sampling) NuvioEngine.convertAudio("meter:close", "");
    this.sampling = enable && this.canMeasure;
    if (!this.sampling) return;
    this.readLevels(start, generation).catch(() => {
      if (generation !== this.meterGeneration) return;
      this.meterFailed = true;
      this.measure(false);
    });
  }

  // Read only the selected audio track from the shared input cache. Stay near
  // the playback clock instead of running 30 seconds ahead with the MSE pump.
  private async readLevels(start: number, generation: number) {
    const track = this.pumps.find((p) => p.kind === "audio")!.track;
    const sink = new EncodedPacketSink(track);
    const first = (await sink.getKeyPacket(start)) || (await sink.getFirstKeyPacket());
    const config = await track.getDecoderConfig();
    if (!first || generation !== this.meterGeneration) return;
    const extra = fromByteArray(new Uint8Array(config?.description || 0));
    if (NuvioEngine.convertAudio("meter:" + track.codec, extra) === "!")
      throw Error("Unsupported audio meter");
    for await (const packet of sink.packets(first)) {
      while (
        generation === this.meterGeneration &&
        (this.video.paused || packet.timestamp > this.video.currentTime + 0.1)
      )
        await wait(60);
      if (generation !== this.meterGeneration) return;
      const result = NuvioEngine.convertAudio("meter:push", fromByteArray(packet.data));
      if (result === "!") throw Error("Cannot decode audio levels");
      if (result && packet.timestamp >= start && Number.isFinite(Number(result))) {
        this.levels.push({ timeMs: Math.round(packet.timestamp * 1000), rms: Number(result) });
      }
    }
  }

  async seek(time: number) {
    // Already here: a short jump needs no download.
    if (this.pumps.every((pump) => pump.holds(time))) {
      if (this.sampling) this.measure(true, time);
      this.video.currentTime = time;
      return;
    }
    this.jumping = true;
    // Megabytes still on their way for the old position would delay the new one.
    for (const pump of this.pumps) pump.generation++;
    this.meterGeneration++;
    for (const cancel of [...this.reads]) cancel();
    if (this.sampling) this.measure(true, time);
    await Promise.all(this.pumps.map((pump) => pump.start(time)));
    this.video.currentTime = time;
    this.jumping = false;
  }

  finish() {
    if (this.pumps.every((pump) => pump.ended) && this.media.readyState === "open")
      this.media.endOfStream();
  }

  close() {
    this.closed = true;
    this.measure(false);
    for (const pump of this.pumps) pump.generation++;
    if (this.pumps.some((pump) => pump.convert)) NuvioEngine.convertAudio("close", "");
    this.input?.dispose();
    for (const cancel of [...this.reads]) cancel();
  }
}
