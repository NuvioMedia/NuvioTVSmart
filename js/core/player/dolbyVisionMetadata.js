// Android DolbyVisionRpuMetadata / DolbyVisionMetadataFormatter.
// Detection uses only metadata the TV pipeline already reported; no native probe.

export const DV_ENHANCEMENT_LAYER = Object.freeze({ MEL: "MEL", FEL: "FEL" });
export const DV_CM_VERSION = Object.freeze({ CMV2_9: "CMv2.9", CMV4_0: "CMv4.0" });

const COLOR_TRANSFER_SDR = 1;
const COLOR_TRANSFER_ST2084 = 2;
const COLOR_TRANSFER_HLG = 3;
const DV_CODEC_PROFILE = /^(?:dvhe|dvh1|dvav|dva1|dav1)\.(\d+)\./;

export function dolbyVisionRpuFromPackedResult(packed) {
  const value = Number(packed);
  if (!Number.isFinite(value) || value < 0) return null;
  const profile = value & 0xff;
  if (profile <= 0) return null;
  const elType = (value >>> 8) & 0x0f;
  const enhancementLayer =
    elType === 1 ? DV_ENHANCEMENT_LAYER.MEL : elType === 2 ? DV_ENHANCEMENT_LAYER.FEL : null;
  const cm = (value >>> 12) & 0x0f;
  const cmVersion = cm === 1 ? DV_CM_VERSION.CMV2_9 : cm === 2 ? DV_CM_VERSION.CMV4_0 : null;
  return { profile, enhancementLayer, cmVersion };
}

export function parseDolbyVisionBlSignalCompatibilityId(configBytes) {
  const bytes =
    configBytes instanceof Uint8Array
      ? configBytes
      : configBytes instanceof ArrayBuffer
        ? new Uint8Array(configBytes)
        : Array.isArray(configBytes)
          ? Uint8Array.from(configBytes)
          : null;
  if (!bytes || bytes.length < 5) return null;
  return (bytes[4] >>> 4) & 0x0f;
}

export function parseDolbyVisionProfileFromCodec(codecs) {
  const raw = String(codecs ?? "").trim().toLowerCase();
  if (!raw) return null;
  const match = raw.match(DV_CODEC_PROFILE);
  if (!match) return null;
  const profile = Number(match[1]);
  return Number.isInteger(profile) && profile > 0 ? profile : null;
}

export function isNonDolbyVisionHevcDecoder(decoderName, supportsDolbyVision = null) {
  const lower = String(decoderName ?? "").trim().toLowerCase();
  if (!lower) return false;
  if (typeof supportsDolbyVision === "boolean") return !supportsDolbyVision;
  const isDvDecoder =
    lower.includes("dolby") ||
    lower.includes("dovi") ||
    lower.includes("dvhe") ||
    lower.includes("dvh1") ||
    lower.includes(".dv.");
  if (isDvDecoder) return false;
  return lower.includes("hevc") || lower.includes("h265") || lower.includes("h.265");
}

