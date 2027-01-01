// Samsung 21:9/32:9 panels (21:9 = 2.33, 32:9 = 3.56) need the extensive
// base screen resolution plus a device-width viewport to fill the whole panel.
// Standard 16:9 Tizen sets keep the fixed 1920x1080 canvas they were built for.
export const TIZEN_STANDARD_VIEWPORT =
  "width=1920, height=1080, initial-scale=1.0, maximum-scale=1.0, user-scalable=no";
export const TIZEN_ULTRAWIDE_VIEWPORT =
  "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no";
export const TIZEN_ULTRAWIDE_MIN_ASPECT_RATIO = 1.9;
export const TIZEN_BASE_SCREEN_RESOLUTION_KEY =
  "http://tizen.org/metadata/app_ui_type/base_screen_resolution";
export const TIZEN_BASE_SCREEN_RESOLUTION_VALUE = "extensive";
export const TIZEN_BASE_SCREEN_RESOLUTION_METADATA = `<tizen:metadata key="${TIZEN_BASE_SCREEN_RESOLUTION_KEY}" value="${TIZEN_BASE_SCREEN_RESOLUTION_VALUE}"/>`;

export function isTizenUltrawideViewport(width, height) {
  const w = Number(width);
  const h = Number(height);
  return (
    Number.isFinite(w) &&
    Number.isFinite(h) &&
    w > 0 &&
    h > 0 &&
    w / h > TIZEN_ULTRAWIDE_MIN_ASPECT_RATIO
  );
}

// ES5: runs in Tizen 3/4 (Chromium 47/56) before the app bundle loads.
export function buildTizenViewportBootScript() {
  return `  <script>
    (function configureTizenViewport() {
      var root = document.documentElement;
      var ultrawide = false;
      try {
        var width = Number(window.innerWidth || (root && root.clientWidth) || (window.screen && window.screen.width)) || 0;
        var height = Number(window.innerHeight || (root && root.clientHeight) || (window.screen && window.screen.height)) || 0;
        ultrawide = width > 0 && height > 0 && width / height > ${TIZEN_ULTRAWIDE_MIN_ASPECT_RATIO};
      } catch (error) {
        ultrawide = false;
      }
      if (ultrawide) {
        try {
          if (root && root.classList) {
            root.classList.add("tizen-ultrawide");
          }
        } catch (error) {}
        return;
      }
      try {
        var viewport = document.querySelector("meta[name='viewport']");
        if (viewport) {
          viewport.setAttribute("content", "${TIZEN_STANDARD_VIEWPORT}");
        }
      } catch (error) {}
    }());
  </script>`;
}

export function buildTizenViewportHead() {
  return `  <meta name="viewport" content="${TIZEN_ULTRAWIDE_VIEWPORT}" />\n${buildTizenViewportBootScript()}`;
}

export function upsertTizenBaseScreenResolutionMetadata(xml) {
  const source = String(xml ?? "");
  const metadataPattern =
    /<tizen:metadata\b(?=[^>]*\bkey=["']http:\/\/tizen\.org\/metadata\/app_ui_type\/base_screen_resolution["'])[^>]*\/>/i;
  if (metadataPattern.test(source)) {
    return source.replace(metadataPattern, TIZEN_BASE_SCREEN_RESOLUTION_METADATA);
  }
  const widgetPattern = /<widget\b[^>]*>/;
  if (!widgetPattern.test(source)) {
    throw new Error("Invalid Tizen config.xml: missing <widget> root tag.");
  }
  return source.replace(
    widgetPattern,
    (match) => `${match}\n    ${TIZEN_BASE_SCREEN_RESOLUTION_METADATA}`
  );
}

export const TIZEN_BASE_SCREEN_RESOLUTION_METADATA_XML = `  ${TIZEN_BASE_SCREEN_RESOLUTION_METADATA}`;
