/**
 * hls.js appends MP2/MP3 audio without timestamps and puts it at the start of the segment, so sound
 * that begins later than the picture plays early (#2702). This buffer controller uses the time the
 * audio really has in the stream, as hls.js does for AAC and Android for every format.
 */
export function createMpegAudioBufferController(Hls) {
  const Base = Hls?.DefaultConfig?.bufferController;
  if (!Base) {
    return null;
  }
  return class MpegAudioBufferController extends Base {
    onBufferAppending(event, data) {
      const start =
        data.type === "audio" ? data.frag?.elementaryStreams?.audio?.startPTS : undefined;
      if (Number.isFinite(start)) {
        this.mpegAudioStart = { sn: data.frag.sn, start };
      }
      super.onBufferAppending(event, data);
    }

    updateTimestampOffset(sourceBuffer, offset, tolerance, type, sn, cc) {
      const audio = this.mpegAudioStart;
      const isMpegAudio = type === "audio" && this.tracks?.audio?.container === "audio/mpeg";
      super.updateTimestampOffset(
        sourceBuffer,
        isMpegAudio && audio?.sn === sn ? audio.start : offset,
        tolerance,
        type,
        sn,
        cc
      );
    }
  };
}
