import * as internals from "./playerScreenContext.js";

export function createPlayerScreenMethods41() {
  const {
    Environment,
    buildSubtitleRequestHeaders,
    subtitleLabel,
    cleanDisplayText,
    normalizeComparableText,
    isGenericSubtitleTrackLabel,
    getEmbeddedSubtitleSupportState,
    getAudioTrackSupportState,
    normalizeTrackLanguageCode,
    inferTrackLanguageCodeFromText,
    getTrackLanguageValue,
    detectTrackLanguageVariant,
    getUsableAudioTrackLanguageValue,
    getMeaningfulTrackLabel,
    isForcedSubtitleTrack
  } = internals;

  return {
    buildSubtitleTrackSignature(track = {}, fallbackIndex = -1) {
      const normalizedLanguage =
        normalizeTrackLanguageCode(track?.language || track?.lang || track?.srclang || "") ||
        String(track?.language || track?.lang || track?.srclang || "")
          .trim()
          .toLowerCase();
      const normalizedLabel = cleanDisplayText(track?.label || track?.name || "")
        .trim()
        .toLowerCase();
      if (normalizedLanguage || normalizedLabel) {
        return `${normalizedLanguage}|${normalizedLabel}`;
      }
      return `subtitle-${fallbackIndex}`;
    },
    dedupeBuiltInSubtitleTracks(builtInTracks = [], embeddedSubtitleTracks = []) {
      if ((!Environment.isWebOS() && !Environment.isVidaa?.()) || !embeddedSubtitleTracks.length || !builtInTracks.length) {
        return builtInTracks;
      }
      // VIDAA exposes the container's subtitle entries as empty native text
      // tracks. They share no stable index with the extracted tracks (bitmap
      // ones are omitted there), so the old signature matching left the French
      // native shells in the menu next to the real embedded tracks. The
      // extractor owns every embedded track on that platform.
      if (Environment.isVidaa?.()) {
        return [];
      }

      const embeddedNativeIndexes = new Set(
        embeddedSubtitleTracks.map((track) => Number(track?.nativeTrackIndex)).filter((index) => Number.isFinite(index) && index >= 0)
      );
      const embeddedSignatures = new Set(embeddedSubtitleTracks.map((track, index) => this.buildSubtitleTrackSignature(track, index)));

      return builtInTracks.filter((track, index) => {
        if (embeddedNativeIndexes.has(index)) {
          return false;
        }
        const signature = this.buildSubtitleTrackSignature(track, index);
        return !embeddedSignatures.has(signature);
      });
    },
    getEmbeddedSubtitleTrackForAvPlayTrack(track, fallbackIndex = track?.avplayTrackIndex) {
      const extraInfo = track?.extraInfo && typeof track.extraInfo === "object" ? track.extraInfo : {};
      const rawTextTrackNumber = extraInfo.track_num ?? extraInfo.trackNumber ?? extraInfo.track_number;
      const avplayTextTrackNumber =
        rawTextTrackNumber === null || rawTextTrackNumber === undefined || rawTextTrackNumber === "" ? NaN : Number(rawTextTrackNumber);
      // AVPlay's TEXT track_num is the container text ordinal. Prefer it over
      // the exposed-list position: when AVPlay omits a track, the position
      // shifts and the wrong local metadata would supply the language.
      const embeddedTrackByTextOrdinal =
        Number.isInteger(avplayTextTrackNumber) && avplayTextTrackNumber >= 0
          ? this.getEmbeddedSubtitleTrackByEmbeddedIndex(avplayTextTrackNumber)
          : null;
      const targetIndex = Number(fallbackIndex);
      return embeddedTrackByTextOrdinal || this.getEmbeddedSubtitleTrackByNativeIndex(Number.isFinite(targetIndex) ? targetIndex : -1);
    },
    mergeAvPlaySubtitleTrackMetadata(track, index) {
      const avplayTrackIndex = Number(track?.avplayTrackIndex);
      const embeddedTrack = this.getEmbeddedSubtitleTrackForAvPlayTrack(
        track,
        Number.isFinite(avplayTrackIndex) ? avplayTrackIndex : index
      );
      const support = getEmbeddedSubtitleSupportState({
        ...embeddedTrack,
        ...track,
        codec: track?.codec || embeddedTrack?.codec,
        format: track?.format || embeddedTrack?.format
      });
      if (!embeddedTrack) {
        return {
          ...track,
          supported: support.supported,
          unsupportedReason: support.unsupportedReason
        };
      }
      const rawAvplayLanguage = getTrackLanguageValue(track);
      const rawEmbeddedLanguage = getTrackLanguageValue(embeddedTrack);
      const avplayLanguageCode = normalizeTrackLanguageCode(rawAvplayLanguage) || inferTrackLanguageCodeFromText(rawAvplayLanguage);
      const embeddedLanguageCode = normalizeTrackLanguageCode(rawEmbeddedLanguage) || inferTrackLanguageCodeFromText(rawEmbeddedLanguage);
      const avplayLanguage = avplayLanguageCode ? rawAvplayLanguage : "";
      const embeddedLanguage = embeddedLanguageCode ? rawEmbeddedLanguage : "";
      const avplayLanguageVariant = avplayLanguage ? detectTrackLanguageVariant(track, avplayLanguage) : "";
      const embeddedLanguageVariant = embeddedLanguage ? detectTrackLanguageVariant(embeddedTrack, embeddedLanguage) : "";
      const languageMatches =
        !avplayLanguageCode || !embeddedLanguageCode || avplayLanguageCode.split("-")[0] === embeddedLanguageCode.split("-")[0];
      const avplayLabel = cleanDisplayText(track?.label || track?.name || track?.title);
      const avplayLabelIsCode = Boolean(avplayLabel) && Boolean(normalizeTrackLanguageCode(avplayLabel));
      const meaningfulAvplayLabel = avplayLabel && !isGenericSubtitleTrackLabel(avplayLabel) && !avplayLabelIsCode ? avplayLabel : "";
      const embeddedLabel = cleanDisplayText(embeddedTrack?.label || embeddedTrack?.name || embeddedTrack?.title);
      const meaningfulEmbeddedLabel = isGenericSubtitleTrackLabel(embeddedLabel) ? "" : embeddedLabel;
      const useEmbeddedLabel = Boolean(meaningfulEmbeddedLabel && !meaningfulAvplayLabel && languageMatches);
      const displayLabel =
        (useEmbeddedLabel ? meaningfulEmbeddedLabel : meaningfulAvplayLabel || avplayLabel || meaningfulEmbeddedLabel) ||
        subtitleLabel(index);
      const selectedLanguage =
        (avplayLanguageVariant.includes("-")
          ? avplayLanguageVariant
          : embeddedLanguageVariant.includes("-")
            ? embeddedLanguageVariant
            : avplayLanguageVariant || embeddedLanguageVariant) ||
        avplayLanguage ||
        embeddedLanguage;
      const rawAvplayName = cleanDisplayText(track?.name);
      const bitmapSubtitle = Boolean(embeddedTrack?.bitmapSubtitle);
      const embeddedCodec = cleanDisplayText(embeddedTrack?.codec);
      return {
        ...track,
        label: displayLabel,
        name:
          rawAvplayName && !isGenericSubtitleTrackLabel(rawAvplayName) && !normalizeTrackLanguageCode(rawAvplayName)
            ? rawAvplayName
            : displayLabel,
        // AVPlay's extra_info.track_lang is the authoritative Samsung language.
        // Local /tracks metadata only fills gaps and must not replace it with
        // placeholders such as "unknown" or "und".
        language: selectedLanguage,
        lang: track?.lang || selectedLanguage,
        codec: bitmapSubtitle ? embeddedCodec || track?.codec || "" : track?.codec || embeddedTrack?.codec || "",
        format: track?.format || embeddedTrack?.format || "",
        // Keep the container identity available for the software VobSub path:
        // AVPlay reports this track as text/plain and cannot draw its bitmaps.
        bitmapSubtitle,
        bitmapSubtitleFormat: embeddedTrack?.bitmapSubtitleFormat || null,
        sourceTrackId: Number(embeddedTrack?.sourceTrackId) || -1,
        supported: support.supported,
        unsupportedReason: embeddedTrack?.unsupportedReason || support.unsupportedReason || null,
        forced: isForcedSubtitleTrack(track) || isForcedSubtitleTrack(embeddedTrack),
        secondary: embeddedTrack.secondary || String(selectedLanguage || "").toUpperCase()
      };
    },
    mergeEmbeddedAudioTrackMetadata(track, index) {
      let embeddedTrack = this.getEmbeddedAudioTrackByNativeIndex(index) || this.getEmbeddedAudioTrack(index);
      const trackLanguage = getUsableAudioTrackLanguageValue(track);
      let embeddedTrackLanguage = getUsableAudioTrackLanguageValue(embeddedTrack);
      const explicitLanguage = normalizeTrackLanguageCode(trackLanguage);
      let embeddedLanguage = normalizeTrackLanguageCode(embeddedTrackLanguage);
      if (explicitLanguage && embeddedLanguage && explicitLanguage !== embeddedLanguage) {
        const languageMatchedTrack = (this.embeddedAudioTracks || []).find(
          (candidate) => normalizeTrackLanguageCode(candidate?.language || candidate?.lang || "") === explicitLanguage
        );
        if (languageMatchedTrack) {
          embeddedTrack = languageMatchedTrack;
          embeddedTrackLanguage = getUsableAudioTrackLanguageValue(embeddedTrack);
          embeddedLanguage = normalizeTrackLanguageCode(embeddedTrackLanguage);
        }
      }
      if (!embeddedTrack) {
        // Native AudioTrack fields are prototype getters, which a spread drops.
        return {
          ...track,
          label: track?.label || "",
          language: track?.language || "",
          ...getAudioTrackSupportState(track)
        };
      }
      const support = getAudioTrackSupportState(embeddedTrack);
      const embeddedLabel = cleanDisplayText(embeddedTrack.label);
      const trackLabel = cleanDisplayText(track?.label || track?.name);
      const useEmbeddedLabel = Boolean(embeddedLabel && (!explicitLanguage || !embeddedLanguage || explicitLanguage === embeddedLanguage));
      return {
        ...track,
        label: useEmbeddedLabel ? embeddedLabel : trackLabel || "",
        name: cleanDisplayText(track?.name || (useEmbeddedLabel ? embeddedLabel : "")) || track?.name || "",
        language: trackLanguage || embeddedTrackLanguage,
        lang: trackLanguage || embeddedTrackLanguage,
        codec: embeddedTrack.codec || track?.codec || track?.audioCodec || "",
        codecs: embeddedTrack.codecs || track?.codecs || "",
        audioCodec: embeddedTrack.audioCodec || track?.audioCodec || track?.codec || "",
        codecProfile: embeddedTrack.codecProfile || track?.codecProfile || track?.profile || "",
        mimeType: embeddedTrack.mimeType || track?.mimeType || "",
        sampleMimeType: embeddedTrack.sampleMimeType || track?.sampleMimeType || "",
        format: embeddedTrack.format || track?.format || "",
        channels: embeddedTrack.channels || track?.channels || track?.channelCount || "",
        channelCount: embeddedTrack.channelCount || track?.channelCount || track?.channels || "",
        sampleRate: embeddedTrack.sampleRate || track?.sampleRate || track?.audioSampleRate || 0,
        supported: support.supported,
        unsupportedReason: support.unsupportedReason,
        raw: embeddedTrack.raw || track?.raw || null
      };
    },
    mergeAvPlayAudioTrackMetadata(track, index) {
      const avplayTrackIndex = Number(track?.avplayTrackIndex);
      const tizenEmbeddedTrack = Environment.isTizen() ? this.getEmbeddedAudioTrackForAvPlayTrack(track, index) : null;
      let embeddedTrack = Environment.isTizen()
        ? tizenEmbeddedTrack
        : this.getEmbeddedAudioTrackByNativeIndex(Number.isFinite(avplayTrackIndex) ? avplayTrackIndex : index) ||
          this.getEmbeddedAudioTrack(index);
      const hasVerifiedTizenMetadataMatch = Boolean(tizenEmbeddedTrack);
      const avplayLanguage = getUsableAudioTrackLanguageValue(track);
      let embeddedTrackLanguage = getUsableAudioTrackLanguageValue(embeddedTrack);
      const explicitLanguage = normalizeTrackLanguageCode(avplayLanguage);
      let embeddedLanguage = normalizeTrackLanguageCode(embeddedTrackLanguage);
      if (!hasVerifiedTizenMetadataMatch && explicitLanguage && embeddedLanguage && explicitLanguage !== embeddedLanguage) {
        const languageMatchedTrack = (this.embeddedAudioTracks || []).find(
          (candidate) => normalizeTrackLanguageCode(candidate?.language || candidate?.lang || "") === explicitLanguage
        );
        if (languageMatchedTrack) {
          embeddedTrack = languageMatchedTrack;
          embeddedTrackLanguage = getUsableAudioTrackLanguageValue(embeddedTrack);
          embeddedLanguage = normalizeTrackLanguageCode(embeddedTrackLanguage);
        }
      }
      if (!embeddedTrack) {
        return {
          ...track,
          ...getAudioTrackSupportState(track)
        };
      }
      const support = getAudioTrackSupportState(embeddedTrack);
      const embeddedLabel = cleanDisplayText(embeddedTrack.label);
      const trackLabel = cleanDisplayText(track?.label || track?.name);
      const useEmbeddedLabel = Boolean(
        embeddedLabel && (hasVerifiedTizenMetadataMatch || !explicitLanguage || !embeddedLanguage || explicitLanguage === embeddedLanguage)
      );
      return {
        ...track,
        label: useEmbeddedLabel ? embeddedLabel : trackLabel || "",
        name: cleanDisplayText(track?.name || (useEmbeddedLabel ? embeddedLabel : "")) || track?.name || "",
        language: hasVerifiedTizenMetadataMatch ? embeddedTrackLanguage || avplayLanguage : avplayLanguage || embeddedTrackLanguage,
        lang: hasVerifiedTizenMetadataMatch ? embeddedTrackLanguage || avplayLanguage : avplayLanguage || embeddedTrackLanguage,
        codec: embeddedTrack.codec || track?.codec || track?.audioCodec || "",
        codecs: embeddedTrack.codecs || track?.codecs || "",
        audioCodec: embeddedTrack.audioCodec || track?.audioCodec || track?.codec || "",
        codecProfile: embeddedTrack.codecProfile || track?.codecProfile || track?.profile || "",
        mimeType: embeddedTrack.mimeType || track?.mimeType || "",
        sampleMimeType: embeddedTrack.sampleMimeType || track?.sampleMimeType || "",
        format: embeddedTrack.format || track?.format || "",
        channels: embeddedTrack.channels || track?.channels || track?.channelCount || "",
        channelCount: embeddedTrack.channelCount || track?.channelCount || track?.channels || "",
        sampleRate: embeddedTrack.sampleRate || track?.sampleRate || track?.audioSampleRate || 0,
        supported: support.supported,
        unsupportedReason: support.unsupportedReason,
        raw: embeddedTrack.raw || track?.raw || null
      };
    },
    mergeHlsAudioTrackMetadata(track, index) {
      const hlsTrackLanguage = getUsableAudioTrackLanguageValue(track);
      const hlsLanguage = normalizeTrackLanguageCode(hlsTrackLanguage);
      const hlsName = cleanDisplayText(track?.name || track?.label || "");
      const manifestTrack =
        this.manifestAudioTracks.find((entry) => {
          const manifestLanguage = normalizeTrackLanguageCode(getUsableAudioTrackLanguageValue(entry));
          const manifestName = cleanDisplayText(entry?.name || entry?.label || "");
          if (hlsLanguage && manifestLanguage && hlsLanguage === manifestLanguage) {
            return true;
          }
          if (hlsName && manifestName && normalizeComparableText(hlsName) === normalizeComparableText(manifestName)) {
            return true;
          }
          return false;
        }) ||
        this.manifestAudioTracks[index] ||
        null;
      if (!manifestTrack) {
        return {
          ...track,
          ...getAudioTrackSupportState(track)
        };
      }
      const manifestTrackLanguage = getUsableAudioTrackLanguageValue(manifestTrack);
      const mergedTrack = {
        ...track,
        label: cleanDisplayText(manifestTrack.label || manifestTrack.name) || track?.label || track?.name || "",
        name: cleanDisplayText(manifestTrack.name || manifestTrack.label) || track?.name || track?.label || "",
        language: manifestTrackLanguage || hlsTrackLanguage,
        lang: manifestTrackLanguage || hlsTrackLanguage,
        channels: manifestTrack.channels || track?.channels || track?.channelCount || "",
        channelCount: manifestTrack.channels || track?.channelCount || track?.channels || "",
        characteristics: manifestTrack.characteristics || track?.characteristics || "",
        isDefault: Boolean(manifestTrack.isDefault) || Boolean(track?.isDefault) || Boolean(track?.default),
        autoselect: Boolean(manifestTrack.autoselect) || Boolean(track?.autoselect),
        uri: manifestTrack.uri || track?.url || track?.uri || null
      };
      return {
        ...mergedTrack,
        ...getAudioTrackSupportState(mergedTrack)
      };
    },
    mergeManifestAudioTrackMetadata(track, index, avplayTrackCount = 0) {
      const manifestTracks = Array.isArray(this.manifestAudioTracks) ? this.manifestAudioTracks : [];
      if (!manifestTracks.length) {
        return track;
      }

      const avplayLanguage = getUsableAudioTrackLanguageValue(track);
      const avplayLanguageCode = normalizeTrackLanguageCode(avplayLanguage);
      const avplayLabel = getMeaningfulTrackLabel(track);
      let manifestTrack = null;

      if (avplayLanguageCode) {
        // AVPlay already knows the language; only take the manifest entry that
        // carries the same language, never a positional guess.
        manifestTrack =
          manifestTracks.find((entry) => {
            const manifestLanguage = normalizeTrackLanguageCode(getUsableAudioTrackLanguageValue(entry));
            return Boolean(manifestLanguage) && manifestLanguage === avplayLanguageCode;
          }) || null;
      } else if (Number(avplayTrackCount) === manifestTracks.length) {
        // HLS keeps the EXT-X-MEDIA order in the player's audio list. Position
        // is only safe with a single audio group; a flattened multi-group
        // manifest has no deterministic player order.
        const groupIds = new Set(manifestTracks.map((entry) => cleanDisplayText(entry?.groupId)).filter(Boolean));
        if (groupIds.size <= 1) {
          manifestTrack = manifestTracks[Number(index)] || null;
        }
      }
      if (!manifestTrack && avplayLabel) {
        const normalizedAvplayLabel = normalizeComparableText(avplayLabel);
        manifestTrack =
          manifestTracks.find((entry) =>
            [entry?.name, entry?.label].some((value) => normalizeComparableText(cleanDisplayText(value)) === normalizedAvplayLabel)
          ) || null;
      }
      if (!manifestTrack) {
        return track;
      }

      const manifestLanguage = getUsableAudioTrackLanguageValue(manifestTrack);
      const displayLabel = avplayLabel || getMeaningfulTrackLabel(manifestTrack);
      const language = avplayLanguage || manifestLanguage;
      return {
        ...track,
        label: displayLabel || track?.label || "",
        name: displayLabel || track?.name || "",
        language,
        lang: cleanDisplayText(track?.lang) || language,
        channels: track?.channels || manifestTrack?.channels || "",
        channelCount: track?.channelCount || manifestTrack?.channels || "",
        characteristics: track?.characteristics || manifestTrack?.characteristics || "",
        isDefault: Boolean(track?.isDefault || manifestTrack?.isDefault),
        autoselect: Boolean(track?.autoselect || manifestTrack?.autoselect),
        uri: track?.uri || manifestTrack?.uri || null
      };
    },
    revokeExternalSubtitleObjectUrls() {
      if (!Array.isArray(this.externalSubtitleObjectUrls) || !this.externalSubtitleObjectUrls.length) {
        return;
      }
      this.externalSubtitleObjectUrls.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch (_) {
          // Best effort.
        }
      });
      this.externalSubtitleObjectUrls = [];
    },
    clearMountedExternalSubtitleTracks() {
      this.externalTrackNodes.forEach((node) => node.remove());
      this.externalTrackNodes = [];
      // External subtitle selection is being torn down; retire the ASS
      // renderer so no overlay, instance, or timer outlives the tracks.
      this.destroyAssSubtitleRenderer();
      this.revokeExternalSubtitleObjectUrls();
    },
    getSubtitleRequestHeaders(subtitleUrl, { subtitleHeaders = {}, originalSubtitleUrl = subtitleUrl } = {}) {
      const streamCandidate = this.getCurrentStreamCandidate();
      const streamUrl = this.activePlaybackUrl || streamCandidate?.raw?.url || streamCandidate?.url || "";
      return buildSubtitleRequestHeaders(subtitleUrl, {
        streamUrl,
        streamHeaders: this.getCurrentStreamRequestHeaders(streamCandidate),
        subtitleHeaders,
        originalSubtitleUrl
      });
    },
    isLikelySrtSubtitleUrl(url) {
      const value = String(url || "").toLowerCase();
      return value.includes(".srt") || value.includes("format=srt");
    }
  };
}