export function formatDolbyVisionStreamInfoLabel({
  rpuMetadata = null,
  sourceProfile = null,
  blSignalCompatibilityId = null,
  activeVideoMimeType = null,
  activeVideoCodecs = null,
  colorTransfer = null,
  convertedToDv81 = false,
  playingBaseLayerFallback = false,
  conversionMode = null,
  activeVideoDecoderName = null
} = {}) {
  const parsedSource = Number(sourceProfile);
  const effectiveProfile =
    Number(rpuMetadata?.profile) > 0
      ? Number(rpuMetadata.profile)
      : Number.isInteger(parsedSource) && parsedSource > 0
        ? parsedSource
        : parseDolbyVisionProfileFromCodec(activeVideoCodecs);
  if (!effectiveProfile) return null;

  let profilePart;
  if (effectiveProfile === 7) {
    const elLabel = rpuMetadata?.enhancementLayer || null;
    profilePart = elLabel ? `Profile 7 ${elLabel}` : "Profile 7";
  } else if (effectiveProfile === 8) {
    const compat = Number(blSignalCompatibilityId);
    let subProfile;
    if (compat === 1) subProfile = "8.1";
    else if (compat === 2) subProfile = "8.2";
    else if (compat === 4) subProfile = "8.4";
    else if (Number(colorTransfer) === COLOR_TRANSFER_ST2084) subProfile = "8.1";
    else if (Number(colorTransfer) === COLOR_TRANSFER_HLG) subProfile = "8.4";
    else if (Number(colorTransfer) === COLOR_TRANSFER_SDR) subProfile = "8.2";
    else subProfile = "8";
    profilePart = `Profile ${subProfile}`;
  } else {
    profilePart = `Profile ${effectiveProfile}`;
  }

  const mime = String(activeVideoMimeType ?? "").trim().toLowerCase();
  const isPlayingHevcBaseLayer =
    mime === "video/hevc" ||
    mime === "video/h265" ||
    (playingBaseLayerFallback && effectiveProfile === 7) ||
    isNonDolbyVisionHevcDecoder(activeVideoDecoderName);

  let targetSuffix = "";
  if (isPlayingHevcBaseLayer) {
    let fallbackFormat;
    if (Number(colorTransfer) === COLOR_TRANSFER_HLG) fallbackFormat = "HLG";
    else if (Number(colorTransfer) === COLOR_TRANSFER_SDR) fallbackFormat = "SDR";
    else if (Number(colorTransfer) === COLOR_TRANSFER_ST2084) fallbackFormat = "HDR10";
    else {
      const compat = Number(blSignalCompatibilityId);
      fallbackFormat = compat === 4 ? "HLG" : compat === 2 ? "SDR" : "HDR10";
    }
    targetSuffix = ` → ${fallbackFormat}`;
  } else if (convertedToDv81 && Number(conversionMode) !== 0) {
    const conversion = Number(conversionMode);
    const targetProfile = conversion === 3 ? "8.4" : "8.1";
    if (effectiveProfile !== 8 || targetProfile === "8.4") {
      targetSuffix = ` → ${targetProfile}`;
    }
  }

  const cmSuffix = rpuMetadata?.cmVersion ? ` · ${rpuMetadata.cmVersion}` : "";
  return `${profilePart}${targetSuffix}${cmSuffix}`;
}

export function formatDolbyVisionDiagnosticsSourceProfile(
  sourceProfile = null,
  enhancementLayer = null,
  cmVersion = null
) {
  const profile = String(sourceProfile ?? "").trim() || null;
  const el = String(enhancementLayer ?? "").trim() || null;
  const cm = String(cmVersion ?? "").trim() || null;
  if (!profile && !el && !cm) return null;
  let head;
  if (profile && el) head = `${profile} (${el})`;
  else if (profile) head = profile;
  else head = el;
  if (head && cm) return `${head} · ${cm}`;
  if (head) return head;
  return cm;
}

// ── Pure JS Dolby Vision RPU metadata inspection (libdovi-compatible subset) ──

const CRC32_MPEG2_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index << 24;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 0x80000000) !== 0 ? ((value << 1) ^ 0x04c11db7) >>> 0 : (value << 1) >>> 0;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32Mpeg2(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index += 1) {
    crc = ((crc << 8) ^ CRC32_MPEG2_TABLE[((crc >>> 24) ^ data[index]) & 0xff]) >>> 0;
  }
  return crc >>> 0;
}

class RpuBitReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.bitPosition = 0;
  }
  remainingBits() {
    return this.bytes.length * 8 - this.bitPosition;
  }
  get position() {
    return this.bitPosition;
  }
  readBit() {
    if (this.bitPosition >= this.bytes.length * 8) throw new Error("RPU bitstream exhausted");
    const byte = this.bytes[this.bitPosition >> 3];
    const bit = (byte >> (7 - (this.bitPosition & 7))) & 1;
    this.bitPosition += 1;
    return bit;
  }
  readBits(count) {
    let value = 0;
    for (let index = 0; index < count; index += 1) {
      value = value * 2 + this.readBit();
    }
    return value;
  }
  readUE() {
    let leadingZeros = 0;
    while (this.readBit() === 0) {
      leadingZeros += 1;
      if (leadingZeros > 31) throw new Error("Invalid RPU Exp-Golomb code");
    }
    if (leadingZeros === 0) return 0;
    const rest = this.readBits(leadingZeros);
    const value = Math.pow(2, leadingZeros) - 1 + rest;
    return value;
  }
  readSE() {
    const value = this.readUE();
    return value % 2 === 1 ? (value + 1) / 2 : -(value / 2);
  }
  readVar(bits) {
    return bits > 0 ? this.readBits(bits) : 0;
  }
  skipBits(count) {
    if (count < 0 || this.bitPosition + count > this.bytes.length * 8) {
      throw new Error("RPU bitstream exhausted");
    }
    this.bitPosition += count;
  }
  byteAligned() {
    return this.bitPosition % 8 === 0;
  }
  alignToByte() {
    while (!this.byteAligned()) {
      if (this.readBit() !== 0) throw new Error("Non-zero RPU alignment bit");
    }
  }
}

