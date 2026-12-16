export const SIDEBAR_ROOT_ROUTES = new Set([
  "home",
  "search",
  "library",
  "calendar",
  "settings",
  "discover"
]);

// Matches Android TV's LegacySidebarScaffold/ModernSidebarScaffold presence
// tween: 520 ms FastOutSlowIn, alpha and an 80 dp slide out to the start edge.
export const SIDEBAR_EXIT_DURATION_MS = 520;
const SIDEBAR_EXIT_FALLBACK_MS = 700;
const SIDEBAR_SELECTOR = ".root-sidebar-legacy, .modern-sidebar-shell";

export function shouldAnimateSidebarExit(fromRoute = "", toRoute = "") {
  const from = String(fromRoute || "");
  const to = String(toRoute || "");
  return SIDEBAR_ROOT_ROUTES.has(from) && !SIDEBAR_ROOT_ROUTES.has(to);
}

function prefersReducedMotion(documentLike = globalThis.document) {
  try {
    return Boolean(documentLike?.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch (_) {
    return false;
  }
}

export function createSidebarExitLayer(documentLike, sidebar, options = {}) {
  if (!documentLike?.body || typeof documentLike.createElement !== "function" || typeof sidebar?.cloneNode !== "function") {
    return null;
  }
  const clone = sidebar.cloneNode(true);
  clone.removeAttribute?.("id");
  clone.setAttribute?.("aria-hidden", "true");
  clone.classList?.add("nuvio-sidebar-exit-clone");
  clone.classList?.remove?.("focusable");
  clone.querySelectorAll?.(".focusable, [tabindex]").forEach((node) => {
    node.removeAttribute?.("tabindex");
    node.classList?.remove?.("focusable", "focused");
  });

  const layer = documentLike.createElement("div");
  layer.className = "home-shell nuvio-sidebar-exit-layer";
  layer.setAttribute("aria-hidden", "true");
  layer.appendChild(clone);
  documentLike.body.appendChild(layer);

  const scheduleFrame =
    options.requestAnimationFrame ||
    (typeof globalThis.requestAnimationFrame === "function"
      ? globalThis.requestAnimationFrame.bind(globalThis)
      : (callback) => setTimeout(callback, 16));
  const scheduleTimeout =
    options.setTimeout || (typeof globalThis.setTimeout === "function" ? globalThis.setTimeout.bind(globalThis) : null);
  const cancelTimeout =
    options.clearTimeout || (typeof globalThis.clearTimeout === "function" ? globalThis.clearTimeout.bind(globalThis) : null);

  let frameId = null;
  let timerId = null;
  let settled = false;
  const cleanup = () => {
    if (settled) return;
    settled = true;
    if (frameId !== null) cancelTimeout?.(frameId);
    if (timerId !== null) cancelTimeout?.(timerId);
    if (typeof layer.remove === "function") layer.remove();
    else layer.parentNode?.removeChild?.(layer);
  };

  frameId = scheduleFrame(() => {
    layer.classList.add("is-leaving");
  });
  if (timerId === null && scheduleTimeout) {
    timerId = scheduleTimeout(cleanup, SIDEBAR_EXIT_FALLBACK_MS);
  }

  const onTransitionEnd = (event) => {
    if (event?.target !== clone) return;
    if (event.propertyName && event.propertyName !== "opacity" && event.propertyName !== "transform") return;
    cleanup();
  };
  clone.addEventListener?.("transitionend", onTransitionEnd);
  layer.addEventListener?.("transitionend", onTransitionEnd);

  return { layer, clone, cleanup };
}

export function startSidebarExitTransition(container, fromRoute, toRoute, documentLike = globalThis.document) {
  if (!shouldAnimateSidebarExit(fromRoute, toRoute) || prefersReducedMotion(documentLike)) {
    return null;
  }
  const sidebar = container?.querySelector?.(SIDEBAR_SELECTOR);
  if (!sidebar) {
    return null;
  }
  return createSidebarExitLayer(documentLike, sidebar);
}
