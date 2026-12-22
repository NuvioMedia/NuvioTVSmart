// Fixed audio offset an add-on declares for its stream, same contract as NuvioTV and NuvioMobile:
//   behaviorHints.audioDelayMs        milliseconds, positive plays the audio later
//   behaviorHints.audioDelayLanguage  optional, limits the offset to the tracks in this language

const MAX_DELAY_MS = 60000;
const MAX_LANGUAGE_LENGTH = 35;

/** The usable hints as `{ delayMs, language }`, or null when the stream declares no offset. */
export function normalizeStreamAudioDelay(hints) {
  const value = hints?.audioDelayMs;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  const delayMs = Math.round(Math.max(-MAX_DELAY_MS, Math.min(MAX_DELAY_MS, value)));
  if (!delayMs) {
    return null;
  }
  const language =
    typeof hints.audioDelayLanguage === "string" ? hints.audioDelayLanguage.trim() : "";
  return {
    delayMs,
    language: language && language.length <= MAX_LANGUAGE_LENGTH ? language : null
  };
}

/** Whether normalized codes match. As on Android, "pt" is not "pt-br" and "es" is not "es-419". */
export function audioDelayLanguageMatches(trackLanguage, targetLanguage) {
  if (!trackLanguage || !targetLanguage) {
    return false;
  }
  const track = trackLanguage.toLowerCase();
  const target = targetLanguage.toLowerCase();
  return track === target || (!["pt", "es"].includes(target) && track.startsWith(`${target}-`));
}
