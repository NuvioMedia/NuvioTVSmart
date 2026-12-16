import assert from "node:assert/strict";
import test from "node:test";

const {
  formatDolbyVisionDiagnosticsSourceProfile,
  formatDolbyVisionStreamInfoLabel,
  parseDolbyVisionBlSignalCompatibilityId
} = await import("./dolbyVisionMetadata.js");
const { dolbyVisionRpuFromPackedResult } = await import("./dolbyVisionMetadata.js");

const p7Fel = { profile: 7, enhancementLayer: "FEL", cmVersion: "CMv4.0" };
const p7Mel = { profile: 7, enhancementLayer: "MEL", cmVersion: "CMv2.9" };
const p8 = { profile: 8, enhancementLayer: null, cmVersion: "CMv4.0" };
const label = (options) => formatDolbyVisionStreamInfoLabel(options);

test("packed native RPU result and BL compatibility id decode like Android", () => {
  assert.deepEqual(dolbyVisionRpuFromPackedResult((2 << 12) | (2 << 8) | 7), p7Fel);
  assert.deepEqual(dolbyVisionRpuFromPackedResult((1 << 12) | (1 << 8) | 7), p7Mel);
  assert.equal(dolbyVisionRpuFromPackedResult(-1), null);
  assert.equal(dolbyVisionRpuFromPackedResult(0), null);
  assert.equal(parseDolbyVisionBlSignalCompatibilityId(new Uint8Array([1, 0, 0x10, 0x10, 0x10])), 1);
  assert.equal(parseDolbyVisionBlSignalCompatibilityId(new Uint8Array([1, 0, 0x10, 0x10])), null);
});

test("stream info labels match Android profile, conversion and fallback cases", () => {
  assert.equal(
    label({
      rpuMetadata: p7Fel,
      sourceProfile: 7,
      blSignalCompatibilityId: 6,
      activeVideoMimeType: "video/dolby-vision",
      activeVideoCodecs: "dvhe.07.06",
      colorTransfer: 2
    }),
    "Profile 7 FEL · CMv4.0"
  );
  assert.equal(
    label({
      rpuMetadata: p7Mel,
      sourceProfile: 7,
      blSignalCompatibilityId: 6,
      activeVideoMimeType: "video/dolby-vision",
      activeVideoCodecs: "dvhe.08.06",
      colorTransfer: 2,
      convertedToDv81: true,
      conversionMode: 2
    }),
    "Profile 7 MEL → 8.1 · CMv2.9"
  );
  assert.equal(
    label({
      rpuMetadata: p7Fel,
      sourceProfile: 7,
      activeVideoMimeType: "video/dolby-vision",
      activeVideoCodecs: "dvhe.07.06",
      colorTransfer: 2,
      convertedToDv81: true,
      conversionMode: 0
    }),
    "Profile 7 FEL · CMv4.0"
  );
  assert.equal(
    label({
      rpuMetadata: p7Fel,
      sourceProfile: 7,
      activeVideoMimeType: "video/dolby-vision",
      activeVideoCodecs: "dvhe.08.06",
      colorTransfer: 2,
      convertedToDv81: true,
      conversionMode: 3
    }),
    "Profile 7 FEL → 8.4 · CMv4.0"
  );
  assert.equal(
    label({
      rpuMetadata: p7Fel,
      sourceProfile: 7,
      activeVideoMimeType: "video/hevc",
      activeVideoCodecs: "hvc1.2.4.L153.B0",
      colorTransfer: 2,
      playingBaseLayerFallback: true
    }),
    "Profile 7 FEL → HDR10 · CMv4.0"
  );
  assert.equal(
    label({
      rpuMetadata: p8,
      blSignalCompatibilityId: 1,
      activeVideoMimeType: "video/dolby-vision",
      activeVideoCodecs: "dvhe.08.06",
      colorTransfer: 2,
      playingBaseLayerFallback: true,
      activeVideoDecoderName: "c2.mtk.dolby.vision.decoder"
    }),
    "Profile 8.1 · CMv4.0"
  );
  assert.equal(
    label({
      rpuMetadata: p8,
      blSignalCompatibilityId: 1,
      activeVideoMimeType: "video/dolby-vision",
      activeVideoCodecs: "dvhe.08.06",
      colorTransfer: 2,
      activeVideoDecoderName: "c2.android.hevc.decoder"
    }),
    "Profile 8.1 → HDR10 · CMv4.0"
  );
  assert.equal(
    label({
      rpuMetadata: p8,
      blSignalCompatibilityId: 4,
      activeVideoMimeType: "video/hevc",
      activeVideoCodecs: "hvc1.2.4.L153.B0"
    }),
    "Profile 8.4 → HLG · CMv4.0"
  );
  assert.equal(
    label({
      rpuMetadata: { profile: 5, enhancementLayer: null, cmVersion: "CMv2.9" },
      sourceProfile: 5,
      activeVideoMimeType: "video/dolby-vision",
      activeVideoCodecs: "dvhe.08.06",
      colorTransfer: 2,
      convertedToDv81: true,
      conversionMode: 2
    }),
    "Profile 5 → 8.1 · CMv2.9"
  );
  assert.equal(
    label({ activeVideoCodecs: "dav1.10.09", colorTransfer: 2 }),
    "Profile 10"
  );
  assert.equal(
    label({ activeVideoMimeType: "video/hevc", activeVideoCodecs: "hvc1.2.4.L153.B0" }),
    null
  );
});

