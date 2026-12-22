/**
 * hls.js audio stream controller that plays separate audio renditions `delayMs` later than the
 * video (earlier when negative). TVs expose no audio delay, but hls.js places these segments on the
 * timeline itself, from the video's initial timestamp: moving that reference moves the audio.
 * Audio muxed with the video never goes through this controller and is left alone.
 *
 * shortcut: a positive delay leaves no audio before it, so hls.js starts playback there; fill the
 * gap with silence if streams with long offsets need their first seconds.
 */
export function createDelayedAudioStreamController(Hls, { delayMs, appliesTo = null }) {
  const Base = Hls?.DefaultConfig?.audioStreamController;
  if (!Base || !delayMs) {
    return null;
  }
  const delaySeconds = delayMs / 1000;
  const shiftedDetails = new WeakSet();

  return class DelayedAudioStreamController extends Base {
    delayForTrack(trackId) {
      const track = this.levels?.[trackId];
      if (!track) {
        return 0;
      }
      return !appliesTo || appliesTo(track.attrs?.LANGUAGE || "") ? delaySeconds : 0;
    }

    delayedTimestamps(timestamps) {
      const delay = this.delayForTrack(this.trackId);
      return delay
        ? timestamps.map(
            (entry) => entry && { ...entry, baseTime: entry.baseTime - delay * entry.timescale }
          )
        : timestamps;
    }

    onInitPtsFound(event, data) {
      if (data.id !== "main") {
        super.onInitPtsFound(event, data);
        return;
      }
      this.videoTimestamps = data.timestampOffsets;
      super.onInitPtsFound(event, {
        ...data,
        timestampOffsets: this.delayedTimestamps(data.timestampOffsets)
      });
    }

    onAudioTrackLoaded(event, data) {
      const { details } = data;
      const delay = this.delayForTrack(data.id);
      // Live playlists are aligned by hls.js on every refresh.
      if (delay && !details.live && !shiftedDetails.has(details)) {
        shiftedDetails.add(details);
        details.fragments.forEach((fragment) => fragment.setStart(fragment.start + delay));
      }
      // The selected track may have changed since the video timestamps were found.
      if (this.videoTimestamps) {
        this.initPTS = this.delayedTimestamps(this.videoTimestamps);
      }
      super.onAudioTrackLoaded(event, data);
    }
  };
}
