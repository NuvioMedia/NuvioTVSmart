// Android NuvioTV PR #5247 fades Modern rows as they scroll under the hero
// edge: the row's alpha is based on how far its bottom sits below that edge
// over the last 160dp, following a quadratic curve so the row stays mostly
// visible at first and turns transparent quickly near the edge.
// The project maps 1dp to 2px, matching the rest of the Modern Home styles.
import { getUiLayoutScale } from "../../../platform/uiPlane.js";

export const HOME_MODERN_ROW_FADE_DISTANCE_DP = 160;
export const HOME_MODERN_ROW_FADE_DISTANCE_PX =
  HOME_MODERN_ROW_FADE_DISTANCE_DP * 2 * getUiLayoutScale();
export const HOME_MODERN_ROW_FADE_SELECTOR = ".home-row-continue, .home-modern-row";

export function computeModernRowFadeAlpha(
  rowBottomRelativeToEdge,
  fadeDistancePx = HOME_MODERN_ROW_FADE_DISTANCE_PX
) {
  const distance = Number(fadeDistancePx);
  if (!Number.isFinite(distance) || distance <= 0) {
    return 1;
  }
  const bottom = Number(rowBottomRelativeToEdge);
  if (!Number.isFinite(bottom)) {
    return 1;
  }
  const visible = Math.min(1, Math.max(0, bottom / distance));
  return visible * visible;
}

export function formatModernRowFadeOpacity(alpha) {
  const value = Number(alpha);
  if (!Number.isFinite(value) || value >= 1) {
    return "";
  }
  if (value <= 0) {
    return "0";
  }
  const rounded = Math.round(value * 1000) / 1000;
  if (rounded >= 1) {
    return "";
  }
  return String(rounded);
}