test("diagnostics source profile includes enhancement layer and CM version", () => {
  assert.equal(formatDolbyVisionDiagnosticsSourceProfile("7", "FEL", "CMv4.0"), "7 (FEL) · CMv4.0");
  assert.equal(formatDolbyVisionDiagnosticsSourceProfile("8", null, "CMv2.9"), "8 · CMv2.9");
  assert.equal(formatDolbyVisionDiagnosticsSourceProfile("7", null, null), "7");
  assert.equal(formatDolbyVisionDiagnosticsSourceProfile(null, null, null), null);
});

const {
  crc32Mpeg2,
  findDolbyVisionConfigInMp4,
  inspectDolbyVisionRpuInSample,
  parseDolbyVisionConfigBox,
  parseDolbyVisionRpu
} = await import("./dolbyVisionMetadata.js");

class TestBitWriter {
  constructor() {
    this.bits = [];
  }
  bit(value) {
    this.bits.push(value ? 1 : 0);
  }
  bitsN(value, count) {
    for (let index = count - 1; index >= 0; index -= 1) {
      this.bit((value >>> index) & 1);
    }
  }
  ue(value) {
    let code = value + 1;
    let bits = 0;
    while (Math.pow(2, bits) <= code) bits += 1;
    bits -= 1;
    for (let index = 0; index < bits; index += 1) this.bit(0);
    this.bitsN(code, bits + 1);
  }
  se(value) {
    const code = value > 0 ? value * 2 - 1 : value < 0 ? -value * 2 : 0;
    this.ue(code);
  }
  align() {
    while (this.bits.length % 8) this.bit(0);
  }
  bytes() {
    const out = new Uint8Array(Math.ceil(this.bits.length / 8));
    this.bits.forEach((bit, index) => {
      if (bit) out[index >> 3] |= 1 << (7 - (index & 7));
    });
    return out;
  }
}

