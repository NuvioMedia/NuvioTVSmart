import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

globalThis.__engineStub = { calls: [], level: "0.25", fail: false };
const { outputFiles } = await build({
  entryPoints: [new URL("adaptiveAudioMeter.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "esm",
  plugins: [
    {
      name: "native",
      setup(builder) {
        builder.onResolve({ filter: /^nuvio-engine-vega$/ }, () => ({
          path: "nuvio-engine-vega",
          namespace: "stub"
        }));
        builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: `export const NuvioEngine = {
            convertAudio(operation, data) {
              globalThis.__engineStub.calls.push([operation, data]);
              if (globalThis.__engineStub.fail) return "!";
              return operation.endsWith(":push") ? globalThis.__engineStub.level : "";
            }
          };`
        }));
      }
    }
  ]
});
const {
  AdaptiveAudioMeter,
  Fmp4AudioParser,
  clearAdaptiveAudioSink,
  installAdaptiveAudioTap,
  setAdaptiveAudioSink
} = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64")
);

function u16(value) {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16BE(value >>> 0);
  return bytes;
}
function u32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value >>> 0);
  return bytes;
}
function box(type, ...parts) {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type), body]);
}
function descriptor(tag, ...parts) {
  const body = Buffer.concat(parts);
  assert.ok(body.length < 128);
  return Buffer.concat([Buffer.from([tag, body.length]), body]);
}
function track(trackId, handler, sampleEntry) {
  const tkhd = box("tkhd", Buffer.concat([u32(0), u32(0), u32(0), u32(trackId)]));
  const mdhd = box("mdhd", Buffer.concat([u32(0), u32(0), u32(0), u32(48000), u32(0)]));
  const hdlr = box("hdlr", Buffer.concat([u32(0), u32(0), Buffer.from(handler), Buffer.alloc(8)]));
  const stsd = box("stsd", u32(0), u32(1), sampleEntry);
  const stbl = box("stbl", stsd);
  const minf = box("minf", stbl);
  const mdia = box("mdia", mdhd, hdlr, minf);
  return box("trak", tkhd, mdia);
}
function audioEntry(config = [0x11, 0x90], type = "mp4a", extraBox = null) {
  const fields = Buffer.alloc(28);
  fields.writeUInt16BE(1, 6);
  fields.writeUInt16BE(2, 16);
  fields.writeUInt16BE(16, 18);
  fields.writeUInt32BE(48000 * 65536, 24);
  if (extraBox) return box(type, fields, extraBox);
  const tag5 = descriptor(5, Buffer.from(config));
  const tag4 = descriptor(4, Buffer.from([0x40, 0x15]), Buffer.alloc(3), u32(0), u32(0), tag5);
  const tag3 = descriptor(3, u16(1), Buffer.from([0]), tag4);
  const esds = box("esds", u32(0), tag3);
  return box(type, fields, esds);
}
function videoEntry() {
  return box("avc1", Buffer.alloc(78));
}
function initSegment({ muxed = false } = {}) {
  const traks = [];
  if (muxed) traks.push(track(1, "vide", videoEntry()));
  traks.push(track(muxed ? 2 : 1, "soun", audioEntry()));
  return box("ftyp", Buffer.from("isom"), u32(0), Buffer.from("isommp42")).length
    ? Buffer.concat([
        box("ftyp", Buffer.from("isom"), u32(0), Buffer.from("isommp42")),
        box("moov", ...traks)
      ])
    : null;
}
function traf(trackId, baseDecodeTime, samples, dataOffset) {
  const tfhd = box("tfhd", u32(0x020000), u32(trackId));
  const tfdt = box("tfdt", u32(0), u32(baseDecodeTime));
  const entries = samples.flatMap((sample) => [u32(sample.duration), u32(sample.data.length)]);
  const trun = box(
    "trun",
    u32(0x000000 | 0x000001 | 0x000100 | 0x000200),
    u32(samples.length),
    u32(dataOffset),
    ...entries
  );
  return box("traf", tfhd, tfdt, trun);
}
function mediaSegment(trackOneSamples, trackTwoSamples = null) {
  const offsetForOne = 0;
  const buildMoof = (offsetOne, offsetTwo) => {
    const parts = [traf(1, 0, trackOneSamples, offsetOne)];
    if (trackTwoSamples) parts.push(traf(2, 0, trackTwoSamples, offsetTwo));
    return box("moof", ...parts);
  };
  const probe = buildMoof(0, 0);
  const offsetOne = probe.length + 8;
  const offsetTwo = offsetOne + trackOneSamples.reduce((sum, s) => sum + s.data.length, 0);
  const moof = buildMoof(offsetOne, offsetTwo);
  const payload = Buffer.concat([
    ...trackOneSamples.map((s) => s.data),
    ...(trackTwoSamples || []).map((s) => s.data)
  ]);
  return Buffer.concat([moof, box("mdat", payload)]);
}

