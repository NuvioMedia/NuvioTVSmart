import { orderSourceNames, orderStreamsByAddonOrder, groupStreamsByProvider } from "../../../core/streams/streamOrdering.js";

import { DebridStreamPresentation } from "../../../core/debrid/directDebridStreamPresentation.js";

import { StreamBadgeSettingsStore } from "../../../data/local/streamBadgeSettingsStore.js";

import {
  getCachedAddonLogoDisplayUrl,
  hasFailedAddonLogo,
  isWorkerBadgePreview,
  normalizeAddonLogoUrl,
  requestAddonLogo,
  usesWorkerBadgePreviews
} from "../../../core/media/addonLogoCache.js";

import { Environment } from "../../../platform/environment.js";
import { renderStreamLabelBadges, streamLabelBadges } from "../../components/streamLabelBadges.js";

import { matchStreamBadges, normalizeStreamBadgeChipColor } from "../../../core/streams/streamBadgeRules.js";

import { escapeHtml, STREAM_BADGE_LIMIT, t, formatBytes } from "./streamScreenHelpers-01-stream-badge-limit.js";

// Shown until the worker answers.
const TRANSPARENT_PIXEL = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";

export function renderImageBadgeChip(badge = {}) {
  const imageUrl = normalizeAddonLogoUrl(badge.imageURL);
  if (!imageUrl) {
    return "";
  }
  const scaledByWorker = isWorkerBadgePreview(imageUrl);
  let displayImageUrl = getCachedAddonLogoDisplayUrl(imageUrl);
  if (!scaledByWorker && !displayImageUrl && !hasFailedAddonLogo(imageUrl)) {
    requestAddonLogo(imageUrl);
    if (Environment.isWebOS()) {
      displayImageUrl = getCachedAddonLogoDisplayUrl(imageUrl);
    }
  }
  const backgroundColor = normalizeStreamBadgeChipColor(badge.tagColor);
  const outlineColor = normalizeStreamBadgeChipColor(badge.borderColor);
  const textColor = normalizeStreamBadgeChipColor(badge.textColor);
  const filled =
    String(badge.tagStyle || "")
      .trim()
      .toLowerCase() === "filled";
  const fallbackImageUrl = Environment.isWebOS() ? "" : scaledByWorker ? TRANSPARENT_PIXEL : imageUrl;
  const safeImageUrl = displayImageUrl || fallbackImageUrl;
  if (!safeImageUrl) {
    return "";
  }
  // bindCachedBadgeImages() fills in the images that carry this attribute.
  const boundUrl = `data-cached-badge-image="${escapeHtml(imageUrl)}"`;
  const source = Environment.isWebOS() ? boundUrl : `src="${escapeHtml(safeImageUrl)}"${scaledByWorker ? ` ${boundUrl}` : ""}`;
  // The browser never loads a lazy image that the one-line row clips, and the
  // marquee waits for all of them. The badge window already bounds the work.
  const loading = usesWorkerBadgePreviews() ? "" : ' loading="lazy"';
  const style = [
    filled && backgroundColor ? `background:${backgroundColor};` : "",
    outlineColor ? `border-color:${outlineColor};` : "",
    textColor ? `color:${textColor};` : ""
  ].join("");
  return `
    <span class="stream-route-stream-badge image${filled ? " filled" : ""}"${style ? ` style="${escapeHtml(style)}"` : ""}>
      <img ${source} alt="${escapeHtml(badge.name || "")}"${loading} decoding="async" referrerpolicy="no-referrer" />
    </span>
  `;
}

export function renderImportedStreamBadgeChipContents(stream = {}, badges = [], showFileSizeBadges = true) {
  const sizeBytes = stream.behaviorHints?.videoSize;
  const chips = [renderStreamLabelBadges(stream)];
  badges.slice(0, STREAM_BADGE_LIMIT).forEach((badge) => {
    const chip = renderImageBadgeChip(badge);
    if (chip) {
      chips.push(chip);
    }
  });
  if (showFileSizeBadges && sizeBytes != null) {
    chips.push(
      `<span class="stream-route-stream-badge size">${escapeHtml(t("streams_size", [formatBytes(sizeBytes)], `SIZE ${formatBytes(sizeBytes)}`))}</span>`
    );
  }
  return chips.join("");
}

export function renderImportedStreamBadgeChips(stream = {}, badges = [], showFileSizeBadges = true) {
  const contents = renderImportedStreamBadgeChipContents(stream, badges, showFileSizeBadges);
  return contents
    ? `<div class="stream-route-card-badges" aria-label="${escapeHtml(t("settings_stream_badges_section", {}, "Fusion Style"))}">${contents}</div>`
    : "";
}

export function renderStreamBadges(stream = {}, enabled = true, badgeSettings = null) {
  if (!enabled) {
    return "";
  }
  const currentBadgeSettings = badgeSettings || StreamBadgeSettingsStore.snapshot();
  const importedBadges = matchStreamBadges(stream, currentBadgeSettings.rules);
  return renderImportedStreamBadgeChips(stream, importedBadges, currentBadgeSettings.showFileSizeBadges !== false);
}

export function hasStreamBadges(stream = {}, enabled = true, badgeSettings = null) {
  if (!enabled) {
    return false;
  }
  const currentBadgeSettings = badgeSettings || StreamBadgeSettingsStore.snapshot();
  if (streamLabelBadges(stream).length || (currentBadgeSettings.showFileSizeBadges !== false && stream.behaviorHints?.videoSize != null)) {
    return true;
  }
  return matchStreamBadges(stream, currentBadgeSettings.rules).some((badge) => normalizeAddonLogoUrl(badge.imageURL));
}

export function renderStreamBadgeContents(stream = {}, enabled = true, badgeSettings = null) {
  if (!enabled) {
    return "";
  }
  const currentBadgeSettings = badgeSettings || StreamBadgeSettingsStore.snapshot();
  return renderImportedStreamBadgeChipContents(
    stream,
    matchStreamBadges(stream, currentBadgeSettings.rules),
    currentBadgeSettings.showFileSizeBadges !== false
  );
}

export function resolveStreamBadgePlacement(badgeSettings = null) {
  const placement = String((badgeSettings || StreamBadgeSettingsStore.snapshot()).badgePlacement || "BOTTOM")
    .trim()
    .toUpperCase();
  return placement === "TOP" ? "TOP" : "BOTTOM";
}

export function getOrderedFilterNames(sourceChips = [], streams = [], preferredNames = []) {
  return orderSourceNames(streams, sourceChips, {
    isDirectDebrid: (stream) => DebridStreamPresentation.isDirectDebrid(stream),
    preferredNames
  });
}

export function sortStreamsByAddonOrder(streams = [], sourceChips = [], preferredNames = []) {
  return groupStreamsByProvider(
    orderStreamsByAddonOrder(streams, sourceChips, {
      isDirectDebrid: (stream) => DebridStreamPresentation.isDirectDebrid(stream),
      preferredNames
    })
  );
}
