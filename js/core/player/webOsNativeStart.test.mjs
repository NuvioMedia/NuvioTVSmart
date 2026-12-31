import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

const { PlayerController } = await import("./playerController.js");
const originalDocument = globalThis.document;
const originalVideo = PlayerController.video;

afterEach(() => {
  globalThis.document = originalDocument;
  PlayerController.video = originalVideo;
});

function open(startSeconds) {
  const sources = [];
  globalThis.document = { createElement: (tag) => ({ tag }) };
  PlayerController.video = {
    sources,
    loads: 0,
    src: "",
    querySelectorAll: () =>
      sources.map((node) => ({ remove: () => sources.splice(sources.indexOf(node), 1) })),
    removeAttribute(name) {
      if (name === "src") this.src = "";
    },
    appendChild: (node) => sources.push(node),
    load() {
      this.loads += 1;
    }
  };
  PlayerController.applyWebOsStagedNativeSource(
    "http://127.0.0.1/a.mkv",
    "native-file",
    startSeconds
  );
  return PlayerController.video;
}

test("a start position is handed to the LG player with the source", () => {
  const video = open(1015.2191);
  assert.equal(video.src, "");
  assert.equal(video.loads, 1);
  const [source] = video.sources;
  assert.equal(source.src, "http://127.0.0.1/a.mkv");
  const [type, option] = source.type.split(";mediaOption=");
  assert.equal(type, "video/mp4");
  assert.deepEqual(JSON.parse(decodeURIComponent(option)), {
    option: { transmission: { playTime: { start: 1015219 } } }
  });
});

test("without a start position the plain source is kept", () => {
  const video = open(undefined);
  assert.equal(video.src, "http://127.0.0.1/a.mkv");
  assert.equal(video.sources.length, 0);
  assert.equal(video.loads, 0);
});