function trimRpuNalBytes(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || []);
  if (bytes.length >= 5) {
    const start = [bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]];
    if (start[0] === 0 && start[1] === 0 && start[2] === 0 && start[3] === 1 && start[4] === 25) {
      return bytes.subarray(4);
    }
    if (start[0] === 0 && start[1] === 0 && start[2] === 1 && start[3] === 25 && start[4] === 8) {
      return bytes.subarray(3);
    }
    if (
      (start[0] === 0 && start[1] === 1 && start[2] === 25 && start[3] === 8 && start[4] === 9) ||
      (start[0] === 124 && start[1] === 1 && start[2] === 25 && start[3] === 8 && start[4] === 9)
    ) {
      return bytes.subarray(2);
    }
  }
  if (bytes.length >= 5 && bytes[0] === 1 && bytes[1] === 25 && bytes[2] === 8 && bytes[3] === 9) {
    return bytes.subarray(1);
  }
  if (bytes.length >= 2 && bytes[0] === 25 && bytes[1] === 8) {
    return bytes;
  }
  throw new Error("Invalid RPU data start bytes");
}

function clearRpuEmulationPrevention(bytes) {
  const output = [];
  let zeroCount = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index];
    if (zeroCount >= 2 && byte === 0x03) {
      zeroCount = 0;
      continue;
    }
    output.push(byte);
    zeroCount = byte === 0 ? zeroCount + 1 : 0;
  }
  return Uint8Array.from(output);
}

function parseRpuHeader(reader) {
  const rpuType = reader.readBits(6);
  if (rpuType !== 2) throw new Error("Invalid RPU type");
  const header = {
    rpuType,
    rpuFormat: reader.readBits(11),
    vdrRpuProfile: reader.readBits(4),
    vdrRpuLevel: reader.readBits(4),
    vdrSeqInfoPresent: reader.readBit() === 1,
    chromaResamplingExplicitFilter: false,
    coefficientDataType: 0,
    coefficientLog2DenomLength: 0,
    vdrRpuNormalizedIdc: 0,
    blVideoFullRangeFlag: false,
    blBitDepthMinus8: 0,
    elBitDepthMinus8: 0,
    vdrBitDepthMinus8: 0,
    spatialResamplingFilterFlag: false,
    reservedZero3Bits: 0,
    elSpatialResamplingFilterFlag: false,
    disableResidualFlag: false,
    vdrDmMetadataPresentFlag: false,
    usePrevVdrRpuFlag: false
  };
  if (header.vdrSeqInfoPresent) {
    header.chromaResamplingExplicitFilter = reader.readBit() === 1;
    header.coefficientDataType = reader.readBits(2);
    let coefficientLog2Denom = 0;
    if (header.coefficientDataType === 0) {
      coefficientLog2Denom = reader.readUE();
    }
    header.vdrRpuNormalizedIdc = reader.readBits(2);
    header.blVideoFullRangeFlag = reader.readBit() === 1;
    if ((header.rpuFormat & 0x700) === 0) {
      header.blBitDepthMinus8 = reader.readUE();
      const elDepthAndExt = reader.readUE();
      header.elBitDepthMinus8 = elDepthAndExt & 0xff;
      header.vdrBitDepthMinus8 = reader.readUE();
      header.spatialResamplingFilterFlag = reader.readBit() === 1;
      header.reservedZero3Bits = reader.readBits(3);
      header.elSpatialResamplingFilterFlag = reader.readBit() === 1;
      header.disableResidualFlag = reader.readBit() === 1;
    }
    header.coefficientLog2DenomLength =
      header.coefficientDataType === 0
        ? coefficientLog2Denom
        : header.coefficientDataType === 1
          ? 32
          : 0;
    if (![0, 1].includes(header.coefficientDataType)) {
      throw new Error("Invalid coefficient_data_type");
    }
  }
  header.vdrDmMetadataPresentFlag = reader.readBit() === 1;
  header.usePrevVdrRpuFlag = reader.readBit() === 1;
  if (header.usePrevVdrRpuFlag) reader.readUE();
  return header;
}

function headerProfile(header) {
  if (header.vdrRpuProfile === 0 && header.blVideoFullRangeFlag) return 5;
  if (header.vdrRpuProfile === 1) {
    if (header.elSpatialResamplingFilterFlag && !header.disableResidualFlag) {
      return header.vdrBitDepthMinus8 === 4 ? 7 : 4;
    }
    return 8;
  }
  return 0;
}

