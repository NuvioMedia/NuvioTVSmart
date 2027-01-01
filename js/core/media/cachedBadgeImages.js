import {
  getCachedAddonLogoDisplayUrl,
  requestBadgePreview,
  usesWorkerBadgePreviews
} from "./addonLogoCache.js";

// Badges on screen that wait for a worker preview, by URL: their images with
// the latest priority of each card, and the stale check of their worker job.
const waitingBadges = new Map();
let flushScheduled = false;
// Badges this list shows at full size because the worker could not scale them.
// The next list asks again: a timeout must not keep the full size for good.
const unscaledBadges = new Set();

function showBadge(image, url) {
  if (image.getAttribute("src") !== url) image.src = url;
  image.removeAttribute("data-cached-badge-image");
}

function createEntry(url) {
  const entry = {
    images: new Map(),
    isStale: () =>
      waitingBadges.get(url) !== entry ||
      !Array.from(entry.images.keys()).some((image) => image.isConnected)
  };
  waitingBadges.set(url, entry);
  return entry;
}

function waitForPreview(image, url, priority) {
  const { images } = waitingBadges.get(url) || createEntry(url);
  images.set(image, priority ?? images.get(image) ?? 1);
  if (!flushScheduled) {
    // The next frame, so that the workers do not compete for the TV's few cores
    // with the work that renders the cards or moves the focus in this one.
    flushScheduled = true;
    requestAnimationFrame(requestWaitingPreviews);
  }
}

function requestWaitingPreviews() {
  flushScheduled = false;
  const requests = [];
  waitingBadges.forEach((entry, url) => {
    // Rows that were replaced leave their images behind.
    entry.images.forEach((_, image) => {
      if (!image.isConnected) entry.images.delete(image);
    });
    if (entry.images.size) {
      requests.push({ url, entry, priority: Math.min(...entry.images.values()) });
    } else {
      waitingBadges.delete(url);
    }
  });
  requests.sort((left, right) => left.priority - right.priority);
  requests.forEach((request) => void showPreview(request));
}

async function showPreview({ url, entry, priority }) {
  const previewUrl = await requestBadgePreview(url, { priority, isStale: entry.isStale });
  // The list this was asked for may be gone, and the next one has its own entry.
  if (waitingBadges.get(url) !== entry) return;
  if (previewUrl === undefined) {
    if (entry.isStale()) waitingBadges.delete(url);
    return;
  }
  waitingBadges.delete(url);
  if (!previewUrl) unscaledBadges.add(url);
  entry.images.forEach((_, image) => {
    if (image.isConnected) showBadge(image, previewUrl || url);
  });
}

// Keep cached image payloads out of innerHTML. Assigning src after parsing
// preserves the existing webOS cache/decoder without parsing base64 per card.
// Priority orders the worker previews, 0 for the focused card. Without one, the
// images that already wait keep theirs.
export function bindCachedBadgeImages(container, priority) {
  container?.querySelectorAll("img[data-cached-badge-image]").forEach((image) => {
    const url = image.getAttribute("data-cached-badge-image");
    const displayUrl = getCachedAddonLogoDisplayUrl(url) || (unscaledBadges.has(url) ? url : "");
    if (displayUrl) {
      showBadge(image, displayUrl);
    } else if (usesWorkerBadgePreviews()) {
      waitForPreview(image, url, priority);
    }
  });
}

/** The screen is gone: its queued previews are skipped and the next list starts over. */
export function releaseBadgeImages() {
  waitingBadges.clear();
  unscaledBadges.clear();
}
