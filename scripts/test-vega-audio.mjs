import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const requireVega = createRequire(new URL("../vega/package.json", import.meta.url));
const { Input, MATROSKA, BufferSource, EncodedPacketSink } = requireVega("mediabunny");
const dir = mkdtempSync(join(tmpdir(), "vega-audio-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const src = join(dir, "test.cpp");
writeFileSync(
  src,
  String.raw`
#include "AudioConverter.h"
#include <iostream>

int main(int argc, char** argv) {
  NuvioEngineTurboModule::AudioConverter converter;
  std::string line;
  std::getline(std::cin,line);
  if (argc != 2 || !converter.open(argv[1],line)) return 1;
  do {
    if (!std::getline(std::cin,line)) line.clear();
    auto out=converter.push(line);
    if(out=="!") return 2;
    if(!out.empty()) std::cout << out << "\n";
  } while(!line.empty());
}
`
);
const tool = join(dir, "convert");
const flags = execFileSync(
  "pkg-config",
  ["--libs", "--cflags", "libavcodec", "libswresample", "libavutil"],
  { encoding: "utf8" }
)
  .trim()
  .split(/\s+/);
execFileSync("c++", [
  "-std=c++17",
  "-I",
  fileURLToPath(new URL("../vega/engine/kepler/turbo-modules", import.meta.url)),
  src,
  ...flags,
  "-o",
  tool
]);

for (const codec of ["dca", "truehd", "flac", "ac3", "eac3"]) {
  test("decode " + codec + " and demux the resulting AAC stereo", async () => {
    const file = join(dir, codec + ".mkv");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=2",
      "-ac",
      "2",
      "-c:a",
      codec,
      "-strict",
      "-2",
      file
    ]);
    const input = new Input({ formats: [MATROSKA], source: new BufferSource(readFileSync(file)) });
    try {
      const track = await input.getPrimaryAudioTrack(),
        config = await track.getDecoderConfig();
      const encode = (d) => Buffer.from(d || []).toString("base64");
      const frames = [encode(config?.description)];
      for await (const packet of new EncodedPacketSink(track).packets())
        frames.push(encode(packet.data));
      const result = execFileSync(tool, [track.codec], {
        input: frames.join("\n") + "\n",
        encoding: "utf8"
      });
      const packets = result.trim().split(/[,\n]/).filter(Boolean);
      assert.ok(Math.abs(packets.length * 1024 - 96000) < 2048);
      // Wrap each raw LC frame in ADTS to decode independently of the MSE muxer.
      const chunks = packets.flatMap((text) => {
        const bytes = Buffer.from(text, "base64"),
          n = bytes.length + 7;
        return [
          Buffer.from([255, 241, 76, 128 | (n >> 11), n >> 3, ((n & 7) << 5) | 31, 252]),
          bytes
        ];
      });
      const audio = execFileSync(
        "ffmpeg",
        ["-v", "error", "-f", "aac", "-i", "pipe:0", "-f", "s16le", "pipe:1"],
        { input: Buffer.concat(chunks) }
      );
      assert.equal(audio.length, packets.length * 1024 * 4);
      assert.ok(audio.some((x) => x !== 0));
    } finally {
      input.dispose();
    }
  });
}