function parseRpuMapping(reader, header) {
  const mapping = {
    nlqMethodIdc: null,
    nlqNumPivotsMinus2: null,
    nlq: null
  };
  reader.readUE(); // vdr_rpu_id
  reader.readUE(); // mapping_color_space
  reader.readUE(); // mapping_chroma_format_idc
  const blBitDepth = (header.blBitDepthMinus8 + 8) >>> 0;
  const numPivots = [];
  for (let component = 0; component < 3; component += 1) {
    const numPivotsMinus2 = reader.readUE();
    if (numPivotsMinus2 >= 8) throw new Error("Invalid reshaping pivots");
    const count = numPivotsMinus2 + 2;
    numPivots.push(count);
    for (let pivot = 0; pivot < count; pivot += 1) reader.readVar(blBitDepth);
  }
  if ((header.rpuFormat & 0x700) === 0 && !header.disableResidualFlag) {
    const nlqMethodIdc = reader.readBits(3);
    if (nlqMethodIdc !== 0) throw new Error("Unsupported NLQ method");
    mapping.nlqMethodIdc = nlqMethodIdc;
    mapping.nlqNumPivotsMinus2 = 0;
    for (let pivot = 0; pivot < 2; pivot += 1) reader.readVar(blBitDepth);
  }
  reader.readUE(); // num_x_partitions_minus1
  reader.readUE(); // num_y_partitions_minus1
  const coefficientLength = header.coefficientLog2DenomLength;
  for (let component = 0; component < 3; component += 1) {
    const pieces = numPivots[component] - 1;
    for (let piece = 0; piece < pieces; piece += 1) {
      const mappingIdc = reader.readUE();
      if (mappingIdc === 0) {
        const polyOrderMinus1 = reader.readUE();
        if (polyOrderMinus1 > 1) throw new Error("Invalid polynomial order");
        const linearInterpFlag = polyOrderMinus1 === 0 ? reader.readBit() === 1 : false;
        if (polyOrderMinus1 === 0 && linearInterpFlag) {
          throw new Error("Linear interpolation not supported");
        }
        const coefCount = polyOrderMinus1 + 2;
        for (let coef = 0; coef < coefCount; coef += 1) {
          if (header.coefficientDataType === 0) reader.readSE();
          reader.readVar(coefficientLength);
        }
      } else if (mappingIdc === 1) {
        const mmrOrderMinus1 = reader.readBits(2);
        if (mmrOrderMinus1 > 2) throw new Error("Invalid MMR order");
        if (header.coefficientDataType === 0) reader.readSE();
        reader.readVar(coefficientLength);
        const orders = mmrOrderMinus1 + 1;
        for (let order = 0; order < orders; order += 1) {
          for (let coefficient = 0; coefficient < 7; coefficient += 1) {
            if (header.coefficientDataType === 0) reader.readSE();
            reader.readVar(coefficientLength);
          }
        }
      } else {
        throw new Error("Invalid mapping_idc");
      }
    }
  }
  if (mapping.nlqMethodIdc != null) {
    const nlq = {
      nlqOffset: [],
      vdrInMaxInt: [],
      vdrInMax: [],
      linearDeadzoneSlopeInt: [],
      linearDeadzoneSlope: [],
      linearDeadzoneThresholdInt: [],
      linearDeadzoneThreshold: []
    };
    const elBitDepth = (header.elBitDepthMinus8 + 8) >>> 0;
    for (let component = 0; component < 3; component += 1) {
      nlq.nlqOffset.push(reader.readVar(elBitDepth));
      nlq.vdrInMaxInt.push(
        header.coefficientDataType === 0 ? reader.readUE() : 0
      );
      nlq.vdrInMax.push(reader.readVar(coefficientLength));
      if (mapping.nlqMethodIdc === 0) {
        nlq.linearDeadzoneSlopeInt.push(
          header.coefficientDataType === 0 ? reader.readUE() : 0
        );
        nlq.linearDeadzoneSlope.push(reader.readVar(coefficientLength));
        nlq.linearDeadzoneThresholdInt.push(
          header.coefficientDataType === 0 ? reader.readUE() : 0
        );
        nlq.linearDeadzoneThreshold.push(reader.readVar(coefficientLength));
      }
    }
    mapping.nlq = nlq;
  }
  return mapping;
}

