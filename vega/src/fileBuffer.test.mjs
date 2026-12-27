import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import {
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  MkvOutputFormat,
  Output
} from "../node_modules/mediabunny/dist/modules/src/index.js";

const MB = 1024 * 1024;
const FPS = 4;
const SECONDS = 60;
// One group of pictures lasts five seconds, longer than the smallest lead.
const GOP = 5 * FPS;

// 8 MB of video a second, as in a 4K remux, next to a light audio track.
async function movie(bytesPerSecond) {
  const output = new Output({ format: new MkvOutputFormat(), target: new BufferTarget() });
  const video = new EncodedVideoPacketSource("vp8");
  const audio = new EncodedAudioPacketSource("opus");
  output.addVideoTrack(video);
  const dubbed = new EncodedAudioPacketSource("mp3");
  output.addAudioTrack(audio);
  output.addAudioTrack(dubbed);
  await output.start();
  const config = { codec: "vp8", codedWidth: 1920, codedHeight: 1080 };
  const sound = { codec: "opus", sampleRate: 48000, numberOfChannels: 2 };
  for (let frame = 0; frame < SECONDS * FPS; frame += 1) {
    const type = frame % GOP ? "delta" : "key";
    const data = new Uint8Array(bytesPerSecond / FPS);
    await video.add(new EncodedPacket(data, type, frame / FPS, 1 / FPS), { decoderConfig: config });
    await audio.add(new EncodedPacket(new Uint8Array(200), "key", frame / FPS, 1 / FPS), {
      decoderConfig: sound
    });
    await dubbed.add(new EncodedPacket(new Uint8Array(200), "key", frame / FPS, 1 / FPS), {
      decoderConfig: { ...sound, codec: "mp3" }
    });
  }
  await output.finalize();
  return output.target.buffer;
}

let file;
let downloaded = 0;
let aborted = 0;
let delay = 0;
let active = 0;
let most = 0;
let single = false;
globalThis.XMLHttpRequest = class {
  open(_method, url) {
    this.responseURL = url;
  }
  setRequestHeader(name, value) {
    if (name === "Range") [, this.start, this.end] = value.match(/(\d+)-(\d+)/).map(Number);
  }
  getResponseHeader() {
    return `bytes 0-0/${file.byteLength}`;
  }
  send() {
    active += 1;
    most = Math.max(most, active);
    this.status = 206;
    this.response = file.slice(this.start, this.end + 1);
    downloaded += this.response.byteLength;
    setTimeout(() => {
      if (this.aborted) return;
      active -= 1;
      if (single && active > 0) this.status = 429;
      this.onload();
      this.onloadend?.();
    }, delay);
  }
  abort() {
    this.aborted = true;
    active -= 1;
    aborted += 1;
    this.onloadend?.();
  }
};
// A source buffer that knows how much it holds. Times follow the appended bytes.
globalThis.__buffers = [];
const stubs = {
  "nuvio-engine-vega": "export const NuvioEngine = {};",
  "./videoCapabilities":
    "export class UnsupportedVideoCodec extends Error {}; export const missingHevcDecoder = () => false; export const maxDecoderWidth = () => globalThis.__maxWidth || Infinity; export const audioSupported = () => true;",
  "@amazon-devices/react-native-w3cmedia": `
    export class MediaSource {
      static isTypeSupported() { return true; }
      readyState = "open";
      addEventListener() {}
      endOfStream() { this.readyState = "ended"; }
      addSourceBuffer(type) { return globalThis.__addBuffer(type); }
    }`
};
const { outputFiles } = await build({
  entryPoints: [new URL("fileSource.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "esm",
  plugins: [
    {
      name: "device",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(stubs, path) ? { path, namespace: "device" } : null
        );
        builder.onLoad({ filter: /.*/, namespace: "device" }, ({ path }) => ({
          contents: stubs[path]
        }));
      }
    }
  ]
});
const { FileSource } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

