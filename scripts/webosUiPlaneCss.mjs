import postcss from "postcss";

// webOS HD/Full HD sets cap the graphics plane at 1280x720. When the manifest
// still asks for 1920x1080, the compositor clips the page instead of scaling
// it. The webOS package boots a 1280x720 layout in the top-left of that canvas
// from a copy of the stylesheet whose sizes are resolved against 1920x1080 and
// scaled to two thirds. Media queries stay in the real 1920px viewport so they
// match the same layout branch as the 1080p app.
export const WEBOS_UI_PLANE_WIDTH = 1280;
export const WEBOS_UI_PLANE_HEIGHT = 720;
export const WEBOS_UI_PLANE_DESIGN_WIDTH = 1920;
export const WEBOS_UI_PLANE_DESIGN_HEIGHT = 1080;
export const WEBOS_UI_PLANE_SCALE = WEBOS_UI_PLANE_WIDTH / WEBOS_UI_PLANE_DESIGN_WIDTH;

const VIEWPORT_UNIT_PX = Object.freeze({
  vw: WEBOS_UI_PLANE_DESIGN_WIDTH / 100,
  vh: WEBOS_UI_PLANE_DESIGN_HEIGHT / 100,
  vmin: WEBOS_UI_PLANE_DESIGN_HEIGHT / 100,
  vmax: WEBOS_UI_PLANE_DESIGN_WIDTH / 100
});

function formatPx(value) {
  const rounded = Number(Number(value).toFixed(4));
  return `${Object.is(rounded, -0) ? 0 : rounded}px`;
}

function resolveDesignViewportUnits(value) {
  return value.replace(/(-?\d*\.?\d+)(vw|vh|vmin|vmax)\b/gi, (match, amount, unit) => {
    const multiplier = VIEWPORT_UNIT_PX[String(unit).toLowerCase()];
    const resolved = Number(amount) * multiplier;
    return Number.isFinite(resolved) ? formatPx(resolved) : match;
  });
}

function scalePx(value) {
  return value.replace(/(-?\d*\.?\d+)px\b/gi, (match, amount) => {
    const scaled = Number(amount) * WEBOS_UI_PLANE_SCALE;
    return Number.isFinite(scaled) ? formatPx(scaled) : match;
  });
}

export function createWebOsUiPlaneCssPlugin() {
  return {
    postcssPlugin: "nuvio-webos-ui-plane-css",
    OnceExit(root) {
      root.walkDecls((decl) => {
        if (!decl.value || decl.value.includes("url(")) {
          return;
        }
        const resolved = resolveDesignViewportUnits(decl.value);
        const scaled = scalePx(resolved);
        if (scaled !== decl.value) {
          decl.value = scaled;
        }
      });

      const rootRule = postcss.rule({ selector: "html, body" });
      rootRule.append({ prop: "width", value: `${WEBOS_UI_PLANE_WIDTH}px` });
      rootRule.append({ prop: "height", value: `${WEBOS_UI_PLANE_HEIGHT}px` });
      rootRule.append({ prop: "overflow", value: "hidden" });
      root.append(rootRule);

      // Keep position:fixed overlays bounded by the 1280x720 plane instead of
      // the clipped 1920x1080 viewport.
      const bodyRule = postcss.rule({ selector: "body" });
      bodyRule.append({ prop: "transform", value: "translate(0, 0)" });
      root.append(bodyRule);
    }
  };
}

createWebOsUiPlaneCssPlugin.postcss = true;

export async function buildWebOsUiPlaneCss(css, { from = undefined, to = undefined } = {}) {
  const result = await postcss([createWebOsUiPlaneCssPlugin()]).process(css, { from, to });
  return result.css;
}

export function buildWebOsUiPlaneBootScript() {
  return `(function () {
      var viewportWidth = Number(window.innerWidth) || 1920;
      var viewportHeight = Number(window.innerHeight) || 1080;
      var screenWidth = Number(window.screen && window.screen.width) || 0;
      var screenHeight = Number(window.screen && window.screen.height) || 0;
      var clipped =
        screenWidth > 0 &&
        screenHeight > 0 &&
        (viewportWidth > screenWidth || viewportHeight > screenHeight);
      if (clipped) {
        window.__NUVIO_WEBOS_UI_PLANE__ = { width: 1280, height: 720, scale: 2 / 3 };
        try {
          Object.defineProperty(window, "innerWidth", {
            configurable: true,
            get: function () {
              return 1280;
            }
          });
          Object.defineProperty(window, "innerHeight", {
            configurable: true,
            get: function () {
              return 720;
            }
          });
        } catch (_) {}
      }
      document.write('<link rel="stylesheet" href="css/bundle' + (clipped ? "-720" : "") + '.css" />');
    })();`;
}
