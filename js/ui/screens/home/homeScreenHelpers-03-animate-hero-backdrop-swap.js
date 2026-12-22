import { HOME_MODERN_HERO_BACKDROP_CROSSFADE_MS } from "./homeConstants.js";

import {
  preloadHeroBackdrop,
  prepareHeroImageEnter,
  restoreHeroImageTransition
} from "./homeScreenHelpers-02-extract-release-date-text.js";

export function animateHeroBackdropSwap(
  backdrop,
  nextSrc,
  nextAlt = "",
  durationMs = HOME_MODERN_HERO_BACKDROP_CROSSFADE_MS,
  options = {}
) {
  if (!(backdrop instanceof HTMLImageElement)) {
    return;
  }

  const normalizedSrc = String(nextSrc || "").trim();
  // Decorative: the logo/brand carries the title, and a pending backdrop would
  // otherwise paint it as alt text over the hero.
  const normalizedAlt = "";
  const currentSrc = String(backdrop.heroBackdropCanvasSrc || backdrop.getAttribute("src") || "").trim();
  const transitionMode = options?.transitionMode || "crossfade";
  const token = Number(backdrop.heroBackdropTransitionToken || 0) + 1;
  backdrop.heroBackdropTransitionToken = token;

  const parent = backdrop.parentElement;
  // The visible bitmap layer on Tizen; the <img> stays the hero's anchor element.
  const getCanvas = () => parent?.querySelector?.(".home-hero-backdrop-canvas:not(.home-hero-backdrop-transition-ghost)") || null;

  const releaseCanvasLayer = (node) => {
    if (!node) {
      return;
    }
    if (String(node.tagName || "").toUpperCase() === "CANVAS") {
      node.width = 0;
      node.height = 0;
    }
    node.remove?.();
  };

  const clearGhosts = () => {
    parent?.querySelectorAll?.(".home-hero-backdrop-transition-ghost")?.forEach(releaseCanvasLayer);
  };

  const finalize = () => {
    if (Number(backdrop.heroBackdropTransitionToken || 0) !== token) {
      return;
    }
    restoreHeroImageTransition(backdrop);
    const canvas = getCanvas();
    if (canvas) {
      restoreHeroImageTransition(canvas);
    }
    backdrop.classList.remove("home-hero-backdrop-transition-enter", "is-visible");
    getCanvas()?.classList?.remove("home-hero-backdrop-transition-enter", "is-visible");
    clearGhosts();
  };

  // Turns the layer showing the current artwork into the fading-out ghost.
  const createGhost = () => {
    const canvas = getCanvas();
    if (canvas) {
      canvas.classList.remove("home-hero-backdrop-transition-enter", "is-visible");
      canvas.classList.add("home-hero-backdrop-transition-ghost");
      return canvas;
    }
    if (!parent || !currentSrc) {
      return null;
    }
    const ghost = backdrop.cloneNode(false);
    ghost.classList.remove("home-hero-backdrop-transition-enter", "is-visible");
    ghost.classList.add("home-hero-backdrop-transition-ghost");
    parent.insertBefore(ghost, backdrop);
    return ghost;
  };

  const showImageLayer = () => {
    releaseCanvasLayer(getCanvas());
    backdrop.heroBackdropCanvasSrc = "";
    backdrop.style.removeProperty("visibility");
  };

  if (!normalizedSrc) {
    finalize();
    showImageLayer();
    backdrop.removeAttribute("src");
    backdrop.setAttribute("alt", normalizedAlt);
    backdrop.classList.add("placeholder");
    return;
  }

  if (currentSrc === normalizedSrc) {
    finalize();
    backdrop.setAttribute("alt", normalizedAlt);
    backdrop.classList.remove("placeholder");
    return;
  }

  preloadHeroBackdrop(normalizedSrc).then((result) => {
    if (Number(backdrop.heroBackdropTransitionToken || 0) !== token || backdrop.isConnected === false) {
      return;
    }
    const bitmap = result.bitmap;
    const singleLayer = transitionMode === "single-layer";

    if (!bitmap && !result.loaded) {
      finalize();
      showImageLayer();
      backdrop.setAttribute("src", normalizedSrc);
      backdrop.setAttribute("alt", normalizedAlt);
      backdrop.classList.remove("placeholder");
      return;
    }

    clearGhosts();
    let ghost = null;
    if (!singleLayer) {
      ghost = createGhost();
    }

    let layer = backdrop;
    if (bitmap && parent) {
      const previousCanvas = getCanvas();
      if (singleLayer && previousCanvas) {
        // Reuse the layer in place instead of churning the compositor with a
        // fresh canvas per swap. The enter reset below hides the reused layer
        // first, otherwise the new artwork would paint and fade the old one out.
        layer = previousCanvas;
        layer.classList.remove("home-hero-backdrop-transition-ghost", "is-fading-out");
      } else {
        layer = document.createElement("canvas");
        layer.className = "home-hero-backdrop home-hero-backdrop-canvas";
        // Last in the wrap, so it paints above the fading ghost.
        parent.appendChild(layer);
        releaseCanvasLayer(previousCanvas);
      }
      layer.width = bitmap.width;
      layer.height = bitmap.height;
      layer.getContext("2d")?.drawImage(bitmap, 0, 0);
      prepareHeroImageEnter(layer, "home-hero-backdrop-transition-enter");
      backdrop.heroBackdropCanvasSrc = normalizedSrc;
      // Dropping src releases the full-size decode; the canvas carries the artwork.
      backdrop.removeAttribute("src");
      backdrop.style.setProperty("visibility", "hidden");
    } else {
      showImageLayer();
      backdrop.setAttribute("src", normalizedSrc);
      prepareHeroImageEnter(layer, "home-hero-backdrop-transition-enter");
    }
    backdrop.classList.remove("placeholder");
    backdrop.setAttribute("alt", normalizedAlt);

    const reveal = () => {
      if (Number(backdrop.heroBackdropTransitionToken || 0) !== token || backdrop.isConnected === false) {
        return;
      }
      restoreHeroImageTransition(layer);
      layer.classList.add("is-visible");
      ghost?.classList?.add("is-fading-out");
      setTimeout(() => {
        finalize();
      }, durationMs);
    };
    requestAnimationFrame(() => {
      if (Number(backdrop.heroBackdropTransitionToken || 0) !== token || backdrop.isConnected === false) {
        return;
      }
      // The reset painted one frame with transitions suppressed; the next
      // frame restores them and fades the settled artwork in.
      requestAnimationFrame(reveal);
    });
  });
}
