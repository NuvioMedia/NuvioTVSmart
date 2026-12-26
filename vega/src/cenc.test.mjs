import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv } from "node:crypto";
import { test } from "node:test";
import {
  CencDecryptor,
  InitRegistry,
  readTimescale,
  removeDrmSignaling,
  shiftCompositionOffsets
} from "./cenc.ts";

const KID = "feedf00deedeadbeeff0baadf00dd00d";
const KEY = "00112233445566778899aabbccddeeff";
const key = Buffer.from(KEY, "hex");

const u32 = (...values) => {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => out.writeUInt32BE(value >>> 0, index * 4));
  return out;
};
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type), body]);
};
const decipher = (name) => (secret, iv, data) =>
  createDecipheriv(name, secret, iv).setAutoPadding(false).update(data);
const decryptor = (keys = { [KID]: KEY }) =>
  new CencDecryptor(keys, decipher("aes-128-ctr"), decipher("aes-128-cbc"));

function init(scheme, tenc) {
  const sinf = box(
    "sinf",
    box("frma", Buffer.from("avc1")),
    box("schm", u32(0), Buffer.from(scheme), u32(0x10000)),
    box("schi", box("tenc", tenc))
  );
  const stsd = box("stsd", u32(0, 1), box("encv", Buffer.alloc(78), sinf));
  return Buffer.concat([
    box("ftyp", Buffer.from("iso6")),
    box("moov", box("trak", box("mdia", box("minf", box("stbl", stsd)))), box("pssh", u32(0)))
  ]);
}

function fragment(samples, senc) {
  const build = (offset) =>
    box(
      "moof",
      box(
        "traf",
        box("tfhd", u32(0x20000, 1)),
        box("trun", u32(0x201, samples.length, offset, ...samples.map((s) => s.length))),
        senc
      )
    );
  const size = build(0).length;
  return Buffer.concat([build(size + 8), box("mdat", ...samples)]);
}

const clearSample = (length, seed) =>
  Buffer.from(Array.from({ length }, (_, index) => (index * 7 + seed) & 255));

test("cenc samples with clear headers are decrypted and the init becomes clear", async () => {
  const tool = decryptor();
  const data = init(
    "cenc",
    Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 0, 1, 8]), Buffer.from(KID, "hex")])
  );
  const protection = tool.readInit(data);
  assert.equal(data.includes("avc1"), true);
  for (const type of ["encv", "sinf", "pssh"]) assert.equal(data.includes(type), false);

  const clear = [clearSample(60, 1), clearSample(45, 9)];
  const ivs = [Buffer.from("0102030405060708", "hex"), Buffer.from("1112131415161718", "hex")];
  const encrypted = clear.map((sample, index) => {
    const cipher = createCipheriv("aes-128-ctr", key, Buffer.concat([ivs[index], Buffer.alloc(8)]));
    // Two protected ranges share one counter stream.
    return Buffer.concat([
      sample.subarray(0, 5),
      cipher.update(sample.subarray(5, 25)),
      sample.subarray(25, 30),
      cipher.update(sample.subarray(30))
    ]);
  });
  const aux = clear.map((sample, index) => {
    const entry = Buffer.alloc(14);
    entry.writeUInt16BE(2, 0);
    entry.writeUInt16BE(5, 2);
    entry.writeUInt32BE(20, 4);
    entry.writeUInt16BE(5, 8);
    entry.writeUInt32BE(sample.length - 30, 10);
    return Buffer.concat([ivs[index], entry]);
  });
  const media = fragment(encrypted, box("senc", u32(2, 2), ...aux));
  await tool.decrypt(media, protection);
  assert.deepEqual(media.subarray(-105), Buffer.concat(clear));
});

test("cbcs decrypts one block in ten and leaves the rest alone", async () => {
  const tool = decryptor();
  const iv = Buffer.alloc(16, 5);
  const protection = tool.readInit(
    init(
      "cbcs",
      Buffer.concat([
        Buffer.from([1, 0, 0, 0, 0, 0x19, 1, 0]),
        Buffer.from(KID, "hex"),
        Buffer.from([16]),
        iv
      ])
    )
  );
  const clear = clearSample(16 * 21 + 3, 3);
  const encrypted = Buffer.from(clear);
  const cipher = createCipheriv("aes-128-cbc", key, iv).setAutoPadding(false);
  for (const block of [0, 10, 20]) {
    cipher.update(clear.subarray(block * 16, block * 16 + 16)).copy(encrypted, block * 16);
  }
  const media = fragment([encrypted], box("senc", u32(0, 1)));
  await tool.decrypt(media, protection);
  assert.deepEqual(media.subarray(-clear.length), clear);
});

