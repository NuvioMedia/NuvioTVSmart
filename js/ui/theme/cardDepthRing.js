import { scaleUiPx } from "../../platform/uiPlane.js";

// The card depth edge is a 1px border whose translucent sides have different
// colours, on a rounded box. Chromium paints that with offscreen layers and path
// clips for every card. Drawn once into a small bitmap and stretched with
// border-image, the same edge is a single textured draw per card.
const EDGE_PADDING_PX = 2;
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

function drawCardDepthRing(radius, edge, coverage) {
  const slice = Math.ceil(radius) + EDGE_PADDING_PX;
  const size = 2 * slice + 4;
  const middle = size / 2;
  const side = edge * (0.33 + 0.67 * coverage);
  const sides = [
    [edge, 0, 0, size, 0],
    [side, size, 0, size, size],
    [edge * coverage, size, size, 0, size],
    [side, 0, size, 0, 0]
  ];
  try {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    for (const [alpha, fromX, fromY, toX, toY] of sides) {
      context.save();
      // Each side ends on the diagonal of its corners, like a CSS border.
      context.beginPath();
      context.moveTo(fromX, fromY);
      context.lineTo(middle, middle);
      context.lineTo(toX, toY);
      context.closePath();
      context.clip();
      context.beginPath();
      traceRoundedRect(context, size, 0, radius);
      traceRoundedRect(context, size, 1, Math.max(0, radius - 1));
      context.fillStyle = `rgba(255, 255, 255, ${alpha})`;
      context.fill("evenodd");
      context.restore();
    }
    const url = canvas.toDataURL("image/png");
    return url.startsWith("data:image/png") ? `url(${url}) ${slice} / ${slice}px` : "";
  } catch (_error) {
    return "";
  }
}

function cardDepthRing(radius, edge, coverage) {
  const key = `${radius}|${edge}|${coverage}`;
  if (!rings.has(key)) {
    rings.set(key, drawCardDepthRing(radius, edge, coverage));
  }
  return rings.get(key);
}

/** The border-image values of the Home cards; empty keeps the CSS border. */
export function homeCardDepthRingStyle(prefs, layoutMode) {
  if (!prefs?.cardDepthEnabled) {
    return "";
  }
  const edge = Number(prefs.cardDepthEdgeStrength ?? 28) / 100;
  const coverage = Number(prefs.cardDepthEdgeCoverage ?? 0) / 100;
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
