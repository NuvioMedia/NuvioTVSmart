import pako from "pako";

// Tizen and webOS share a few MB of Web Storage across the whole app and count
// UTF-16 code units. The per-profile collections envelope is the largest value
// the app stores (repeated add-on URLs and filters across folders and
// profiles), so deflate it before it reaches localStorage; values stay readable
// by any code that checks the wrapper marker and asks this module to unpack.
const PACKED_MARKER = "__profileScopedPacked";
const PACKED_VERSION = 1;
const BASE64_CHUNK_SIZE = 0x8000;

export function isPackedProfileEnvelope(value) {
  return Boolean(
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    value[PACKED_MARKER] === PACKED_VERSION &&
    typeof value.data === "string"
  );
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + BASE64_CHUNK_SIZE));
  }
  return btoa(binary);
}

function base64ToBytes(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function packProfileEnvelope(envelope) {
  const compressed = pako.deflate(JSON.stringify(envelope));
  return {
    [PACKED_MARKER]: PACKED_VERSION,
    data: bytesToBase64(compressed)
  };
}

export function unpackProfileEnvelope(value) {
  if (!isPackedProfileEnvelope(value)) {
    return value;
  }
  const json = pako.inflate(base64ToBytes(value.data), { to: "string" });
  return JSON.parse(json);
}
