import {
  CodecMimeType,
  KeplerMediaDescriptor,
  MediaFormat,
  VideoDecoderConfig
} from "@amazon-devices/keplermediadescriptor";

export class UnsupportedVideoCodec extends Error {}

// On Vega OS 2.0 the HD Stick can hang on HEVC without an error event.
// Keep the normal player path if the capability query itself is unavailable.
export function missingHevcDecoder(): boolean {
  try {
    const config = new VideoDecoderConfig();
    config.mediaFormat = new MediaFormat(CodecMimeType.MIME_HEVC);
    return KeplerMediaDescriptor.queryMediaCapabilitiesSync(config).length === 0;
  } catch {
    return false;
  }
}
