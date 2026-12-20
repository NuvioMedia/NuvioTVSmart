import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

// Use the real session queue with a single decoder and no device dependencies.
const stubs = {
  "nuvio-engine-vega": "export const NuvioEngine = { resumePoint: () => 0 };",
  "@amazon-devices/react-native-w3cmedia": `
    export class VideoPlayer {
      paused = true; readyState = 3; currentTime = 0; duration = 1800;
      initialize() {}
      addEventListener() {}
      play() { this.paused = false; }
      pause() { this.paused = true; }
      deinitialize() { this.disposed = true; }
    }`,
  "./shaka": "export const getShaka = () => {};",
  "./videoCapabilities":
    "export class UnsupportedVideoCodec extends Error {}; export const missingHevcDecoder = () => false;",
  "./fileSource": `
    export class FileSource {
      constructor(video) { this.video = video; }
      async open(audio, time) { this.video.currentTime = time; return audio; }
      close() {}
    }`
};
const { outputFiles } = await build({
  entryPoints: [new URL("nativePlayer.ts", import.meta.url).pathname],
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
const { NativePlayer } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

test("background releases the decoder and restores only the active source", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const player = new NativePlayer(
    () => {},
    () => {},
    () => {}
  );
  const open = (session) =>
    player.handle({ op: "open", session, url: "https://example.test/movie.mkv", rate: 1 });
  open(1);
  await player.queue;
  const first = player.session.video;
  first.currentTime = 86;
  player.session.audio = 2;
  player.session.play();
  player.suspend();
  player.suspend();
  await player.queue;
  assert.equal(first.disposed, true);
  player.resume();
  await player.queue;
  assert.equal(player.session.video.currentTime, 86);
  assert.equal(player.session.audio, 2);
  assert.equal(player.session.video.paused, false);
  player.session.pause();
  player.suspend();
  player.resume();
  await player.queue;
  assert.equal(player.session.video.paused, true);
  player.suspend();
  open(2);
  await player.queue;
  assert.equal(player.session.video, null);
  player.resume();
  await player.queue;
  assert.equal(player.session.video.currentTime, 0);
  player.suspend();
  player.handle({ op: "close", session: 2 });
  player.resume();
  await player.queue;
  assert.equal(player.session, null);
});
