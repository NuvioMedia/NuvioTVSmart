import { customPosterForItem } from "../../core/poster/customPoster.js";
import { cardSizedTmdbBackdropUrl } from "../../core/tmdb/tmdbImageUrl.js";
import { isLayoutMirrored } from "../../i18n/layoutDirection.js";
import { scaleUiPx } from "../../platform/uiPlane.js";
import { calculateAdaptivePosterGridMetrics } from "./posterGridLayout.js";

// Android PosterCardStyle in the 1920 px page: 1 dp is 2 px.
export function posterGridStyle({ widthDp = 126, radiusDp = 12, landscape = false } = {}) {
  const width = Math.round(scaleUiPx(widthDp * (landscape ? 1.5 : 1) * 2));
  const height = Math.round(landscape ? width / 1.78 : width * 1.5);
  return `--home-poster-width:${width}px;--home-poster-height:${height}px;--home-poster-radius:${Math.round(scaleUiPx(radiusDp * 2))}px`;
}

export function posterGridStyleFromLayout(layout) {
  return posterGridStyle({
    widthDp: layout?.posterCardWidthDp,
    radiusDp: layout?.posterCardCornerRadiusDp,
    landscape: Boolean(layout?.modernLandscapePostersEnabled)
  });
}

// Android SearchScreen keeps the default 126 dp card and follows only radius and orientation.
export function searchPosterStyle(layout) {
  return posterGridStyle({
    radiusDp: layout?.posterCardCornerRadiusDp,
    landscape: Boolean(layout?.modernLandscapePostersEnabled)
  });
}

// Android PosterShape: anything the addon does not declare as wide or square is a poster.
export function posterShape(item, forceLandscape = false) {
  const declared = String(item?.posterShape || "")
    .trim()
    .toLowerCase();
  if (forceLandscape || declared === "landscape") {
    return "landscape";
  }
  return declared === "square" ? "square" : "poster";
}

// Android GridContentCard: Landscape Poster Mode turns every card wide and shows
// the backdrop family; otherwise the addon's posterShape decides.
export function posterGridArtwork(sourceItem, screen, layout) {
  const forced = Boolean(layout?.modernLandscapePostersEnabled);
  const shape = posterShape(sourceItem, forced);
  const isLandscape = shape === "landscape";
  const item = customPosterForItem(sourceItem, screen, shape, layout);
  const landscapePoster = layout?.alwaysShowLandscapeClearlogo ? "" : item.landscapePoster;
  const wideImage = landscapePoster || item.background || item.backdrop;
  const image = forced ? wideImage || item.poster : item.poster || (isLandscape ? wideImage : "");
  return {
    item,
    forced,
    shapeClass: shape === "poster" ? "" : ` is-${shape}`,
    image: isLandscape ? cardSizedTmdbBackdropUrl(image) : image,
    logo: forced && !landscapePoster ? item.logo || "" : "",
    // Android writes the title on a backdrop without logo when labels are off.
    overlayTitle: forced && !landscapePoster && !item.logo ? item.name || "" : ""
  };
}

export function renderPosterGridLogo(escapedLogo, escapedTitle = "") {
  if (!escapedLogo && escapedTitle) {
    return `<div class="poster-grid-logo"><div class="poster-grid-overlay-title" dir="auto">${escapedTitle}</div></div>`;
  }
  return escapedLogo
    ? `<div class="poster-grid-logo"><img class="poster-grid-logo-image" src="${escapedLogo}" alt="" loading="lazy" decoding="async" onerror="this.parentNode.remove()" /></div>`
    : "";
}

// Without CSS Grid the cards wrap in a flex row: give each one the width its
// column would have, so the row is shared out as in Android's Adaptive grid.
export function fitPosterGridColumns(grid) {
  const card = grid?.querySelector(".seeall-card");
  if (!card || !document.documentElement.classList.contains("no-css-grid")) {
    return;
  }
  const cardStyle = getComputedStyle(card);
  const gap =
    (Number.parseFloat(cardStyle.marginRight) || 0) +
    (Number.parseFloat(cardStyle.marginLeft) || 0);
  const minWidth = Number.parseFloat(cardStyle.getPropertyValue("--home-poster-width"));
  // Every card carries the gap, the last of a row included.
  const width = grid.parentElement.clientWidth - parentPadding(grid.parentElement);
  const metrics = calculateAdaptivePosterGridMetrics(width, minWidth, gap);
  if (!metrics) {
    return;
  }
  grid.style[isLayoutMirrored() ? "marginLeft" : "marginRight"] = `-${gap}px`;
  grid.style.width = "auto";
  grid.style.setProperty("--poster-grid-column-width", `${Math.floor(metrics.cardWidth)}px`);
}

function parentPadding(element) {
  const style = getComputedStyle(element);
  return (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
}
