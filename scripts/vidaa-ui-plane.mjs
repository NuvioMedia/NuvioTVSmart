import { buildWebOsUiPlaneCss } from "./webosUiPlaneCss.mjs";

export const VIDAA_DESIGN_WIDTH = 1920;
export const VIDAA_DESIGN_HEIGHT = 1080;

// VIDAA's TV Browser keeps a fixed 1280x720 layout surface and ignores the
// viewport meta. Reuse the webOS 1080p plane CSS (design lengths in rem) and
// scale the root so VIDAA lays out the same 1920x1080 canvas as Tizen.
export function buildVidaaUiPlaneBootScript() {
  return `(function () {
      var viewportWidth = Number(window.innerWidth) || 1920;
      var viewportHeight = Number(window.innerHeight) || 1080;
      var screenWidth = Number(window.screen && window.screen.width) || 0;
      var screenHeight = Number(window.screen && window.screen.height) || 0;
      var planeWidth = Math.min(viewportWidth, screenWidth || viewportWidth);
      var planeHeight = Math.min(viewportHeight, screenHeight || viewportHeight);
      var scale = Math.min(planeWidth / 1920, planeHeight / 1080);
      window.__NUVIO_WEBOS_UI_PLANE__ = { width: planeWidth, height: planeHeight, scale: scale };
      var root = document.documentElement;
      if (root && root.style) {
        root.style.fontSize = scale * 100 + "px";
        root.style.width = planeWidth + "px";
        root.style.height = planeHeight + "px";
        root.style.overflow = "hidden";
      }
    })();`;
}

export async function buildVidaaUiPlaneCss(css, options = {}) {
  return buildWebOsUiPlaneCss(css, options);
}
