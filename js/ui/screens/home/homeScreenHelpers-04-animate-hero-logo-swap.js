import { HOME_MODERN_HERO_BACKDROP_CROSSFADE_MS } from "./homeConstants.js";

import {
  preloadHeroLogo,
  prepareHeroImageEnter,
  restoreHeroImageTransition,
  shouldRescaleHeroLogo
} from "./homeScreenHelpers-02-extract-release-date-text.js";

export function animateHeroLogoSwap(logoNode, nextSrc, nextAlt = "", durationMs = HOME_MODERN_HERO_BACKDROP_CROSSFADE_MS, options = {}) {
  if (!(logoNode instanceof HTMLImageElement)) {
    return;
  }

  const normalizedSrc = String(nextSrc || "").trim();
  const normalizedAlt = String(nextAlt || "logo").trim() || "logo";
  const currentSrc = String(logoNode.getAttribute("src") || "").trim();
  const transitionMode = options?.transitionMode || "crossfade";
  const token = Number(logoNode.heroLogoTransitionToken || 0) + 1;
  logoNode.heroLogoTransitionToken = token;

  const clearGhosts = () => {
    logoNode.parentElement?.querySelectorAll?.(".home-hero-logo-transition-ghost")?.forEach((node) => node.remove());
  };

  const finalize = () => {
    if (Number(logoNode.heroLogoTransitionToken || 0) !== token) {
      return;
    }
    restoreHeroImageTransition(logoNode);
    logoNode.classList.remove("home-hero-logo-transition-enter", "is-visible");
    clearGhosts();
  };

  const bindLogoLoadHandlers = () => {
    logoNode.onload = () => {
      if (Number(logoNode.heroLogoTransitionToken || 0) !== token) {
        return;
      }
      syncHeroLogoFallback(logoNode, false);
    };
    logoNode.onerror = () => {
      if (Number(logoNode.heroLogoTransitionToken || 0) !== token) {
        return;
      }
      finalize();
      syncHeroLogoFallback(logoNode, true);
    };
  };

  if (!normalizedSrc) {
    finalize();
    logoNode.remove();
    return;
  }

  if (logoNode.heroLogoSourceUrl === normalizedSrc || (currentSrc === normalizedSrc && !shouldRescaleHeroLogo(normalizedSrc))) {
    finalize();
    logoNode.setAttribute("alt", normalizedAlt);
    bindLogoLoadHandlers();
    if (logoNode.complete) {
      syncHeroLogoFallback(logoNode, Number(logoNode.naturalWidth || 0) === 0);
    }
    return;
  }

  const applySource = (resolvedSrc) => {
    logoNode.heroLogoSourceUrl = normalizedSrc;
    logoNode.setAttribute("src", resolvedSrc || normalizedSrc);
    logoNode.setAttribute("alt", normalizedAlt);
  };

  if (transitionMode === "single-layer") {
    preloadHeroLogo(normalizedSrc).then((result) => {
      if (Number(logoNode.heroLogoTransitionToken || 0) !== token) {
        return;
      }
      bindLogoLoadHandlers();
      if (!result.loaded) {
        finalize();
        syncHeroLogoFallback(logoNode, true);
        applySource(result.src);
        return;
      }
      syncHeroLogoFallback(logoNode, false);
      prepareHeroImageEnter(logoNode, "home-hero-logo-transition-enter");
      applySource(result.src);
      requestAnimationFrame(() => {
        if (Number(logoNode.heroLogoTransitionToken || 0) !== token) {
          return;
        }
        requestAnimationFrame(() => {
          if (Number(logoNode.heroLogoTransitionToken || 0) !== token) {
            return;
          }
          restoreHeroImageTransition(logoNode);
          logoNode.classList.add("is-visible");
          setTimeout(() => finalize(), durationMs);
        });
      });
    });
    return;
  }

  preloadHeroLogo(normalizedSrc).then((result) => {
    if (Number(logoNode.heroLogoTransitionToken || 0) !== token) {
      return;
    }

    bindLogoLoadHandlers();
    if (!result.loaded) {
      finalize();
      syncHeroLogoFallback(logoNode, true);
      applySource(result.src);
      return;
    }

    // A failed logo was already hidden by the fallback: cloning it would paint a
    // broken-image icon for the crossfade duration.
    const canCrossfade = !logoNode.hidden;
    syncHeroLogoFallback(logoNode, false);
    clearGhosts();
    const parent = logoNode.parentElement;
    let ghost = null;
    if (parent && currentSrc && canCrossfade) {
      ghost = logoNode.cloneNode(false);
      ghost.classList.remove("home-hero-logo-transition-enter", "is-visible");
      ghost.classList.add("home-hero-logo-transition-ghost");
      parent.insertBefore(ghost, logoNode);
    }

    prepareHeroImageEnter(logoNode, "home-hero-logo-transition-enter");
    applySource(result.src);

    requestAnimationFrame(() => {
      if (Number(logoNode.heroLogoTransitionToken || 0) !== token) {
        return;
      }
      requestAnimationFrame(() => {
        if (Number(logoNode.heroLogoTransitionToken || 0) !== token) {
          return;
        }
        restoreHeroImageTransition(logoNode);
        logoNode.classList.add("is-visible");
        ghost?.classList?.add("is-fading-out");
        setTimeout(() => {
          finalize();
        }, durationMs);
      });
    });
  });
}

