import { normalizeStreamBadgeChipColor } from "../../core/streams/streamBadgeRules.js";
import { I18n } from "../../i18n/index.js";
import { escapeHtml } from "../screens/home/homeUtils.js";

const LABEL_KEYS = {
  UNAVAILABLE: "usenet_badge_unavailable",
  AVAILABLE: "usenet_badge_available",
  "SEASON PACK": "usenet_badge_season_pack"
};

/** Android StreamLabelBadgeChip: a source's own badges, its name on its colour. */
export function streamLabelBadges(stream = {}) {
  return (stream.badges || stream.raw?.badges || []).filter(
    (badge) => badge?.name && badge.tagStyle === "LABEL" && !badge.imageURL
  );
}

export function renderStreamLabelBadges(stream = {}) {
  return streamLabelBadges(stream)
    .map((badge) => {
      const key = LABEL_KEYS[badge.name];
      const label = key ? I18n.t(key, {}, { fallback: badge.name }) : badge.name;
      const background = normalizeStreamBadgeChipColor(badge.tagColor) || "#0a0c0c";
      const color = normalizeStreamBadgeChipColor(badge.textColor) || "#fff";
      return `<span class="stream-route-stream-badge size" style="background:${escapeHtml(background)};border-color:${escapeHtml(background)};color:${escapeHtml(color)}">${escapeHtml(label)}</span>`;
    })
    .join("");
}