function mappingEnhancementLayer(mapping, profile) {
  if (profile !== 7 || !mapping?.nlq) return null;
  const nlq = mapping.nlq;
  const all = (list, value) => list.length === 3 && list.every((entry) => entry === value);
  const isMel =
    all(nlq.nlqOffset, 0) &&
    all(nlq.vdrInMaxInt, 1) &&
    all(nlq.vdrInMax, 0) &&
    all(nlq.linearDeadzoneSlopeInt, 0) &&
    all(nlq.linearDeadzoneSlope, 0) &&
    all(nlq.linearDeadzoneThresholdInt, 0) &&
    all(nlq.linearDeadzoneThreshold, 0);
  return isMel ? DV_ENHANCEMENT_LAYER.MEL : DV_ENHANCEMENT_LAYER.FEL;
}

function skipCmBlocks(reader) {
  const levels = [];
  const numBlocks = reader.readUE();
  if (numBlocks > 64) throw new Error("Too many CM extension blocks");
  reader.alignToByte();
  for (let index = 0; index < numBlocks; index += 1) {
    const blockLengthBytes = reader.readUE();
    const level = reader.readBits(8);
    levels.push(level);
    reader.skipBits(blockLengthBytes * 8);
  }
  return levels;
}

function parseVdrDmData(reader, header) {
  const compressed = header.reservedZero3Bits === 1;
  reader.readUE(); // affected_dm_metadata_id
  reader.readUE(); // current_dm_metadata_id
  reader.readUE(); // scene_refresh_flag
  if (!compressed) {
    for (let index = 0; index < 9; index += 1) reader.skipBits(16);
    for (let index = 0; index < 3; index += 1) reader.skipBits(32);
    for (let index = 0; index < 9; index += 1) reader.skipBits(16);
    reader.skipBits(16 + 16 + 16 + 32); // signal eotf fields
    reader.skipBits(5 + 2 + 2 + 2);
    reader.skipBits(12 + 12 + 10);
  }
  let cmv29Levels = [];
  let cmv40Levels = [];
  if (reader.remainingBits() >= 8) {
    cmv29Levels = skipCmBlocks(reader);
  }
  if (reader.remainingBits() >= 56) {
    cmv40Levels = skipCmBlocks(reader);
  }
  const cmv40 = cmv40Levels.some((level) => [254, 3, 8, 9, 10, 11].includes(level));
  return {
    cmVersion: cmv40 ? DV_CM_VERSION.CMV4_0 : DV_CM_VERSION.CMV2_9
  };
}

/** Parse a Dolby Vision RPU NAL (Annex-B, UT35, or UNSPEC62) into metadata. */
export function parseDolbyVisionRpu(value, { verifyCrc = true } = {}) {
  try {
    const trimmed = trimRpuNalBytes(value);
    const rpuData = clearRpuEmulationPrevention(trimmed);
    let end = rpuData.length;
    while (end > 0 && rpuData[end - 1] === 0) end -= 1;
    if (end < 7) return null;
    if (rpuData[end - 1] !== 0x80) return null;
    const crcStart = end - 5;
    if (verifyCrc) {
      const computed = crc32Mpeg2(rpuData.subarray(1, crcStart));
      const received =
        ((rpuData[crcStart] << 24) |
          (rpuData[crcStart + 1] << 16) |
          (rpuData[crcStart + 2] << 8) |
          rpuData[crcStart + 3]) >>>
        0;
      if (computed !== received) return null;
    }
    const reader = new RpuBitReader(rpuData.subarray(0, end));
    const prefix = reader.readBits(8);
    if (prefix !== 25) return null;
    const header = parseRpuHeader(reader);
    const profile = headerProfile(header);
    if (!profile) return null;
    const mapping = header.usePrevVdrRpuFlag ? null : parseRpuMapping(reader, header);
    const enhancementLayer = mappingEnhancementLayer(mapping, profile);
    let cmVersion = null;
    if (header.vdrDmMetadataPresentFlag) {
      const dm = parseVdrDmData(reader, header);
      cmVersion = dm.cmVersion;
    }
    return { profile, enhancementLayer, cmVersion };
  } catch (_) {
    return null;
  }
}

function nalUnitType(bytes, offset) {
  return (bytes[offset] >> 1) & 0x3f;
}