test("a missing key is reported and clear media is left untouched", () => {
  const tenc = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 0, 1, 8]), Buffer.from(KID, "hex")]);
  assert.throws(() => decryptor({}).readInit(init("cenc", tenc)), /No ClearKey/);
  assert.equal(decryptor({}).readInit(box("moov", box("trak"))), null);
});

test("DRM signaling is removed without touching the rest of the manifest", () => {
  const dash =
    '<A><ContentProtection schemeIdUri="urn:a/b" value="cenc"/><B/>' +
    '<ContentProtection schemeIdUri="urn:c"><cenc:pssh>AA</cenc:pssh></ContentProtection><C/></A>';
  assert.equal(removeDrmSignaling(dash), "<A><B/><C/></A>");
  const hls = [
    '#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,URI="data:,x"',
    '#EXT-X-KEY:METHOD=AES-128,URI="k"',
    "a.ts"
  ].join("\n");
  assert.equal(removeDrmSignaling(hls), '\n#EXT-X-KEY:METHOD=AES-128,URI="k"\na.ts');
});

test("cbcs audio without a sample table is decrypted whole", async () => {
  const tool = decryptor();
  const iv = Buffer.alloc(16, 7);
  const protection = tool.readInit(
    init(
      "cbcs",
      Buffer.concat([
        Buffer.from([1, 0, 0, 0, 0, 0, 1, 0]),
        Buffer.from(KID, "hex"),
        Buffer.from([16]),
        iv
      ])
    )
  );
  const clear = [clearSample(40, 2), clearSample(16, 4)];
  const encrypted = clear.map((sample) => {
    const cipher = createCipheriv("aes-128-cbc", key, iv).setAutoPadding(false);
    const whole = sample.length - (sample.length % 16);
    return Buffer.concat([cipher.update(sample.subarray(0, whole)), sample.subarray(whole)]);
  });
  const media = fragment(encrypted, Buffer.alloc(0));
  await tool.decrypt(media, protection);
  assert.deepEqual(media.subarray(-56), Buffer.concat(clear));
  const exempt = fragment(clear, box("sbgp", u32(0)));
  await tool.decrypt(exempt, protection);
  assert.deepEqual(exempt.subarray(-56), Buffer.concat(clear));
});

test("segments find their init by stream, or by the closest address", async () => {
  const inits = new InitRegistry();
  assert.equal(inits.find("https://a/v/1.m4s"), undefined);
  inits.expect("https://a/v/init.mp4");
  inits.expect("https://a/a/init.mp4", 5);
  const waiting = inits.find("https://a/v/1.m4s", 9);
  inits.resolve("https://a/v/init.mp4", "video");
  inits.resolve("https://a/a/init.mp4", "audio");
  assert.equal(await waiting, "video");
  assert.equal(await inits.find("https://cdn/elsewhere.m4s", 5), "audio");
});

test("composition offsets are raised without touching sizes", () => {
  const mdhd = box("mdhd", u32(0, 0, 0, 57600, 0));
  assert.equal(readTimescale(box("moov", box("trak", box("mdia", mdhd)))), 57600);
  const moof = (offsets) =>
    box("moof", box("traf", box("trun", u32(0xa05, 2, 8, 0, 100, offsets[0], 200, offsets[1]))));
  const data = moof([0, -2304]);
  const shifted = (value, amount) => Buffer.from(shiftCompositionOffsets(value, amount));
  assert.deepEqual(shifted(data, 28800), moof([28800, 26496]));

  // Fragments without reordered frames carry no offsets, with or without other fields.
  const run = (...trun) => box("moof", box("traf", box("trun", u32(...trun)), box("sbgp", u32(7))));
  assert.deepEqual(
    shifted(run(0x201, 2, 80, 100, 200), 500),
    run(0xa01, 2, 88, 100, 500, 200, 500)
  );
  assert.deepEqual(shifted(run(0x5, 2, 80, 9), 500), run(0x805, 2, 88, 9, 500, 500));
});
