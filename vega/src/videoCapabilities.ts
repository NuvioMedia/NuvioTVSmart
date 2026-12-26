import {
  AudioDecoderConfig,
  AudioFormat,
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

// The widest video the decoders of a codec declare, or no limit when they declare none.
export function maxDecoderWidth(codec: string | null): number {
  const mime = codec === "hevc" ? CodecMimeType.MIME_HEVC : CodecMimeType.MIME_AVC;
  if (codec !== "hevc" && codec !== "avc") return Infinity;
  try {
    const config = new VideoDecoderConfig();
    config.mediaFormat = new MediaFormat(mime);
    const widths = KeplerMediaDescriptor.queryMediaCapabilitiesSync(config).flatMap(
      (decoder: any) =>
        (decoder.videoFormatCapabilities?.resolutions || []).map(({ width }: any) => width)
    );
    return Math.max(...widths) > 0 ? Math.max(...widths) : Infinity;
  } catch {
    return Infinity;
  }
}

// Query again for each source: the connected TV or receiver can change.
export function audioSupported(codec: string, channels?: number): boolean | null {
  const format =
    codec === "ac3"
      ? CodecMimeType.MIME_AC3
      : codec === "eac3"
        ? CodecMimeType.MIME_EAC3
        : CodecMimeType.MIME_AAC;
  try {
    const config = new AudioDecoderConfig();
    config.mediaFormat = new MediaFormat(format);
    if (channels) {
      const audio = new AudioFormat();
      audio.channelCount = channels;
      audio.sampleRate = 48000;
      config.audioFormat = audio;
    }
    return KeplerMediaDescriptor.queryMediaCapabilitiesSync(config).length > 0;
  } catch {
    return null;
  }
}
