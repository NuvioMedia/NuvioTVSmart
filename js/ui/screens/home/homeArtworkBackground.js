import { ArtworkBackground } from "../../components/artworkBackground.js";
import { isLayoutMirrored } from "../../../i18n/layoutDirection.js";

/** The Background Mode of a Modern layout, "NORMAL" when it draws none. */
export function homeBackgroundMode(layoutMode, layoutPrefs) {
  return (layoutMode === "modern" && layoutPrefs?.homeBackgroundMode) || "NORMAL";
}

export function homeBackgroundClass(mode) {
  return mode === "NORMAL" ? "" : "home-artwork-background";
}

/** The background of a mounted Modern hero, or null in Normal. */
export function heroArtworkBackground(screen) {
  const mode = homeBackgroundMode(screen.layoutMode, screen.layoutPrefs);
  const media =
    mode === "NORMAL" ? null : screen.container?.querySelector(".home-modern-hero-media");
  const edge = media?.querySelector(".artwork-edge");
  const shell = edge?.closest(".home-artwork-background");
  if (!shell?.querySelector(".artwork-base")) return null;
  const background = (screen.artworkBackground ||= new ArtworkBackground());
  const fullScreen = Boolean(screen.layoutPrefs.modernHeroFullScreenBackdropEnabled);
  const signature = `${mode}|${shell.className}|${window.innerWidth}|${isLayoutMirrored()}`;
  if (background.edge !== edge || background.signature !== signature) {
    background.signature = signature;
    // Offsets, not the bounding box: the page can still be sliding in.
    let mediaLeft = 0;
    for (let node = media; node; node = node.offsetParent) mediaLeft += node.offsetLeft;
    background.mount(
      shell,
      {
        mode,
        mediaLeft,
        mediaWidth: media.offsetWidth,
        mediaHeight: media.offsetHeight,
        sideFade: fullScreen ? 0.9 : 0.45,
        bottomFade: fullScreen ? 0.43 : 0.3
      },
      shownBackdropUrl(media)
    );
  }
  return background;
}

function shownBackdropUrl(media) {
  const backdrop = media.querySelector(
    ".home-hero-backdrop:not(.home-hero-backdrop-transition-ghost)"
  );
  return backdrop?.heroBackdropCanvasSrc || backdrop?.getAttribute("src") || "";
}

/** Follows the backdrop a render left in the hero; later changes go through its crossfade. */
export function syncHomeArtworkBackground(screen) {
  const background = heroArtworkBackground(screen);
  background?.show(shownBackdropUrl(background.edge.parentNode));
}
