// The card depth highlight is a 1px border whose translucent sides have
// different colours, on a rounded box. Chromium paints that with two offscreen
// layers and four path clips per card, every time a tile holding the card is
// rasterized. Drawing the same ring once into a small bitmap and stretching it
// with border-image leaves a single textured draw per card.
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

export function getCardDepthEdgeAlphas(prefs = {}) {
  const edge = Number(prefs?.cardDepthEdgeStrength ?? 28) / 100;
  const coverage = Number(prefs?.cardDepthEdgeCoverage ?? 0) / 100;
  return { top: edge, side: edge * (0.33 + 0.67 * coverage), bottom: edge * coverage };
}

function supportsBorderImageVariables() {
  return Boolean(globalThis.CSS?.supports?.("border-image-source", "var(--card-depth-ring)"));
}

/** The highlight ring for one corner radius, or null when this engine must keep the CSS border. */
export function getCardDepthRing(radiusPx, alphas) {
  const radius = Math.max(0, Number(radiusPx) || 0);
  const key = [radius, alphas.top, alphas.side, alphas.bottom].join("|");
  if (rings.has(key)) {
    return rings.get(key);
  }
  const ring = supportsBorderImageVariables() ? drawCardDepthRing(radius, alphas) : null;
  rings.set(key, ring);
  return ring;
}

function drawCardDepthRing(radius, alphas) {
  const slice = Math.ceil(radius) + EDGE_PADDING_PX;
  const size = 2 * slice + 4;
  const middle = size / 2;
  try {
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    const sides = [
      [alphas.side, size, 0, size, size],
      [alphas.side, 0, size, 0, 0],
      [alphas.bottom, size, size, 0, size],
      [alphas.top, 0, 0, size, 0]
    ];
    for (const [alpha, fromX, fromY, toX, toY] of sides) {
      if (!(alpha > 0)) {
        continue;
      }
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
    return /^data:image\/png/.test(url) ? { url, slice } : null;
  } catch (_error) {
    return null;
  }
}

/** Class and custom properties that switch the Home cards to the drawn ring. */
export function getHomeCardDepthRingStyle(prefs = {}, posterRadiusPx = 0, cardRadiusPx = 0) {
  if (!prefs?.cardDepthEnabled) {
    return null;
  }
  const alphas = getCardDepthEdgeAlphas(prefs);
  const poster = getCardDepthRing(posterRadiusPx, alphas);
  const card = getCardDepthRing(cardRadiusPx, alphas);
  if (!poster || !card) {
    return null;
  }
  const properties = {
    "--card-depth-ring": `url(${poster.url})`,
    "--card-depth-ring-slice": poster.slice,
    "--card-depth-ring-size": `${poster.slice}px`,
    "--card-depth-card-ring": `url(${card.url})`,
    "--card-depth-card-ring-slice": card.slice,
    "--card-depth-card-ring-size": `${card.slice}px`
  };
  return Object.keys(properties)
    .map((name) => `${name}:${properties[name]}`)
    .join(";");
}