test("fMP4 parser reads AAC configuration and audio samples from muxed fragments", () => {
  const configs = [];
  const batches = [];
  const parser = new Fmp4AudioParser(
    'video/mp4; codecs="mp4a.40.2"',
    (config) => configs.push(config),
    (samples) => batches.push(samples)
  );
  const init = initSegment({ muxed: true });
  const videoSamples = [{ duration: 1000, data: Buffer.from("video-data") }];
  const audioSamples = [
    { duration: 1024, data: Buffer.from("audio-one") },
    { duration: 1024, data: Buffer.from("audio-two") }
  ];
  const media = mediaSegment(videoSamples, audioSamples);
  for (let offset = 0; offset < init.length; offset += 5)
    parser.push(new Uint8Array(init.subarray(offset, offset + 5)));
  for (let offset = 0; offset < media.length; offset += 13)
    parser.push(new Uint8Array(media.subarray(offset, offset + 13)));
  assert.equal(configs.length, 1);
  assert.equal(configs[0].codec, "aac");
  assert.deepEqual([...configs[0].extradata], [0x11, 0x90]);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].length, 2);
  assert.deepEqual(
    batches[0].map((sample) => Buffer.from(sample.data).toString()),
    ["audio-one", "audio-two"]
  );
  assert.equal(batches[0][0].time, 0);
  assert.ok(Math.abs(batches[0][1].time - 1024 / 48000) < 1e-9);
});

test("fMP4 parser reads AC-3 and E-AC-3 configuration boxes", () => {
  const parse = (mime, type, child) => {
    const configs = [];
    const parser = new Fmp4AudioParser(
      mime,
      (config) => configs.push(config),
      () => {}
    );
    const init = Buffer.concat([
      box("ftyp", Buffer.from("isom"), u32(0), Buffer.from("isommp42")),
      box("moov", track(1, "soun", audioEntry([], type, child)))
    ]);
    parser.push(new Uint8Array(init));
    return configs;
  };
  const ac3 = parse(
    'audio/mp4; codecs="ac-3"',
    "ac-3",
    box("dac3", Buffer.from([0x10, 0x20, 0x30]))
  );
  assert.equal(ac3.length, 1);
  assert.equal(ac3[0].codec, "ac3");
  assert.deepEqual([...ac3[0].extradata], [0x10, 0x20, 0x30]);
  const eac3 = parse('audio/mp4; codecs="ec-3"', "ec-3", box("dec3", Buffer.from([1, 2, 3, 4])));
  assert.equal(eac3.length, 1);
  assert.equal(eac3[0].codec, "eac3");
  assert.deepEqual([...eac3[0].extradata], [1, 2, 3, 4]);
});