async function play(t, bytesPerSecond, quota = Infinity, during = null) {
  file = await movie(bytesPerSecond);
  downloaded = 0;
  const buffers = [];
  globalThis.__addBuffer = (type) => {
    const buffer = {
      type,
      updating: false,
      size: 0,
      end: 0,
      cuts: [],
      get buffered() {
        return { length: this.end ? 1 : 0, start: () => this.removed, end: () => this.end };
      },
      appendBuffer(data) {
        if (this.size + data.byteLength > quota) {
          throw Object.assign(new Error("The quota has been exceeded."), {
            name: "QuotaExceededError"
          });
        }
        this.size += data.byteLength;
        if (type.startsWith("video")) this.end = this.size / bytesPerSecond + this.removed;
      },
      changeType(next) {
        this.type = next;
      },
      removed: 0,
      remove(start, end) {
        // As the standard requires.
        if (end <= start) throw new TypeError("Empty range");
        const seconds = Math.min(end + 0.01, Math.max(this.end, this.removed)) - this.removed;
        this.cuts.push(end);
        this.removed += seconds;
        if (type.startsWith("video")) this.size -= seconds * bytesPerSecond;
      }
    };
    buffers.push(buffer);
    return buffer;
  };
  const video = { currentTime: 0, paused: false };
  const source = new FileSource(video, "https://example.test/movie.mkv");
  let failure = null;
  source.onError = (error) => (failure = error);
  t.after(() => source.close());
  await source.open(0, () => 0);
  const opening = downloaded;
  const picture = buffers.find(({ type }) => type.startsWith("video"));
  let peak = 0;
  let stalled = 0;
  // Play eight times faster than real time, only through what is buffered.
  for (let tick = 0; tick < 400 && video.currentTime < SECONDS - 6; tick += 1) {
    await new Promise((resolve) => setTimeout(resolve, 60));
    peak = Math.max(peak, picture.size);
    if (tick === 20) await during?.(source, buffers, video);
    const next = Math.min(video.currentTime + 0.5, picture.end);
    stalled = next > video.currentTime ? 0 : stalled + 1;
    assert.ok(stalled < 60, `playback stalled at ${video.currentTime}`);
    video.currentTime = next;
  }
  source.close();
  assert.equal(failure, null);
  return { opening, peak, picture, position: video.currentTime };
}

test("a heavy file plays through without filling the memory", async (t) => {
  const { opening, peak, picture, position } = await play(t, 8 * MB);
  assert.ok(position >= SECONDS - 6);
  // The duration comes from the header, not from the last frames.
  assert.ok(opening < 4 * MB, `${Math.round(opening / MB)} MB read to open`);
  // One group of pictures (40 MB) can land on top of the 64 MB limit.
  assert.ok(peak <= 110 * MB, `${Math.round(peak / MB)} MB buffered`);
  // Never read the file again for the audio track.
  assert.ok(downloaded < file.byteLength * 1.2, `${Math.round(downloaded / MB)} MB read`);
  for (const cut of picture.cuts) assert.equal(Math.round(cut + 0.01) % 5, 0);
});

test("a light file still buffers thirty seconds", async (t) => {
  const { picture, position } = await play(t, MB / 2);
  assert.ok(position >= SECONDS - 6);
  assert.ok(picture.cuts.length > 0);
});

test("playback goes on when the device refuses more media", async (t) => {
  // Less than two groups of pictures, and less than the reader would hold.
  const { peak, position } = await play(t, 8 * MB, 60 * MB);
  assert.ok(position >= SECONDS - 6);
  assert.ok(peak <= 60 * MB);
});

test("changing the audio keeps the media attached and plays on", async (t) => {
  let buffers;
  const { position } = await play(t, MB / 2, Infinity, async (source, all, video) => {
    buffers = all;
    const { media } = source;
    const sound = all.find(({ type }) => type.startsWith("audio"));
    const before = sound.type;
    const picture = all.find(({ type }) => type.startsWith("video"));
    const { end, cuts } = picture;
    const cut = cuts.length;
    assert.equal(await source.selectAudio(1, video.currentTime), true);
    // The video that is already there keeps playing.
    assert.ok(picture.end >= end);
    assert.equal(cuts.length, cut);
    assert.equal(sound.cuts.at(-1), Infinity);
    assert.equal(source.media, media);
    assert.notEqual(sound.type, before);
  });
  assert.equal(buffers.length, 2);
  assert.ok(position >= SECONDS - 6);
});