function syncHeroLogoFallback(logoNode, failed) {
  if (!logoNode) {
    return;
  }
  const titleNode = logoNode.parentElement?.querySelector?.(".home-hero-title-text");
  if (failed) {
    logoNode.hidden = true;
    // Inline display:none overrides `.home-screen-shell .home-hero-logo { display: block }`.
    logoNode.style?.setProperty?.("display", "none");
    logoNode.parentElement?.querySelectorAll?.(".home-hero-logo-transition-ghost")?.forEach((node) => node.remove());
    if (titleNode) {
      const hasTitleText = Boolean(String(titleNode.textContent || "").trim());
      titleNode.classList.toggle("is-hidden", !hasTitleText);
    }
    return;
  }
  logoNode.hidden = false;
  logoNode.style?.removeProperty?.("display");
  titleNode?.classList?.add?.("is-hidden");
}

export function parseRuntimeMinutes(value) {
  if (value == null || value === "") {
    return 0;
  }
  const numberValue = Number(value);
  if (Number.isFinite(numberValue) && numberValue > 0) {
    return numberValue;
  }
  const text = String(value).toLowerCase();
  const hourMatch = text.match(/(\d+(?:\.\d+)?)\s*h/);
  const minuteMatch = text.match(/(\d+)\s*(?:m|min)/);
  if (hourMatch || minuteMatch) {
    const hours = hourMatch ? Number(hourMatch[1]) : 0;
    const minutes = minuteMatch ? Number(minuteMatch[1]) : 0;
    return Math.round(hours * 60 + minutes);
  }
  const leading = text.match(/^(\d+)/);
  return leading ? Number(leading[1]) : 0;
}

export function formatDurationMinutes(totalMinutes) {
  const minutesValue = Number(totalMinutes || 0);
  if (!Number.isFinite(minutesValue) || minutesValue <= 0) {
    return "";
  }
  const roundedMinutes = Math.max(0, Math.round(minutesValue));
  const hours = Math.floor(roundedMinutes / 60);
  const minutes = roundedMinutes % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${minutes}m`;
}

export function normalizeCollectionPosterShape(value) {
  const normalized = String(value || "")
    .trim()
    .toUpperCase();
  if (normalized === "POSTER") {
    return "POSTER";
  }
  if (normalized === "LANDSCAPE" || normalized === "WIDE") {
    return "LANDSCAPE";
  }
  return "SQUARE";
}

export function normalizeAnimatedCollectionAssetUrl(value) {
  const normalized = String(value || "").trim();
  if (!normalized) {
    return "";
  }
  if (/\.gifv(?:$|[?#])/i.test(normalized)) {
    return normalized.replace(/\.gifv(?=($|[?#]))/i, ".gif");
  }
  return normalized;
}

export function isCollectionFolderItem(item = {}) {
  return (
    String(item?.heroSource || "").toLowerCase() === "collection" ||
    String(item?.type || item?.apiType || "").toLowerCase() === "collection_folder" ||
    Boolean(item?.collectionId && item?.folderId)
  );
}