function inspectLengthDelimitedSample(bytes, lengthFieldLength) {
  if (!(lengthFieldLength >= 1 && lengthFieldLength <= 4)) return null;
  let position = 0;
  while (position + lengthFieldLength <= bytes.length) {
    let nalSize = 0;
    for (let index = 0; index < lengthFieldLength; index += 1) {
      nalSize = nalSize * 256 + bytes[position + index];
    }
    const nalStart = position + lengthFieldLength;
    if (nalSize <= 0 || nalStart + nalSize > bytes.length) return null;
    if (nalSize >= 2 && nalUnitType(bytes, nalStart) === 62) {
      const metadata = parseDolbyVisionRpu(bytes.subarray(nalStart, nalStart + nalSize));
      if (metadata) return metadata;
    }
    position = nalStart + nalSize;
  }
  return null;
}

function findAnnexBStartCode(bytes, from) {
  let index = from;
  while (index + 2 < bytes.length) {
    if (bytes[index] === 0 && bytes[index + 1] === 0) {
      if (bytes[index + 2] === 1) return index;
      if (index + 3 < bytes.length && bytes[index + 2] === 0 && bytes[index + 3] === 1) {
        return index;
      }
    }
    index += 1;
  }
  return -1;
}

function inspectAnnexBSample(bytes) {
  let scan = 0;
  while (scan < bytes.length) {
    const startCode = findAnnexBStartCode(bytes, scan);
    if (startCode < 0) break;
    const scLength =
      startCode + 3 < bytes.length &&
      bytes[startCode] === 0 &&
      bytes[startCode + 1] === 0 &&
      bytes[startCode + 2] === 0 &&
      bytes[startCode + 3] === 1
        ? 4
        : 3;
    const nalBegin = startCode + scLength;
    const next = findAnnexBStartCode(bytes, nalBegin + 2);
    const nalEnd = next < 0 ? bytes.length : next;
    if (nalBegin < nalEnd && nalUnitType(bytes, nalBegin) === 62) {
      const metadata = parseDolbyVisionRpu(bytes.subarray(nalBegin, nalEnd));
      if (metadata) return metadata;
    }
    scan = nalEnd;
  }
  return null;
}

/** Inspect the first Dolby Vision RPU in an HEVC sample (Annex-B or length-delimited). */
export function inspectDolbyVisionRpuInSample(
  sample,
  { nalFormat = 0, nalLengthFieldLength = 4, offset = 0, length = null } = {}
) {
  const all = sample instanceof Uint8Array ? sample : new Uint8Array(sample || []);
  const start = Math.max(0, Number(offset) || 0);
  const end = length == null ? all.length : Math.min(all.length, start + Number(length));
  const bytes = all.subarray(start, end);
  if (!bytes.length) return null;
  if (Number(nalFormat) === 1) {
    const result = inspectLengthDelimitedSample(bytes, Number(nalLengthFieldLength) || 0);
    if (result) return result;
  }
  return inspectAnnexBSample(bytes);
}

export function parseDolbyVisionConfigBox(configBytes) {
  const bytes =
    configBytes instanceof Uint8Array
      ? configBytes
      : ArrayBuffer.isView(configBytes)
        ? new Uint8Array(configBytes.buffer, configBytes.byteOffset, configBytes.byteLength)
        : configBytes instanceof ArrayBuffer
          ? new Uint8Array(configBytes)
          : Array.isArray(configBytes)
            ? Uint8Array.from(configBytes)
            : null;
  if (!bytes || bytes.length < 5) return null;
  const profile = (bytes[2] >>> 1) & 0x7f;
  return {
    majorVersion: bytes[0],
    minorVersion: bytes[1],
    profile: profile > 0 ? profile : null,
    blSignalCompatibilityId: (bytes[4] >>> 4) & 0x0f
  };
}


/** Finds the first dvcC/dvvC configuration box payload in an MP4 header buffer. */
export function findDolbyVisionConfigInMp4(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || []);
  for (let index = 0; index + 12 <= bytes.length; index += 1) {
    const tag = String.fromCharCode(bytes[index], bytes[index + 1], bytes[index + 2], bytes[index + 3]);
    if (tag !== "dvcC" && tag !== "dvvC") continue;
    const boxStart = index - 4;
    if (boxStart < 0) continue;
    const size =
      bytes[boxStart] * 0x1000000 +
      (bytes[boxStart + 1] << 16) +
      (bytes[boxStart + 2] << 8) +
      bytes[boxStart + 3];
    const payloadStart = index + 4;
    const payloadEnd = size >= 8 ? Math.min(bytes.length, boxStart + size) : Math.min(bytes.length, payloadStart + 5);
    return parseDolbyVisionConfigBox(bytes.subarray(payloadStart, payloadEnd));
  }
  return null;
}