test("an audio type the device refuses asks for a new opening", async (t) => {
  await play(t, MB / 2, Infinity, async (source, all, video) => {
    const sound = all.find(({ type }) => type.startsWith("audio"));
    sound.changeType = () => {
      throw new Error("refused");
    };
    assert.equal(await source.selectAudio(1, video.currentTime), false);
    // The session opens the file again; here both tracks start over.
    await source.seek(video.currentTime);
  });
});

test("video wider than the decoder declares is noted and still plays", async (t) => {
  globalThis.__maxWidth = 1280;
  t.after(() => delete globalThis.__maxWidth);
  const { position } = await play(t, MB / 2, Infinity, async (source) => {
    assert.equal(source.tooWide, true);
  });
  assert.ok(position >= SECONDS - 6);
});

test("a seek drops the downloads of the old position and plays on", async (t) => {
  t.after(() => (delay = 0));
  const { position } = await play(t, 2 * MB, Infinity, async (source, all, video) => {
    // Leave a read on its way, then jump.
    delay = 150;
    video.currentTime += 5;
    for (let tick = 0; tick < 40 && !source.reads.size; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(source.reads.size > 0);
    aborted = 0;
    await source.seek(video.currentTime);
    assert.ok(aborted > 0);
    delay = 0;
  });
  assert.ok(position >= SECONDS - 6);
});

test("the video waits for an audio track that starts over, not for one without media", async (t) => {
  await play(t, MB / 2, Infinity, async (source, all, video) => {
    const [picture, sound] = ["video", "audio"].map((kind) =>
      source.pumps.find((pump) => pump.kind === kind)
    );
    const { position } = sound;
    sound.position = video.currentTime;
    assert.equal(picture.mustWait(video.currentTime + 4, 0), false);
    assert.equal(picture.mustWait(video.currentTime + 6, 0), true);
    sound.ended = true;
    assert.equal(picture.mustWait(video.currentTime + 6, 0), false);
    sound.ended = false;
    sound.position = position;
  });
});

test("long reads share a few connections, and one is enough when the host insists", async (t) => {
  const counts = [];
  for (single of [false, true]) {
    most = 0;
    const { position } = await play(t, 2 * MB, Infinity, async (source) => {
      counts.push(source.connections);
    });
    assert.ok(position >= SECONDS - 6);
    assert.ok(most > 1 && most <= 8);
  }
  single = false;
  assert.deepEqual(counts, [4, 1]);
});

test("the pieces of a split read are put back in order", async (t) => {
  file = Uint8Array.from(
    { length: 7 * MB },
    (_, index) => (index * 31 + (index >> 12)) & 255
  ).buffer;
  const source = new FileSource({}, "https://example.test/movie.mkv");
  t.after(() => source.close());
  source.connections = 4;
  const bytes = await source.load(1234, 6 * MB + 77);
  assert.equal(Buffer.compare(bytes, Buffer.from(file).subarray(1234, 6 * MB + 77)), 0);
});

test("a jump inside the buffer downloads nothing and one outside starts over", async (t) => {
  await play(t, MB / 2, Infinity, async (source, all, video) => {
    const sound = all.find(({ type }) => type.startsWith("audio"));
    const picture = all.find(({ type }) => type.startsWith("video"));
    // The fake sound buffer does not follow time by itself.
    sound.end = picture.end;
    const generations = () => source.pumps.map(({ generation }) => generation);
    const before = generations();
    await source.seek(video.currentTime + 2);
    assert.deepEqual(generations(), before);
    sound.end = 0;
    await source.seek(video.currentTime);
    assert.notDeepEqual(generations(), before);
  });
});