function buildRpu({ profile = 8, mel = true, cmv40 = false } = {}) {
  const writer = new TestBitWriter();
  writer.bitsN(25, 8);
  writer.bitsN(2, 6); // rpu_type
  writer.bitsN(18, 11); // rpu_format
  writer.bitsN(profile === 5 ? 0 : 1, 4); // vdr_rpu_profile
  writer.bitsN(0, 4); // vdr_rpu_level
  writer.bit(1); // vdr_seq_info_present_flag
  writer.bit(0); // chroma_resampling_explicit_filter_flag
  writer.bitsN(0, 2); // coefficient_data_type
  writer.ue(23); // coefficient_log2_denom
  writer.bitsN(1, 2); // vdr_rpu_normalized_idc
  writer.bit(profile === 5 ? 1 : 0); // bl_video_full_range_flag
  writer.ue(2); // bl_bit_depth_minus8
  writer.ue(2); // el_bit_depth_minus8
  writer.ue(profile === 7 ? 4 : 4); // vdr_bit_depth_minus8
  writer.bit(0); // spatial_resampling_filter_flag
  writer.bitsN(0, 3); // reserved_zero_3bits (not compressed)
  writer.bit(profile === 7); // el_spatial_resampling_filter_flag
  writer.bit(profile !== 7); // disable_residual_flag
  writer.bit(1); // vdr_dm_metadata_present_flag
  writer.bit(0); // use_prev_vdr_rpu_flag
  // rpu_data_mapping
  writer.ue(0);
  writer.ue(0);
  writer.ue(0);
  for (let component = 0; component < 3; component += 1) {
    writer.ue(0); // num_pivots_minus2 -> 2 pivots
    writer.bitsN(0, 10);
    writer.bitsN(1023, 10);
  }
  if (profile === 7) {
    writer.bitsN(0, 3); // nlq_method_idc
    writer.bitsN(0, 10);
    writer.bitsN(1023, 10);
  }
  writer.ue(0);
  writer.ue(0);
  for (let component = 0; component < 3; component += 1) {
    writer.ue(0); // mapping_idc polynomial
    writer.ue(0); // poly_order_minus1
    writer.bit(0); // linear_interp_flag
    for (let coef = 0; coef < 2; coef += 1) {
      writer.se(0);
      writer.bitsN(0, 23);
    }
  }
  if (profile === 7) {
    for (let component = 0; component < 3; component += 1) {
      writer.bitsN(mel ? 0 : component === 0 ? 5 : 0, 10); // nlq_offset
      writer.ue(mel ? 1 : component === 0 ? 2 : 1); // vdr_in_max_int
      writer.bitsN(0, 23); // vdr_in_max
      writer.ue(0); // slope_int
      writer.bitsN(0, 23); // slope
      writer.ue(0); // threshold_int
      writer.bitsN(0, 23); // threshold
    }
  }
  // vdr_dm_data: uncompressed baseline fields
  writer.ue(0);
  writer.ue(0);
  writer.ue(0);
  for (let index = 0; index < 9; index += 1) writer.bitsN(0, 16);
  for (let index = 0; index < 3; index += 1) writer.bitsN(0, 32);
  for (let index = 0; index < 9; index += 1) writer.bitsN(0, 16);
  writer.bitsN(65535, 16);
  writer.bitsN(0, 16);
  writer.bitsN(0, 16);
  writer.bitsN(0, 32);
  writer.bitsN(12, 5);
  writer.bitsN(0, 2);
  writer.bitsN(0, 2);
  writer.bitsN(1, 2);
  writer.bitsN(0, 12);
  writer.bitsN(0, 12);
  writer.bitsN(42, 10);
  // CM v2.9 with 0 blocks
  writer.ue(0);
  writer.align();
  if (cmv40) {
    writer.ue(1);
    writer.align();
    writer.ue(3); // block length bytes
    writer.bitsN(254, 8);
    writer.bitsN(0, 24);
  }
  writer.align();
  const payload = writer.bytes();
  const crc = crc32Mpeg2(payload.subarray(1));
  const out = new Uint8Array(payload.length + 5);
  out.set(payload);
  out[payload.length] = (crc >>> 24) & 0xff;
  out[payload.length + 1] = (crc >>> 16) & 0xff;
  out[payload.length + 2] = (crc >>> 8) & 0xff;
  out[payload.length + 3] = crc & 0xff;
  out[payload.length + 4] = 0x80;
  const escaped = [];
  let zeros = 0;
  for (const byte of out) {
    if (zeros >= 2 && byte <= 3) {
      escaped.push(0x03);
      zeros = 0;
    }
    escaped.push(byte);
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return Uint8Array.from(escaped);
}

test("CRC32/MPEG-2 matches the standard check value", () => {
  const text = new TextEncoder().encode("123456789");
  assert.equal(crc32Mpeg2(text), 0x0376e6e7);
});

test("RPU parser derives profile, enhancement layer and CM version from raw NAL", () => {
  const p8 = buildRpu({ profile: 8, cmv40: true });
  assert.deepEqual(parseDolbyVisionRpu(new Uint8Array([0x7c, 0x01, ...p8])), {
    profile: 8,
    enhancementLayer: null,
    cmVersion: "CMv4.0"
  });
  const p7Mel = buildRpu({ profile: 7, mel: true });
  assert.deepEqual(parseDolbyVisionRpu(new Uint8Array([0x7c, 0x01, ...p7Mel])), {
    profile: 7,
    enhancementLayer: "MEL",
    cmVersion: "CMv2.9"
  });
  const p7Fel = buildRpu({ profile: 7, mel: false });
  assert.deepEqual(parseDolbyVisionRpu(new Uint8Array([0x7c, 0x01, ...p7Fel])), {
    profile: 7,
    enhancementLayer: "FEL",
    cmVersion: "CMv2.9"
  });
  const corrupted = new Uint8Array([0x7c, 0x01, ...p8]);
  corrupted[corrupted.length - 6] ^= 0xff;
  assert.equal(parseDolbyVisionRpu(corrupted), null);
});

test("RPU sample inspection finds NAL 62 in Annex-B and length-delimited samples", () => {
  const rpu = buildRpu({ profile: 8, cmv40: true });
  const rpuNal = new Uint8Array([0x7c, 0x01, ...rpu]);
  const idrNal = new Uint8Array([0x26, 0x01, 0x11, 0x22]);
  const annexB = new Uint8Array([
    0, 0, 0, 1, ...idrNal,
    0, 0, 1, ...rpuNal
  ]);
  assert.deepEqual(inspectDolbyVisionRpuInSample(annexB, { nalFormat: 0 }), {
    profile: 8,
    enhancementLayer: null,
    cmVersion: "CMv4.0"
  });
  const lengthDelimited = new Uint8Array([
    0, 0, 0, idrNal.length, ...idrNal,
    0, 0, 0, rpuNal.length, ...rpuNal
  ]);
  assert.deepEqual(
    inspectDolbyVisionRpuInSample(lengthDelimited, { nalFormat: 1, nalLengthFieldLength: 4 }),
    { profile: 8, enhancementLayer: null, cmVersion: "CMv4.0" }
  );
  assert.deepEqual(parseDolbyVisionConfigBox(new Uint8Array([1, 0, 0x0e, 0x1e, 0x60])), {
    majorVersion: 1,
    minorVersion: 0,
    profile: 7,
    blSignalCompatibilityId: 6
  });
});

test("MP4 header scan finds dvcC/dvvC configuration boxes", () => {
  const moov = new Uint8Array([
    0, 0, 0, 4, 0x66, 0x74, 0x79, 0x70, // ftyp
    0, 0, 0, 17, 0x64, 0x76, 0x63, 0x43, // dvcC box size 17
    1, 0, 0x0e, 0x1e, 0x60, 0, 0, 0, 0
  ]);
  assert.deepEqual(findDolbyVisionConfigInMp4(moov), {
    majorVersion: 1,
    minorVersion: 0,
    profile: 7,
    blSignalCompatibilityId: 6
  });
  assert.equal(findDolbyVisionConfigInMp4(new Uint8Array([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70])), null);
});