test("adaptive meter paces decoding near the playback clock and replays on resume", () => {
  const calls = globalThis.__engineStub.calls;
  calls.length = 0;
  let clock = 1.5;
  const meter = new AdaptiveAudioMeter(() => clock);
  const config = { codec: "aac", extradata: new Uint8Array([0x11, 0x90]) };
  meter.setConfig(config);
  assert.equal(meter.canMeasure, true);
  meter.measure(true, 1.5);
  meter.samples(
    [
      { time: 1.0, data: new Uint8Array([1]) },
      { time: 1.5, data: new Uint8Array([2]) },
      { time: 1.6, data: new Uint8Array([3]) },
      { time: 2.5, data: new Uint8Array([4]) }
    ],
    config
  );
  assert.deepEqual(calls[0], ["meter:aac", "EZA="]);
  assert.equal(calls.filter(([op]) => op === "meter:push").length, 2);
  assert.deepEqual(meter.takeLevels(), [
    { timeMs: 1500, rms: 0.25 },
    { timeMs: 1600, rms: 0.25 }
  ]);
  // Buffered audio ahead of the clock waits for playback to reach it.
  meter.tick();
  assert.equal(calls.filter(([op]) => op === "meter:push").length, 2);
  clock = 2.3;
  meter.tick();
  assert.equal(calls.filter(([op]) => op === "meter:push").length, 3);
  assert.deepEqual(meter.takeLevels(), [{ timeMs: 2500, rms: 0.25 }]);
  meter.measure(false);
  assert.equal(calls.at(-1)[0], "meter:close");
  meter.measure(true);
  assert.equal(calls.filter(([op]) => op === "meter:push").length, 4);
  assert.deepEqual(meter.takeLevels(), [{ timeMs: 2500, rms: 0.25 }]);
  meter.close();
});

test("adaptive meter resets around a seek and keeps buffered samples near the target", () => {
  const calls = globalThis.__engineStub.calls;
  calls.length = 0;
  let clock = 0.5;
  const meter = new AdaptiveAudioMeter(() => clock);
  const config = { codec: "aac", extradata: new Uint8Array([0x11, 0x90]) };
  meter.setConfig(config);
  meter.samples(
    [
      { time: 0.5, data: new Uint8Array([1]) },
      { time: 5.0, data: new Uint8Array([2]) },
      { time: 5.1, data: new Uint8Array([3]) }
    ],
    config
  );
  assert.equal(calls.length, 0, "idle meter only buffers");
  meter.measure(true, 0.5);
  assert.equal(calls.filter(([op]) => op === "meter:push").length, 1);
  meter.takeLevels();
  clock = 5.0;
  const seekAt = calls.length;
  meter.seek(5.0);
  assert.deepEqual(
    calls.slice(seekAt).map(([op]) => op),
    ["meter:close", "meter:aac", "meter:push", "meter:push"]
  );
  assert.deepEqual(meter.takeLevels(), [
    { timeMs: 5000, rms: 0.25 },
    { timeMs: 5100, rms: 0.25 }
  ]);
  meter.samples([{ time: 5.2, data: new Uint8Array([4]) }], config);
  assert.equal(calls.filter(([op]) => op === "meter:push").length, 4);
  assert.deepEqual(meter.takeLevels(), [{ timeMs: 5200, rms: 0.25 }]);
  meter.close();
});

test("adaptive meter reports unavailable codecs and restores cleanly after a decoder error", () => {
  const calls = globalThis.__engineStub.calls;
  calls.length = 0;
  let clock = 2;
  const meter = new AdaptiveAudioMeter(() => clock);
  meter.setConfig({ codec: "pcm", extradata: null });
  assert.equal(meter.canMeasure, false);
  meter.setConfig({ codec: "aac", extradata: null });
  assert.equal(meter.canMeasure, true);
  meter.measure(true, 2);
  globalThis.__engineStub.fail = true;
  meter.samples([{ time: 2, data: new Uint8Array([1]) }], {
    codec: "aac",
    extradata: null
  });
  assert.equal(meter.canMeasure, false);
  globalThis.__engineStub.fail = false;
  // A new codec gets a fresh decoder attempt instead of staying failed forever.
  meter.setConfig({ codec: "ac3", extradata: null });
  assert.equal(meter.canMeasure, true);
  meter.close();
});

