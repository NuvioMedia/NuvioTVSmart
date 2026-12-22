// The webOS package renders a scaled design-pixel layout when the TV's graphics
// plane is smaller than 1920x1080 (1280x720 on Full HD and HD sets). App code
// sees the real plane viewport through innerWidth/innerHeight; these helpers
// scale the 1080p design sizes and keep CSS viewport units bounded to that plane.
export function getUiLayoutScale() {
  const scale = Number(globalThis.__NUVIO_WEBOS_UI_PLANE__?.scale);
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

export function scaleUiPx(value) {
  return Number(value) * getUiLayoutScale();
}

export function formatCssVw(value) {
  const plane = globalThis.__NUVIO_WEBOS_UI_PLANE__;
  if (plane?.width > 0) {
    const px = (Number(value) / 100) * Number(plane.width);
    return `${Number(px.toFixed(4))}px`;
  }
  return `${value}vw`;
}

export function formatCssVh(value, digits = 2) {
  const plane = globalThis.__NUVIO_WEBOS_UI_PLANE__;
  if (plane?.height > 0) {
    const px = (Number(value) / 100) * Number(plane.height);
    return `${px.toFixed(digits)}px`;
  }
  return `${Number(value).toFixed(digits)}vh`;
}
