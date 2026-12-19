import { NuvioEngine } from "nuvio-engine-vega";
import { fromByteArray, toByteArray } from "base64-js";
import { missingHevcDecoder, UnsupportedVideoCodec } from "./videoCapabilities";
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
  WEBM
} from "mediabunny";
import { readTimescale, shiftCompositionOffsets } from "./cenc";
import { MediaSource } from "@amazon-devices/react-native-w3cmedia";

// Reads MP4 and Matroska files by range and feeds their compressed samples to the
// native player through Media Source Extensions. Playing the URL directly cannot
// seek Matroska files or list audio tracks on Vega.
const AHEAD = 30;
const BEHIND = 15;
// Vega misplaces frames with negative composition offsets, which streams with
// reordered frames have. They are raised by this many seconds and the buffer
// takes the same amount back.
const REORDER_MARGIN = 0.5;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function request(url: string, headers: Record<string, string>, range: string) {
  return new Promise<XMLHttpRequest>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.responseType = "arraybuffer";
    for (const name of Object.keys(headers)) xhr.setRequestHeader(name, headers[name]);
    xhr.setRequestHeader("Range", range);
    xhr.onreadystatechange = () => {
      // Without range support the server is sending the whole file.
      if (xhr.readyState === 2 && xhr.status !== 206) {
        xhr.abort();
        reject(new Error(`HTTP ${xhr.status}`));
      }
    };
    xhr.onload = () =>
      xhr.status === 206 ? resolve(xhr) : reject(new Error(`HTTP ${xhr.status}`));
    xhr.onerror = () => reject(new Error("Network request failed"));
    xhr.send();
  });
}

class Pump {
  buffer: any = null;
  generation = 0;
  ended = false;
  filled = false;
  constructor(
    readonly owner: FileSource,
    public track: any,
    readonly kind: "video" | "audio"
  ) {}

  get convert() {
    return this.kind === "audio" && this.owner.converted.has(this.track);
  }

  async mime() {
    if (this.convert) return 'audio/mp4; codecs="mp4a.40.2"';
    return `${this.kind}/mp4; codecs="${await this.track.getCodecParameterString()}"`;
  }

  async idle() {
    while (this.buffer.updating) await wait(5);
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
    this.buffer.appendBuffer(data.buffer);
    this.filled = true;
    await this.idle();
  }

  async start(time: number) {
    const generation = ++this.generation;
    this.ended = false;
    if (this.filled) {
      await this.idle();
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
      format: new Mp4OutputFormat({
        fastStart: "fragmented",
        minimumFragmentDuration: 1,
        onFtyp: keep,
        onMoov: (data) => {
          keep(data);
          timescale = readTimescale(data);
        },
        onMoof: (data) => {
          keep(data);
          if (this.kind === "video") {
            shiftCompositionOffsets(pending[pending.length - 1], REORDER_MARGIN * timescale);
          }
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
    const config = await this.track.getDecoderConfig();
    const meta = {
      decoderConfig: this.convert
        ? {
            codec: "mp4a.40.2",
            sampleRate: 48000,
            numberOfChannels: 2,
            description: new Uint8Array([0x11, 0x90])
          }
        : config
    };
    const sink = new EncodedPacketSink(this.track);
    const first = (await sink.getKeyPacket(time)) || (await sink.getFirstKeyPacket());
    if (!first || generation !== this.generation) return;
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
      if (NuvioEngine.convertAudio(this.track.codec, fromByteArray(extra)) === "!") {
        throw new Error("Cannot initialize audio converter");
      }
    }
    let trimmed = 0;
    for await (const packet of sink.packets(first)) {
      if (generation !== this.generation) return void output.cancel();
      if (this.convert) await convert(packet.data);
      else await source.add(packet, meta);
      if (pending.length) {
        const parts = pending;
        pending = [];
        await this.append(parts, generation);
      }
      while (
        generation === this.generation &&
        packet.timestamp > this.owner.video.currentTime + AHEAD &&
        packet.timestamp > time + AHEAD
      )
        await wait(250);
      const old = this.owner.video.currentTime - BEHIND;
      if (generation === this.generation && old > trimmed + 10) {
        trimmed = old;
        await this.idle();
        this.buffer.remove(0, old);
        await this.idle();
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
  media: any;
  pumps: Pump[] = [];
  converted = new Set<any>();
  audioTracks: { track: any; codec: string; playable: boolean }[] = [];
  onError: (error: unknown) => void = () => {};
  constructor(
    readonly video: any,
    private url: string,
    readonly headers: Record<string, string> = {}
  ) {}

  async open(wantedAudio: number, startAt: number) {
    const { headers } = this;
    this.input = new Input({
      formats: [MATROSKA, WEBM, MP4, QTFF],
      source: new CustomSource({
        getSize: async () => {
          const xhr = await request(this.url, headers, "bytes=0-0");
          // Skip the add-on redirect on every later read.
          this.url = xhr.responseURL || this.url;
          const size = Number(xhr.getResponseHeader("content-range")?.split("/")[1]);
          if (!size) throw new Error("Source size unavailable");
          return size;
        },
        read: async (start, end) =>
          new Uint8Array((await request(this.url, headers, `bytes=${start}-${end - 1}`)).response),
        maxCacheSize: 32 * 1024 * 1024,
        prefetchProfile: "network"
      })
    });
    const videoTrack = await this.input.getPrimaryVideoTrack();
    if (videoTrack?.codec === "hevc" && missingHevcDecoder()) {
      throw new UnsupportedVideoCodec(
        "HEVC is unavailable on this device. Choose an H.264 source."
      );
    }
    for (const track of await this.input.getAudioTracks()) {
      const codec = (await track.getCodecParameterString()) || track.codec || "";
      const playable =
        Boolean(codec) && MediaSource.isTypeSupported(`audio/mp4; codecs="${codec}"`);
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
    const duration = await this.input.computeDuration();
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
      pump.buffer = this.media.addSourceBuffer(await pump.mime());
      if (pump.kind === "video") pump.buffer.timestampOffset = -REORDER_MARGIN;
    }
    this.media.duration = duration;
    await Promise.all(this.pumps.map((pump) => pump.start(startAt)));
    if (startAt > 0) this.video.currentTime = startAt;
    return audioIndex;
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

  async seek(time: number) {
    await Promise.all(this.pumps.map((pump) => pump.start(time)));
    this.video.currentTime = time;
  }

  finish() {
    if (this.pumps.every((pump) => pump.ended) && this.media.readyState === "open")
      this.media.endOfStream();
  }

  close() {
    for (const pump of this.pumps) pump.generation++;
    if (this.pumps.some((pump) => pump.convert)) NuvioEngine.convertAudio("close", "");
    this.input?.dispose();
  }
}