test("MediaSource tap routes only audio source buffers to the active meter", () => {
  const appended = [];
  class FakeSourceBuffer {
    constructor(type) {
      this.type = type;
    }
    appendBuffer(data) {
      appended.push([this.type, data.byteLength]);
    }
  }
  class FakeMediaSource {
    addSourceBuffer(type) {
      return new FakeSourceBuffer(type);
    }
  }
  globalThis.MediaSource = FakeMediaSource;
  const events = { configs: [], samples: [] };
  const sink = {
    setConfig: (config) => events.configs.push(config),
    samples: (samples) => events.samples.push(samples)
  };
  setAdaptiveAudioSink(sink);
  installAdaptiveAudioTap();
  const source = new FakeMediaSource();
  const video = source.addSourceBuffer('video/mp4; codecs="avc1.64001F"');
  const audio = source.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"');
  const muxed = source.addSourceBuffer('video/mp4; codecs="avc1.64001F,mp4a.40.2"');
  const init = initSegment();
  const media = mediaSegment([{ duration: 1024, data: Buffer.from("chunk") }]);
  audio.timestampOffset = 12.5;
  audio.appendBuffer(init.buffer.slice(init.byteOffset, init.byteOffset + init.byteLength));
  audio.appendBuffer(media.buffer.slice(media.byteOffset, media.byteOffset + media.byteLength));
  video.appendBuffer(new ArrayBuffer(4));
  assert.equal(appended.length, 3);
  assert.equal(events.configs.length, 1);
  assert.equal(events.samples.length, 1);
  assert.equal(events.samples[0][0].time, 12.5);
  assert.equal(Buffer.from(events.samples[0][0].data).toString(), "chunk");
  // Muxed buffers are tapped too; the parser picks the audio track itself.
  const muxedInit = initSegment({ muxed: true });
  const muxedMedia = mediaSegment(
    [{ duration: 1000, data: Buffer.from("vid") }],
    [{ duration: 1024, data: Buffer.from("muxed-audio") }]
  );
  muxed.appendBuffer(
    muxedInit.buffer.slice(muxedInit.byteOffset, muxedInit.byteOffset + muxedInit.byteLength)
  );
  muxed.appendBuffer(
    muxedMedia.buffer.slice(muxedMedia.byteOffset, muxedMedia.byteOffset + muxedMedia.byteLength)
  );
  assert.equal(appended.length, 5);
  assert.equal(events.samples.length, 2);
  assert.equal(Buffer.from(events.samples[1][0].data).toString(), "muxed-audio");
  clearAdaptiveAudioSink(sink);
  delete globalThis.MediaSource;
});

test("audio switch discards queued levels and future samples even for identical codecs", () => {
  let clock = 0;
  const meter = new AdaptiveAudioMeter(() => clock);
  const config = { codec: "aac", extradata: null };
  meter.measure(true);
  meter.samples(
    [0, 5].map((time) => ({ time, data: Uint8Array.of(1) })),
    config
  );
  meter.resetTrack();
  clock = 5;
  meter.tick();
  assert.equal(meter.takeLevels(), undefined);
  meter.samples([{ time: 5, data: Uint8Array.of(2) }], config);
  assert.equal(meter.takeLevels().length, 1);
  meter.close();
});

test("incomplete oversized boxes and excessive sample counts do not poison the next fragment", () => {
  const events = [];
  const parser = new Fmp4AudioParser(
    'audio/mp4; codecs="mp4a.40.2"',
    () => {},
    (samples) => events.push(samples)
  );
  parser.push(Buffer.concat([u32(0x7fffffff), Buffer.from("mdat")]));
  parser.push(initSegment());
  parser.push(
    box(
      "moof",
      box("traf", box("tfhd", u32(0x020010), u32(1), u32(1)), box("trun", u32(0), u32(9000)))
    )
  );
  parser.push(mediaSegment([{ duration: 1024, data: Buffer.from("fresh") }]));
  assert.equal(events.length, 1);
  assert.equal(Buffer.from(events[0][0].data).toString(), "fresh");
});
