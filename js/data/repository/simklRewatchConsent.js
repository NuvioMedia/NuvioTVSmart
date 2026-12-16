// Android SimklRewatchConsentRepository: in-memory answers for semi-automatic rewatch prompts.
import { ProfileManager } from "../../core/profile/profileManager.js";

let activeProfileId = null;
const granted = new Set();
const declined = new Set();
const dismissed = new Set();
let question = null;
const listeners = new Set();

function currentProfile() {
  const profileId = String(ProfileManager.getActiveProfileId() || "1");
  if (activeProfileId !== profileId) {
    activeProfileId = profileId;
    granted.clear();
    declined.clear();
    dismissed.clear();
    question = null;
  }
  return profileId;
}

function seriesKey(media = {}) {
  const ids = media.ids || {};
  const identity =
    media.contentId ||
    media.imdbId ||
    ids.imdb ||
    (media.tmdbId != null ? `tmdb:${media.tmdbId}` : null) ||
    (ids.tmdb != null ? `tmdb:${ids.tmdb}` : null) ||
    String(media.title || "");
  return `${String(media.contentType || "movie").toLowerCase()}|${identity}`;
}

function notify() {
  listeners.forEach((listener) => {
    try {
      listener(question);
    } catch (_) {}
  });
}

export const SimklRewatchConsent = {
  ask(media) {
    currentProfile();
    const key = seriesKey(media);
    if (granted.has(key) || declined.has(key) || dismissed.has(key)) return false;
    if (question && seriesKey(question.media) === key) return false;
    question = { media: { ...media } };
    notify();
    return true;
  },

  getQuestion() {
    currentProfile();
    return question;
  },

  subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  grant() {
    currentProfile();
    if (!question) return;
    granted.add(seriesKey(question.media));
    question = null;
    notify();
  },

  decline() {
    currentProfile();
    if (!question) return;
    declined.add(seriesKey(question.media));
    question = null;
    notify();
  },

  dismiss() {
    currentProfile();
    if (!question) return;
    dismissed.add(seriesKey(question.media));
    question = null;
    notify();
  },

  grantedFor(media) {
    currentProfile();
    return granted.has(seriesKey(media));
  },

  releaseGrant(media) {
    currentProfile();
    granted.delete(seriesKey(media));
  },

  clearDismissal(media) {
    currentProfile();
    dismissed.delete(seriesKey(media));
  },

  clear() {
    currentProfile();
    granted.clear();
    declined.clear();
    dismissed.clear();
    question = null;
    notify();
  }
};
