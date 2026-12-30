import { scaleUiPx } from "../../platform/uiPlane.js";

// Android TV draws the card depth edge as a 1dp border with a vertical gradient:
// edge strength at the top, edge * (0.33 + 0.67 * coverage) at the middle and
// edge * coverage at the bottom. Chromium paints a translucent rounded border
// with offscreen layers and path clips for every card; drawn once into a small
// bitmap and stretched with border-image, the same edge is a single textured
// draw per card.
const EDGE_PADDING_PX = 2;
// The middle band is stretched over the card height. Keeping it taller than a
// few pixels lets the bitmap carry the whole gradient through border-image.
const MIDDLE_PX = 64;
// Typical card height in 1080p design pixels: only the gradient inside the
// corner slices depends on the card height, and it changes little there.
const NOMINAL_HEIGHT_DESIGN_PX = 400;
const rings = new Map();

function traceRoundedRect(context, size, offset, radius) {
  const end = size - offset;
  const start = offset;
  context.moveTo(start + radius, start);
  context.arcTo(end, start, end, end, radius);
  context.arcTo(end, end, start, end, radius);
  context.arcTo(start, end, start, start, radius);
  context.arcTo(start, start, end, start, radius);
  context.closePath();
}

// Android's Brush.verticalGradient stops at 0, 0.5 and 1.
function edgeAlphaAt(progress, edge, coverage) {
  const middle = edge * (0.33 + 0.67 * coverage);
  const bottom = edge * coverage;
  return progress < 0.5
    ? edge + (middle - edge) * (progress * 2)
    : middle + (bottom - middle) * ((progress - 0.5) * 2);
}

function edgeColor(alpha) {
  return `rgba(255, 255, 255, ${alpha})`;
}

function exportRing(canvas) {
  const url = canvas.toDataURL("image/png");
  return url.startsWith("data:image/png") ? url : "";
}

function drawCardDepthRing(radius, edge, coverage) {
  const slice = Math.ceil(radius) + EDGE_PADDING_PX;
  const size = 2 * slice + MIDDLE_PX;
  const thickness = scaleUiPx(2); // Android 1dp in 2x design pixels.
  const cornerProgress = Math.min(0.25, slice / scaleUiPx(NOMINAL_HEIGHT_DESIGN_PX));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, edgeColor(edgeAlphaAt(0, edge, coverage)));
    gradient.addColorStop(slice / size, edgeColor(edgeAlphaAt(cornerProgress, edge, coverage)));
    gradient.addColorStop(
      (slice + MIDDLE_PX / 2) / size,
      edgeColor(edgeAlphaAt(0.5, edge, coverage))
    );
    gradient.addColorStop(
      (slice + MIDDLE_PX) / size,
      edgeColor(edgeAlphaAt(1 - cornerProgress, edge, coverage))
    );
    gradient.addColorStop(1, edgeColor(edgeAlphaAt(1, edge, coverage)));
    context.beginPath();
    traceRoundedRect(context, size, 0, radius);
    traceRoundedRect(context, size, thickness, Math.max(0, radius - thickness));
    context.fillStyle = gradient;
    context.fill("evenodd");
    const url = exportRing(canvas);
    return url ? `url(${url}) ${slice} / ${slice}px` : "";
  } catch (_error) {
    return "";
  }
}

// Cast avatars are circles: the four border-image corners meet at the center
// and the whole bitmap maps to the square avatar with the full gradient.
function drawCardDepthCircleRing(radius, edge, coverage) {
  const slice = Math.max(1, Math.ceil(radius));
  const size = 2 * slice;
  const thickness = scaleUiPx(2);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, edgeColor(edge));
    gradient.addColorStop(0.5, edgeColor(edge * (0.33 + 0.67 * coverage)));
    gradient.addColorStop(1, edgeColor(edge * coverage));
    context.beginPath();
    traceRoundedRect(context, size, 0, slice);
    traceRoundedRect(context, size, thickness, Math.max(0, slice - thickness));
    context.fillStyle = gradient;
    context.fill("evenodd");
    const url = exportRing(canvas);
    return url ? `url(${url}) ${slice} / ${slice}px` : "";
  } catch (_error) {
    return "";
  }
}

function cardDepthRing(radius, edge, coverage) {
  const thickness = scaleUiPx(2);
  const key = `${radius}|${thickness}|${edge}|${coverage}`;
  if (!rings.has(key)) {
    rings.set(key, drawCardDepthRing(radius, edge, coverage));
  }
  return rings.get(key);
}

function cardDepthCircleRing(radius, edge, coverage) {
  const thickness = scaleUiPx(2);
  const key = `circle|${radius}|${thickness}|${edge}|${coverage}`;
  if (!rings.has(key)) {
    rings.set(key, drawCardDepthCircleRing(radius, edge, coverage));
  }
  return rings.get(key);
}

function edgeSettings(prefs) {
  return {
    edge: Number(prefs?.cardDepthEdgeStrength ?? 28) / 100,
    coverage: Number(prefs?.cardDepthEdgeCoverage ?? 0) / 100
  };
}

/** The border-image values of the Home cards; empty keeps the CSS border. */
export function homeCardDepthRingStyle(prefs, layoutMode) {
  if (!prefs?.cardDepthEnabled) {
    return "";
  }
  const { edge, coverage } = edgeSettings(prefs);
  // Same value as --home-poster-radius.
  const cardRadius = Math.round(
    scaleUiPx(Math.max(0, Number(prefs.posterCardCornerRadiusDp ?? 12)) * 2)
  );
  // Classic and Grid inset the poster frame by its 2px border.
  const posterRadius =
    layoutMode === "modern" ? cardRadius : Math.max(0, cardRadius - scaleUiPx(2));
  const card = cardDepthRing(cardRadius, edge, coverage);
  const poster = cardDepthRing(posterRadius, edge, coverage);
  return card && poster ? `--card-depth-card-ring:${card};--card-depth-poster-ring:${poster}` : "";
}

/** The ring values of the detail cards: episodes, trailers and cast avatars. */
export function detailCardDepthRingProperties(prefs) {
  if (!prefs?.cardDepthEnabled) {
    return {};
  }
  const { edge, coverage } = edgeSettings(prefs);
  // Same value as --detail-episode-radius.
  const episodeRadius = scaleUiPx(Math.max(0, Number(prefs.posterCardCornerRadiusDp ?? 12)) * 2);
  // Fixed radii of .detail-morelike-poster-wrap and .movie-cast-avatar.
  const trailer = cardDepthRing(scaleUiPx(24), edge, coverage);
  const cast = cardDepthCircleRing(scaleUiPx(100), edge, coverage);
  const episode = cardDepthRing(episodeRadius, edge, coverage);
  return episode && trailer && cast
    ? {
        "--card-depth-card-ring": episode,
        "--card-depth-trailer-ring": trailer,
        "--card-depth-cast-ring": cast
      }
    : {};
}
