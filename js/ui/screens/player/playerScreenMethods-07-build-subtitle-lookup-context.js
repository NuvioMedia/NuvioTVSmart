import { resolveStreamFilename } from "./streamFilename.js";
import * as internals from "./playerScreenContext.js";
import { fetchMatroskaChapters, isMatroskaSource } from "../../../data/repository/matroskaChapters.js";
import { fetchMp4Chapters, isMp4Source } from "../../../data/repository/mp4Chapters.js";
import { chapterSkipIntervals, mergeSkipIntervals } from "../../../core/player/chapterSkipIntervals.js";
import { currentContentEndPercent } from "../../../core/player/playerContentEndPolicy.js";

// Same number of attempts as the Android TV Matroska chapter loader, whose
// transient (timeout) failures get two retries before it gives up.
const MAX_CHAPTER_PROBE_ATTEMPTS = 3;

export function createPlayerScreenMethods07() {
  const {
    parentalGuideRepository,
    skipIntroRepository,
    PlayerSettingsStore,
    TrackPreferencesStore,
    cleanDisplayText,
    normalizeComparableText,
    normalizeTrackLanguageCode,
    inferAudioTrackLanguageKey,
    normalizeItemType,
    isSeriesItemType,
    buildLocalizedParentalWarnings,
    normalizePlayableImdbId,
    normalizePlayableTmdbId,
    normalizePlayableTraktId
  } = internals;

  return {
    buildSubtitleLookupContext() {
      const type = normalizeItemType(this.params?.itemType || "movie");
      const identity = this.buildPlaybackIdentityContext();
      const rawItemId = String(this.params?.itemId || "").trim();
      // The subtitle add-on contract filters on the real id prefix, so keep the
      // full id ("kitsu:1234", "tmdb:550") unless an IMDb id is known.
      const imdbItemId = normalizePlayableImdbId(identity.imdbId);
      const id = imdbItemId || rawItemId || "";
      const currentStream = this.getCurrentStreamCandidate();
      const rawStream = currentStream?.raw || currentStream || {};
      const behaviorHints = {
        ...(rawStream?.behaviorHints || {}),
        ...(currentStream?.behaviorHints || {})
      };

      const activePlaybackUrl = String(this.activePlaybackUrl || "").trim();
      const computedLookup = this.subtitleLookupHash && this.subtitleLookupHash.url === activePlaybackUrl ? this.subtitleLookupHash : null;

      let videoId = null;
      if (type === "series") {
        const routeVideoId = String(this.params?.videoId || "").trim();
        const season = Number(this.params?.season);
        const episode = Number(this.params?.episode);
        // The exact episode id used by the player is authoritative, matching Android TV.
        if (routeVideoId) {
          videoId = routeVideoId;
        } else if (id && Number.isFinite(season) && season > 0 && Number.isFinite(episode) && episode > 0) {
          videoId = `${id}:${season}:${episode}`;
        }
      }

      return {
        type,
        id,
        contentId: rawItemId,
        videoId,
        season: this.params?.season ?? null,
        episode: this.params?.episode ?? null,
        title: this.params?.playerTitle || this.params?.itemTitle || null,
        year: this.params?.playerReleaseYear || this.params?.year || null,
        videoHash:
          behaviorHints.videoHash ||
          currentStream?.videoHash ||
          rawStream.videoHash ||
          computedLookup?.hash ||
          this.params?.videoHash ||
          null,
        videoSize:
          behaviorHints.videoSize ||
          currentStream?.videoSize ||
          rawStream.videoSize ||
          computedLookup?.fileSize ||
          this.params?.videoSize ||
          null,
        filename: resolveStreamFilename(currentStream, this.initialFilenameStreamCandidate, this.params?.filename, computedLookup?.filename)
      };
    },
    buildPlaybackIdentityContext() {
      const itemType = normalizeItemType(this.params?.itemType || "movie");
      const rawImdbId = String(this.params?.imdbId || this.params?.imdb_id || "").trim();
      const rawItemId = String(this.params?.itemId || "").trim();
      const rawVideoId = String(this.params?.videoId || "").trim();
      const seasonRaw = this.params?.season;
      const season = Number(seasonRaw);
      const episode = Number(this.params?.episode || 0);
      const imdbId =
        [normalizePlayableImdbId(rawImdbId), normalizePlayableImdbId(rawVideoId), normalizePlayableImdbId(rawItemId)].find(Boolean) || "";
      const tmdbId =
        [
          normalizePlayableTmdbId(this.params?.tmdbId || this.params?.tmdb_id),
          normalizePlayableTmdbId(rawItemId),
          normalizePlayableTmdbId(rawVideoId)
        ].find(Boolean) || 0;
      const traktId =
        [
          normalizePlayableTraktId(this.params?.traktId || this.params?.trakt_id),
          normalizePlayableTraktId(rawItemId),
          normalizePlayableTraktId(rawVideoId)
        ].find(Boolean) || 0;
      return {
        itemType,
        imdbId,
        tmdbId,
        traktId,
        season: seasonRaw != null && Number.isFinite(season) && season >= 0 ? season : null,
        episode: Number.isFinite(episode) && episode > 0 ? episode : null
      };
    },
    getTrackPreferenceContentId() {
      const identity = this.buildPlaybackIdentityContext();
      const itemId = String(this.params?.itemId || "").trim();
      if (itemId) {
        return itemId;
      }
      if (identity.imdbId) {
        return identity.imdbId;
      }
      if (identity.tmdbId) {
        return `tmdb:${identity.itemType}:${identity.tmdbId}`;
      }
      if (identity.traktId) {
        return `trakt:${identity.itemType}:${identity.traktId}`;
      }
      return "";
    },
    getAudioTrackPreference(entry = {}) {
      const track = entry?.track || {};
      const sourceTrackId = Number(track?.sourceTrackId);
      const trackId =
        [
          track?.trackId,
          Number.isFinite(sourceTrackId) && sourceTrackId >= 0 ? sourceTrackId : null,
          track?.raw?.id,
          track?.id,
          entry?.manifestAudioTrackId
        ]
          .map((value) => cleanDisplayText(value))
          .find(Boolean) || "";
      const name = [track?.name, track?.label, track?.title, entry?.label].map((value) => cleanDisplayText(value)).find(Boolean) || "";
      return {
        language: inferAudioTrackLanguageKey(track, entry),
        ...(track.codec ? { codec: String(track.codec) } : {}),
        ...(track.channels ? { channels: String(track.channels) } : {}),
        name,
        trackId
      };
    },
    getSubtitleTrackPreference(option = {}) {
      const entry = option?.entry || {};
      const track = entry?.track || entry;
      const type = String(option?.sourceType || "")
        .trim()
        .toLowerCase();
      if (type === "off") {
        return { type: "DISABLED" };
      }

      const language =
        [option?.languageKey, entry?.languageKey, track?.lang, track?.language, track?.languageCode]
          .map((value) => cleanDisplayText(value))
          .find(Boolean) || "";
      if (type === "addon") {
        return {
          type: "ADDON",
          language,
          addonId:
            [entry?.subtitleId, track?.id, track?.trackId, track?.raw?.id].map((value) => cleanDisplayText(value)).find(Boolean) || "",
          addonUrl: cleanDisplayText(track?.url || track?.raw?.url || ""),
          addonName: cleanDisplayText(track?.addonName || track?.raw?.addonName || "")
        };
      }

      const sourceTrackId = Number(track?.sourceTrackId);
      return {
        type: "INTERNAL",
        language,
        name:
          [track?.name, track?.label, track?.title, entry?.label, option?.title].map((value) => cleanDisplayText(value)).find(Boolean) ||
          "",
        trackId:
          [
            entry?.manifestSubtitleTrackId,
            track?.trackId,
            Number.isFinite(sourceTrackId) && sourceTrackId >= 0 ? sourceTrackId : null,
            track?.raw?.id,
            track?.id
          ]
            .map((value) => cleanDisplayText(value))
            .find(Boolean) || "",
        isForced: Boolean(option?.isForced)
      };
    },
    rememberSubtitleTrackSelection(option = null) {
      if (!option || !this.trackPreferenceContentId) {
        return;
      }
      const preference = this.getSubtitleTrackPreference(option);
      if (!preference) {
        return;
      }
      TrackPreferencesStore.setSubtitle(this.trackPreferenceContentId, preference);
      this.rememberedSubtitleTrackPreference = { ...preference };
    },
    rememberAudioTrackSelection(preference = null) {
      if (!preference) return;
      this.rememberedAudioTrackPreference = { ...preference };
      if (this.trackPreferenceContentId) TrackPreferencesStore.setAudio(this.trackPreferenceContentId, preference);
    },
    findRememberedAudioOption(preference = this.rememberedAudioTrackPreference) {
      if (!preference) {
        return null;
      }
      const options = this.collectAudioOptionItems().filter((option) => option.supported || option.silent);
      const targetId = normalizeComparableText(preference.trackId || "");
      const targetName = normalizeComparableText(preference.name || "");
      const targetLanguage = normalizeTrackLanguageCode(preference.language || "") || normalizeComparableText(preference.language || "");
      const describe = (option) => {
        const current = this.getAudioTrackPreference(option.entry);
        return {
          id: normalizeComparableText(current.trackId || ""),
          name: normalizeComparableText(current.name || ""),
          language: normalizeTrackLanguageCode(current.language || "") || normalizeComparableText(current.language || "")
        };
      };
      const languageMatchesExactly = (current) => !targetLanguage || current.language === targetLanguage;
      const nameMatches = (current) => !targetName || current.name === targetName || current.name.includes(targetName);

      // Indexes can be reused by a different rendition after a decoder rebuild.
      if ((preference.codec || preference.channels) && (targetLanguage || targetName)) {
        const matches = options.filter((option) => {
          const track = option.entry?.track;
          const current = describe(option);
          return (
            languageMatchesExactly(current) &&
            nameMatches(current) &&
            (!preference.codec || normalizeComparableText(track?.codec || "") === normalizeComparableText(preference.codec)) &&
            (!preference.channels || String(track?.channels) === String(preference.channels))
          );
        });
        if (matches.length) return matches.find((option) => targetId && describe(option).id === targetId) || matches[0];
      }
      if (targetId) {
        const exactId = options.find((option) => {
          const current = describe(option);
          return current.id === targetId && languageMatchesExactly(current) && nameMatches(current);
        });
        if (exactId) {
          return exactId;
        }
      }

      if (targetName) {
        const exactName = options.find((option) => {
          const current = describe(option);
          return current.name === targetName && languageMatchesExactly(current);
        });
        if (exactName) {
          return exactName;
        }
        const containedName = options.find((option) => {
          const current = describe(option);
          return current.name.includes(targetName) && languageMatchesExactly(current);
        });
        if (containedName) {
          return containedName;
        }
      }

      if (!targetLanguage) {
        return null;
      }
      const exactLanguage = options.find((option) => describe(option).language === targetLanguage);
      if (exactLanguage) {
        return exactLanguage;
      }
      const targetBase = targetLanguage.split("-")[0];
      return options.find((option) => describe(option).language.split("-")[0] === targetBase) || null;
    },
    buildScrobbleContext() {
      const identity = this.buildPlaybackIdentityContext();
      const currentSec = this.getPlaybackCurrentSeconds();
      const durationSec = this.getPlaybackDurationSeconds();
      const progress = durationSec > 0 ? Math.min(100, (currentSec / durationSec) * 100) : 0;
      return {
        serverPlayback: this.getCurrentStreamCandidate()?.serverPlayback || this.getCurrentStreamCandidate()?.raw?.serverPlayback || null,
        contentId: String(this.params?.itemId || identity.imdbId || ""),
        videoId: String(this.params?.videoId || this.params?.playerVideoId || ""),
        contentType: isSeriesItemType(identity.itemType) ? "series" : "movie",
        imdbId: identity.imdbId,
        tmdbId: identity.tmdbId || null,
        traktId: identity.traktId || null,
        title: String(this.params?.playerTitle || this.params?.itemTitle || this.params?.title || ""),
        year: Number(this.params?.playerReleaseYear || this.params?.releaseYear || this.params?.year || 0) || null,
        seasonNumber: identity.season,
        episodeNumber: identity.episode,
        episodeTitle: String(this.params?.playerEpisodeTitle || this.params?.episodeTitle || this.params?.playerSubtitle || ""),
        positionMs: Math.round(currentSec * 1000),
        durationMs: Math.round(durationSec * 1000),
        isLive: this.isLivePlayback(),
        progressPercent: progress,
        // Android TrackingScrobbleEvent.contentEndPercent: Simkl and MDBList count a watch from the
        // earlier credits marker when there is one.
        contentEndPercent: currentContentEndPercent(this.skipIntervals, durationSec * 1000)
      };
    },
    maybeShowParentalGuideOverlay() {
      if (
        PlayerSettingsStore.get().parentalGuideEnabled === false ||
        this.parentalGuideShown ||
        !this.parentalWarnings.length ||
        this.paused ||
        this.loadingVisible ||
        this.isBufferingForPauseOverlay() ||
        this.startupAudioGateActive ||
        !this.hasPresentedPlaybackFrame
      ) {
        return;
      }
      this.showParentalGuideOverlay();
    },
    async fetchParentalGuide() {
      if (PlayerSettingsStore.get().parentalGuideEnabled === false) return;
      const mountToken = this.playerMountToken;
      const { itemType, imdbId, season, episode } = this.buildPlaybackIdentityContext();
      if (!imdbId) {
        return;
      }
      const response =
        isSeriesItemType(itemType) && season && episode
          ? await parentalGuideRepository.getTvGuide(imdbId, season, episode)
          : await parentalGuideRepository.getMovieGuide(imdbId);
      if (!this.isActiveMountToken(mountToken) || PlayerSettingsStore.get().parentalGuideEnabled === false) return;
      const warnings = buildLocalizedParentalWarnings(response?.parentalGuide || {});
      if (!warnings.length) {
        return;
      }
      if (JSON.stringify(this.parentalWarnings || []) === JSON.stringify(warnings)) {
        return;
      }
      const hasAlreadyShown = Boolean(this.parentalGuideShown);
      this.parentalWarnings = warnings;
      if (!hasAlreadyShown) {
        this.parentalGuideShown = false;
      }
      this.renderParentalGuideOverlay();
      if (!hasAlreadyShown) {
        this.maybeShowParentalGuideOverlay();
      }
    },
    async fetchPlayerChapters() {
      if (this.chapterSkipIntervalsLoaded) {
        return { chapters: [], ready: true };
      }
      const playbackUrl = String(this.activePlaybackUrl || "").trim();
      if (!playbackUrl) {
        return { chapters: [], ready: false };
      }
      const streamCandidate = this.getCurrentStreamCandidate();
      const matroska = isMatroskaSource(playbackUrl, streamCandidate);
      const mp4 = matroska ? false : isMp4Source(playbackUrl, streamCandidate);
      if (!matroska && !mp4) {
        return { chapters: [], ready: true };
      }
      if (!this.hasPresentedPlaybackFrame || Number(this.getPlaybackDurationSeconds?.() || 0) <= 0) {
        return { chapters: [], ready: false };
      }
      if (this.chaptersFetchInFlight) {
        return { chapters: [], ready: false };
      }
      const requestToken = (this.chaptersRequestToken || 0) + 1;
      this.chaptersRequestToken = requestToken;
      this.chaptersFetchInFlight = true;
      let chapters = null;
      try {
        chapters = matroska
          ? await fetchMatroskaChapters(playbackUrl, this.getCurrentStreamRequestHeaders(streamCandidate))
          : await fetchMp4Chapters(playbackUrl, this.getCurrentStreamRequestHeaders(streamCandidate));
      } finally {
        this.chaptersFetchInFlight = false;
      }
      if (this.chaptersRequestToken !== requestToken) {
        return { chapters: [], ready: false };
      }
      if (!Array.isArray(chapters)) {
        // A probe that ran out of time says nothing about the file: keep the 5 s
        // retry alive for the same number of attempts Android TV uses, then stop.
        this.chapterProbeTimeouts = Number(this.chapterProbeTimeouts || 0) + 1;
        return {
          chapters: [],
          ready: this.chapterProbeTimeouts >= MAX_CHAPTER_PROBE_ATTEMPTS
        };
      }
      this.chapterProbeTimeouts = 0;
      return { chapters, ready: true };
    },
    async fetchSkipIntervals() {
      clearTimeout(this.skipProviderRetryTimer);
      this.skipProviderRetryTimer = null;
      const requestToken = (this.skipIntervalsRequestToken || 0) + 1;
      this.skipIntervalsRequestToken = requestToken;
      if (!PlayerSettingsStore.get().skipIntroEnabled) {
        this.skipIntervals = [];
        this.activeSkipInterval = null;
        this.skipIntervalDismissed = false;
        this.skipIntroAutoHidden = false;
        this.skipIntroCountdownProgress = 0;
        this.skipIntroCountdownLastTickAt = Date.now();
        this.skipIntroCountdownStartAt = 0;
        this.skipIntroSuppressedKey = "";
        this.skipIntroSuppressedUntil = 0;
        this.stopSkipIntroCountdownAnimation();
        this.renderSkipIntroButton();
        return;
      }
      const identity = this.buildPlaybackIdentityContext();
      const contentId = this.params?.itemId || this.params?.contentId || this.params?.videoId || "";
      const videoId = this.params?.videoId || "";
      const isSeries = isSeriesItemType(identity.itemType);
      const hasIdentity = isSeries
        ? Boolean(
            (identity.imdbId || /^(mal|anilist|kitsu):\d+/i.test(contentId) || /^(mal|anilist|kitsu):\d+/i.test(videoId)) &&
            identity.season &&
            identity.episode
          )
        : Boolean(identity.imdbId || identity.tmdbId || contentId || videoId);
      if (!hasIdentity) {
        this.skipIntroApiIntervals = [];
        this.skipIntervals = [];
        this.updateActiveSkipInterval(this.getPlaybackCurrentSeconds());
      }
      const applyIntervals = () => {
        if (this.skipIntervalsRequestToken !== requestToken) {
          return;
        }
        this.skipIntervals = mergeSkipIntervals(this.skipIntroApiIntervals, this.skipIntroChapterIntervals, !isSeries);
        this.updateActiveSkipInterval(this.getPlaybackCurrentSeconds());
      };
      const fetchProviders = async (retry = false) => {
        if (!hasIdentity || this.skipIntervalsRequestToken !== requestToken || !PlayerSettingsStore.get().skipIntroEnabled) return;
        let failed = false;
        const onFailure = () => {
          failed = true;
        };
        let intervals;
        try {
          intervals = isSeries
            ? await skipIntroRepository.getSkipIntervals(identity.imdbId, identity.season, identity.episode, {
                contentId,
                videoId,
                onFailure
              })
            : await skipIntroRepository.getMovieSkipIntervals({
                imdbId: identity.imdbId,
                tmdbId: identity.tmdbId,
                contentId,
                videoId,
                onFailure
              });
        } catch (_) {
          failed = true;
        }
        if (this.skipIntervalsRequestToken !== requestToken || !PlayerSettingsStore.get().skipIntroEnabled) return;
        if (Array.isArray(intervals) && (!retry || !failed || intervals.length)) {
          this.skipIntroApiIntervals = retry && failed ? mergeSkipIntervals(intervals, this.skipIntroApiIntervals, !isSeries) : intervals;
          applyIntervals();
        }
        if (failed && !retry) {
          this.skipProviderRetryTimer = setTimeout(() => void fetchProviders(true), 5000);
        }
      };
      const apiPromise = fetchProviders();
      const chaptersPromise = this.fetchPlayerChapters().then(({ chapters, ready }) => {
        if (this.skipIntervalsRequestToken !== requestToken) {
          return;
        }
        if (ready) {
          this.chapterSkipIntervalsLoaded = true;
        }
        // Keep the raw chapter list for the player's chapters panel.
        this.applyPlayerChapters?.(chapters);
        if (!chapters.length) {
          return;
        }
        const durationMs = Math.round(Number(this.getPlaybackDurationSeconds() || 0) * 1000);
        this.skipIntroChapterIntervals = chapterSkipIntervals(chapters, durationMs);
        if (this.skipIntroChapterIntervals.length) {
          applyIntervals();
        }
      });
      await Promise.all([apiPromise, chaptersPromise]);
    },
    async refreshChapterSkipIntervals() {
      const settings = PlayerSettingsStore.get();
      // Chapters are read for skip intro, and for the chapter marks and panel when shown.
      if (
        (!settings.skipIntroEnabled && settings.chaptersEnabled !== true) ||
        this.chapterSkipIntervalsLoaded ||
        this.chaptersFetchInFlight
      ) {
        return;
      }
      const playbackUrl = String(this.activePlaybackUrl || "").trim();
      const { chapters, ready } = await this.fetchPlayerChapters();
      if (playbackUrl !== String(this.activePlaybackUrl || "").trim()) {
        return;
      }
      if (ready) {
        this.chapterSkipIntervalsLoaded = true;
      }
      if (!chapters.length) {
        return;
      }
      // The retry path is the normal one: chapters become readable only after the
      // first frames, so the panel list must be published here too.
      this.applyPlayerChapters?.(chapters);
      if (!PlayerSettingsStore.get().skipIntroEnabled) {
        return;
      }
      const durationMs = Math.round(Number(this.getPlaybackDurationSeconds() || 0) * 1000);
      const chapterIntervals = chapterSkipIntervals(chapters, durationMs);
      if (!chapterIntervals.length) {
        return;
      }
      const isSeries = isSeriesItemType(this.buildPlaybackIdentityContext().itemType);
      this.skipIntroChapterIntervals = chapterIntervals;
      this.skipIntervals = mergeSkipIntervals(this.skipIntroApiIntervals, this.skipIntroChapterIntervals, !isSeries);
      this.updateActiveSkipInterval(this.getPlaybackCurrentSeconds());
    }
  };
}
