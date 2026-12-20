import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
import { build } from "esbuild";

const requireVega = createRequire(new URL("../vega/package.json", import.meta.url));
const { Input, MP4, QTFF, BufferSource } = requireVega("mediabunny");
const dir = mkdtempSync(join(tmpdir(), "vega-video-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const src = join(dir, "crop.cpp");
writeFileSync(
  src,
  String.raw`
#include "VideoCrop.h"
#include <iostream>
int main(int argc, char** argv) {
  std::string config;
  std::cin >> config;
  std::cout << NuvioEngineTurboModule::croppedConfig(
    argv[1], config, std::stoi(argv[2]), std::stoi(argv[3]), std::stoi(argv[4])) << "\n";
}
`
);
const tool = join(dir, "crop");
const flags = execFileSync("pkg-config", ["--libs", "--cflags", "libavcodec", "libavutil"], {
  encoding: "utf8"
})
  .trim()
  .split(/\s+/);
execFileSync(process.env.CXX || "c++", [
  "-std=c++17",
  "-I",
  fileURLToPath(new URL("../vega/engine/kepler/turbo-modules", import.meta.url)),
  src,
  ...flags,
  "-o",
  tool
]);

const { outputFiles } = await build({
  entryPoints: [new URL("../vega/src/videoCrop.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "esm"
});
const { replaceSequenceHeader } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64")
);

for (const [codec, encoder] of [
  ["avc", "libx264"],
  ["hevc", "libx265"]
])
  for (const zoom of [115, 133])
    test(`crop ${codec} header to ${zoom}% and keep it decodable`, async () => {
      const original = join(dir, `${codec}.mp4`);
      const sourceArgs = [
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=1280x720:rate=24:duration=1",
        "-c:v",
        encoder,
        "-pix_fmt",
        "yuv420p"
      ];
      if (codec === "hevc") sourceArgs.push("-tag:v", "hvc1");
      sourceArgs.push(original);
      execFileSync("ffmpeg", sourceArgs);
      const input = new Input({
        formats: [MP4, QTFF],
        source: new BufferSource(readFileSync(original))
      });
      const track = await input.getPrimaryVideoTrack();
      const config = await track.getDecoderConfig();
      const description = Buffer.from(config.description).toString("base64");
      const result = execFileSync(tool, [codec, "1280", "720", String(zoom)], {
        input: description + "\n",
        encoding: "utf8"
      }).trim();
      const [width, height, annexB64] = result.split(",");
      assert.equal(Number(width), zoom === 115 ? 1112 : 964);
      assert.equal(Number(height), zoom === 115 ? 628 : 540);
      const rebuilt = replaceSequenceHeader(
        new Uint8Array(config.description),
        new Uint8Array(Buffer.from(annexB64, "base64")),
        codec === "hevc"
      );
      assert.ok(rebuilt);

      // FFmpeg's own metadata filter must produce the identical decoder record.
      const left = (1280 - Number(width)) / 2;
      const top = (720 - Number(height)) / 2;
      const cropped = join(dir, `${codec}-${zoom}.mp4`);
      execFileSync("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-i",
        original,
        "-c",
        "copy",
        "-bsf:v",
        `${codec === "hevc" ? "hevc_metadata" : "h264_metadata"}=crop_left=${left}:crop_right=${left}:crop_top=${top}:crop_bottom=${top}`,
        cropped
      ]);
      const reference = await new Input({
        formats: [MP4, QTFF],
        source: new BufferSource(readFileSync(cropped))
      })
        .getPrimaryVideoTrack()
        .then((item) => item.getDecoderConfig());
      assert.deepEqual(Buffer.from(rebuilt), Buffer.from(reference.description));
      const frame = execFileSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-i",
          cropped,
          "-frames:v",
          "1",
          "-f",
          "rawvideo",
          "-pix_fmt",
          "gray",
          "pipe:1"
        ],
        { maxBuffer: 2 * 1024 * 1024 }
      );
      assert.equal(frame.length, Number(width) * Number(height));
    });

test("crop helper rejects unsupported codecs, sizes and percentages", () => {
  const run = (codec, width, height, zoom, data = "AA==") =>
    execFileSync(tool, [codec, String(width), String(height), String(zoom)], {
      input: data + "\n",
      encoding: "utf8"
    }).trim();
  assert.equal(run("avc", 1280, 720, 120), "");
  assert.equal(run("vp9", 1280, 720, 115), "");
  assert.equal(run("avc", 32, 720, 115), "");
  assert.equal(run("avc", 1280, 720, 115, ""), "");
});
