import postcss from "postcss";

// webOS HD/Full HD sets can give a 1920x1080 manifest a smaller graphics plane
// without scaling it, clipping the page. The packaged entry point measures the
// plane at boot and sets the root rem size; this stylesheet expresses every
// 1080p design length in rem (1rem = 100 design px) so the whole app scales to
// the real plane. Media queries stay in the 1920px viewport so they keep the
// same layout branch as the 1080p app.
export const WEBOS_UI_PLANE_DESIGN_WIDTH = 1920;
export const WEBOS_UI_PLANE_DESIGN_HEIGHT = 1080;
// At 1920px the app's base rem (--tv-body-text) resolves to 22.656px.
export const WEBOS_UI_PLANE_DESIGN_REM_PX = 22.656;

const VIEWPORT_UNIT_PX = Object.freeze({
  vw: WEBOS_UI_PLANE_DESIGN_WIDTH / 100,
  vh: WEBOS_UI_PLANE_DESIGN_HEIGHT / 100,
  vmin: WEBOS_UI_PLANE_DESIGN_HEIGHT / 100,
  vmax: WEBOS_UI_PLANE_DESIGN_WIDTH / 100
});

function formatRem(value) {
  const rounded = Number(Number(value).toFixed(6));
  return `${Object.is(rounded, -0) ? 0 : rounded}rem`;
}

function toDesignRem(value) {
  return value.replace(/(-?\d*\.?\d+)(px|rem|vw|vh|vmin|vmax)\b/gi, (match, amount, unit) => {
    const number = Number(amount);
    const normalizedUnit = String(unit).toLowerCase();
    let designPx = number;
    if (normalizedUnit === "rem") {
      designPx = number * WEBOS_UI_PLANE_DESIGN_REM_PX;
    } else if (normalizedUnit !== "px") {
      designPx = number * VIEWPORT_UNIT_PX[normalizedUnit];
    }
    return Number.isFinite(designPx) ? formatRem(designPx / 100) : match;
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
        const scaled = toDesignRem(decl.value);
        if (scaled !== decl.value) {
          decl.value = scaled;
        }
      });

      const rootRule = postcss.rule({ selector: "html, body" });
      rootRule.append({ prop: "overflow", value: "hidden" });
      root.append(rootRule);

      // Keep position:fixed overlays bounded by the measured plane instead of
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
        var planeWidth = screenWidth;
        var planeHeight = screenHeight;
        var scale = Math.min(planeWidth / 1920, planeHeight / 1080);
        if (!(scale > 0)) {
          planeWidth = 1280;
          planeHeight = 720;
          scale = 2 / 3;
        }
        window.__NUVIO_WEBOS_UI_PLANE__ = {
          width: planeWidth,
          height: planeHeight,
          scale: scale
        };
        var root = document.documentElement;
        if (root && root.style) {
          root.style.fontSize = scale * 100 + "px";
          root.style.width = planeWidth + "px";
          root.style.height = planeHeight + "px";
          root.style.overflow = "hidden";
        }
        try {
          Object.defineProperty(window, "innerWidth", {
            configurable: true,
            get: function () {
              return planeWidth;
            }
          });
          Object.defineProperty(window, "innerHeight", {
            configurable: true,
            get: function () {
              return planeHeight;
            }
          });
        } catch (_) {}
      }
      document.write('<link rel="stylesheet" href="css/bundle' + (clipped ? "-plane" : "") + '.css" />');
    })();`;
}
