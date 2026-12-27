import { customPosterForItem } from "../../core/poster/customPoster.js";
import { cardSizedTmdbBackdropUrl } from "../../core/tmdb/tmdbImageUrl.js";
import { scaleUiPx } from "../../platform/uiPlane.js";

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

// Android GridContentCard: Landscape Poster Mode turns every card wide and shows
// the backdrop family; otherwise an item is wide only when its addon says so.
export function posterGridArtwork(sourceItem, screen, layout) {
  const forced = Boolean(layout?.modernLandscapePostersEnabled);
  const isLandscape =
    forced ||
    String(sourceItem.posterShape || "")
      .trim()
      .toLowerCase() === "landscape";
  const item = customPosterForItem(
    sourceItem,
    screen,
    isLandscape ? "landscape" : "poster",
    layout
  );
  const landscapePoster = layout?.alwaysShowLandscapeClearlogo ? "" : item.landscapePoster;
  const wideImage = landscapePoster || item.background || item.backdrop;
  const image = forced ? wideImage || item.poster : item.poster || (isLandscape ? wideImage : "");
  return {
    item,
    forced,
    isLandscape,
    image: isLandscape ? cardSizedTmdbBackdropUrl(image) : image,
    logo: forced && !landscapePoster ? item.logo || "" : ""
  };
}

export function renderPosterGridLogo(escapedLogo) {
  return escapedLogo
    ? `<div class="poster-grid-logo"><img class="poster-grid-logo-image" src="${escapedLogo}" alt="" loading="lazy" decoding="async" onerror="this.parentNode.remove()" /></div>`
    : "";
}
