import * as internals from "./playerScreenContext.js";

const TRACK_LIST_MAX_WAIT_MS = 2500;

// A file whose preferred audio needs converting was opened twice: as it is, only to
// find that out and stop, and then converted. Read its track list first and, when
// the choice is already certain, open the converted file at the resume position.
export function createPlayerScreenDirectConversionMethods() {
  const {
    PlayerController,
    Environment,
    getAuthoritativeAudioCodecValue,
    localMediaTracksRepository
  } = internals;

  return {
    // Resolves the function that starts the conversion in place of the original
    // source, or null when playback has to start the usual way.
    async prepareDirectAudioConversion() {
      this.directConversionStartSeconds = null;
      const restore = this.pendingPlaybackRestore;
      const startSeconds = Number(restore?.timeSeconds || 0);
      const positionUnknown = Boolean(
        restore && !(startSeconds > 0) && Number(restore.progressPercent || 0) > 0
      );
      const filename = this.getCurrentStreamFilenameHint();
      const probeUrl = this.getTrackProbeUrl();
      if (
        !Environment.isWebOS() ||
        positionUnknown ||
        !this.canDiscoverEmbeddedAudioTracks() ||
        this.isLivePlayback?.() ||
        this.isPartySynced?.()
      ) {
        return null;
      }
      // Which codecs this TV lacks is known only after asking it.
      await PlayerController.refreshWebOsDeviceInfo();
      if (!PlayerController.mayNeedWebOsAudioConversion(filename)) {
        return null;
      }
      const tracks = await this.readTracksBeforePlayback(probeUrl, filename);
      if (!tracks?.length || this.getTrackProbeUrl() !== probeUrl) {
        return null;
      }
      // webOS 6 refuses an MKV that declares these (#2085): the original has to fail
      // first for the conversion to hide them.
      if (
        tracks.some((track) =>
          /flac|opus/i.test(String(getAuthoritativeAudioCodecValue(track) || ""))
        )
      ) {
        return null;
      }
      this.embeddedAudioTracks = this.normalizeEmbeddedAudioTracks(tracks);
      this.embeddedSubtitleTracks = this.canDiscoverEmbeddedSubtitleTracks()
        ? this.normalizeEmbeddedSubtitleTracks(tracks)
        : [];
      this.lastEmbeddedTrackProbeUrl = probeUrl;
      this.invalidateTrackDialogCaches();
      const option = this.findRememberedAudioOption() || this.findStartupPreferredAudioOption();
      if (
        !option?.requiresAudioConversion ||
        !Number.isFinite(option.entry?.embeddedAudioTrackIndex)
      ) {
        return null;
      }
      return () => {
        this.directConversionStartSeconds = Number.isFinite(startSeconds)
          ? Math.max(0, startSeconds)
          : 0;
        this.startupAudioPreferenceApplying = true;
        try {
          this.applyAudioTrack(option.entryIndex);
        } finally {
          this.startupAudioPreferenceApplying = false;
          this.directConversionStartSeconds = null;
        }
        return Boolean(PlayerController.webOsDtsAudioState);
      };
    },
    async readTracksBeforePlayback(probeUrl, filename) {
      let timer = null;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(resolve, TRACK_LIST_MAX_WAIT_MS, null);
      });
      try {
        const tracks = await Promise.race([
          localMediaTracksRepository.getTracks(probeUrl, { filename }),
          timeout
        ]);
        return tracks || null;
      } catch (_) {
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
    // The converted file opens at the resume position by itself: another seek to it
    // meanwhile would start over.
    isDirectConversionPositioning() {
      const state = PlayerController.webOsDtsAudioState;
      return Boolean(
        state?.startsAtPosition &&
        !state.fallingBack &&
        (state.preparing ||
          state.restoring ||
          state.cancelReload ||
          PlayerController.isWebOsExactSeekInFlight?.())
      );
    }
  };
}
