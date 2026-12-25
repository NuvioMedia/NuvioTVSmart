// Android mirrors the whole interface for Arabic and Hebrew. Here that takes a
// mirrored stylesheet (scripts/rtlCss.mjs), dir="rtl" on the page, and this
// module, which lets the scrolling and D-pad code keep reasoning from the start
// edge: while the page is mirrored, scrollLeft, offsetLeft, getBoundingClientRect
// and the Left/Right keys are reported as if it were drawn left to right.
//
// Anything inside dir="ltr" (the seek bar, the player buttons, codes) keeps its
// real coordinates and keys, as with LocalLayoutDirection on Android.

const MIRRORED_KEYS = {
  37: { keyCode: 39, name: "Right" },
  39: { keyCode: 37, name: "Left" }
};
const SHEET_TIMEOUT_MS = 5000;

let mirrored = false;
let installed = false;
let native = null;
// Engines before Chromium 85 count scrollLeft down from its maximum.
let scrollCountsDown = false;
let base = null;
let sheet = null;
let keepsPhysicalArrows = () => false;

export function isLayoutMirrored() {
  return mirrored;
}

/** The player: Left always rewinds, only its panels follow the page. */
export function setPhysicalArrowsProvider(provider) {
  keepsPhysicalArrows = provider;
}

function followsPage(node) {
  if (!mirrored || !node || typeof node.closest !== "function") return false;
  // The decoder is positioned on the real screen.
  if (node.tagName === "VIDEO" || node.tagName === "OBJECT") return false;
  const scope = node.closest('[dir="ltr"],[dir="rtl"]');
  return Boolean(scope) && scope.getAttribute("dir") === "rtl";
}

/** A title with its own direction is still placed by the box around it. */
function placedByPage(node) {
  if (node.tagName === "VIDEO" || node.tagName === "OBJECT") return false;
  return followsPage(node.parentElement || node);
}

function maxScroll(node) {
  return Math.max(0, node.scrollWidth - node.clientWidth);
}

/** Convert between the distance from the start edge and the engine's scrollLeft. */
function convertScroll(node, value) {
  return scrollCountsDown ? maxScroll(node) - value : value ? -value : 0;
}

function readNativeDescriptors() {
  const get = (proto, name) => proto && Object.getOwnPropertyDescriptor(proto, name);
  const scrollLeft = get(globalThis.Element?.prototype, "scrollLeft");
  const offsetLeft = get(globalThis.HTMLElement?.prototype, "offsetLeft");
  const rect = globalThis.Element?.prototype?.getBoundingClientRect;
  // Chromium 38 (webOS 3) keeps these on each node, where they cannot be replaced.
  if (!scrollLeft?.get || !scrollLeft.set || !offsetLeft?.get || !rect) return null;
  return { scrollLeft, offsetLeft, rect };
}

export function supportsMirroredLayout() {
  if (typeof document === "undefined") return false;
  native = native || readNativeDescriptors();
  return Boolean(native);
}

function detectScrollType() {
  const probe = document.createElement("div");
  probe.setAttribute("dir", "rtl");
  probe.style.cssText =
    "position:absolute;top:-99px;width:4px;height:1px;overflow:scroll;visibility:hidden";
  probe.innerHTML = '<div style="width:8px;height:1px"></div>';
  document.body.appendChild(probe);
  scrollCountsDown = native.scrollLeft.get.call(probe) > 0;
  document.body.removeChild(probe);
}

function swapArrow(event) {
  const swap = MIRRORED_KEYS[Number(event.keyCode || event.which || 0)];
  if (!swap) return;
  const arrow = `Arrow${swap.name}`;
  for (const [name, value] of [
    ["keyCode", swap.keyCode],
    ["which", swap.keyCode],
    ["key", event.key === "Left" || event.key === "Right" ? swap.name : arrow],
    ["code", arrow]
  ]) {
    Object.defineProperty(event, name, { configurable: true, value });
  }
}

// A key keeps the meaning it had when it went down: focus can leave or enter a
// left-to-right area before it is released.
const heldArrows = new Map();

export function mirrorKeyEvent(event) {
  const code = Number(event?.keyCode || event?.which || 0);
  if (!mirrored || !MIRRORED_KEYS[code]) return;
  let swap;
  if (heldArrows.has(code) && (event.type === "keyup" || event.repeat)) {
    swap = heldArrows.get(code);
  } else {
    const focused = document.activeElement;
    const inLtrArea = Boolean(focused?.closest?.('[dir="ltr"]')) && !followsPage(focused);
    swap = !inLtrArea && !keepsPhysicalArrows();
  }
  if (event.type === "keyup") heldArrows.delete(code);
  else heldArrows.set(code, swap);
  if (swap) swapArrow(event);
}

function install() {
  if (installed) return;
  installed = true;
  const { scrollLeft, offsetLeft, rect } = native;

  Object.defineProperty(Element.prototype, "scrollLeft", {
    configurable: true,
    enumerable: scrollLeft.enumerable,
    get() {
      const value = scrollLeft.get.call(this);
      return followsPage(this) ? convertScroll(this, value) : value;
    },
    set(value) {
      scrollLeft.set.call(
        this,
        followsPage(this) ? convertScroll(this, Math.max(0, Number(value) || 0)) : value
      );
    }
  });

  Object.defineProperty(HTMLElement.prototype, "offsetLeft", {
    configurable: true,
    enumerable: offsetLeft.enumerable,
    get() {
      const value = offsetLeft.get.call(this);
      if (!placedByPage(this)) return value;
      const parent = this.offsetParent || document.documentElement;
      return parent.clientWidth - value - this.offsetWidth;
    }
  });

  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    const box = rect.call(this);
    if (!placedByPage(this)) return box;
    const left = window.innerWidth - box.right;
    return {
      x: left,
      y: box.top,
      left,
      right: left + box.width,
      top: box.top,
      bottom: box.bottom,
      width: box.width,
      height: box.height
    };
  };

  for (const name of ["scrollTo", "scrollBy"]) {
    const original = Element.prototype[name];
    if (typeof original !== "function") continue;
    Element.prototype[name] = function scrollFromStart(options, top) {
      if (!followsPage(this)) return original.apply(this, arguments);
      const target = options && typeof options === "object" ? options : { left: options, top };
      const by = name === "scrollBy";
      const goalTop = target.top == null ? null : Number(target.top) + (by ? this.scrollTop : 0);
      const goalLeft =
        target.left == null ? null : Number(target.left) + (by ? this.scrollLeft : 0);
      const next = {};
      if (goalTop !== null) next.top = goalTop;
      if (goalLeft !== null) next.left = convertScroll(this, Math.max(0, goalLeft));
      if (target.behavior && "scrollBehavior" in document.documentElement.style) {
        next.behavior = target.behavior;
        return native.scrollTo.call(this, next);
      }
      if (goalTop !== null) this.scrollTop = goalTop;
      if (goalLeft !== null) this.scrollLeft = goalLeft;
      return undefined;
    };
    if (name === "scrollTo") native.scrollTo = original;
  }

  window.addEventListener("keydown", mirrorKeyEvent, true);
  window.addEventListener("keyup", mirrorKeyEvent, true);
}

/** Load the mirrored stylesheet; without it the page stays left to right. */
export async function prepareLayoutDirection(rtl) {
  if (!rtl || sheet || !supportsMirroredLayout()) return;
  // Vega runs an updated interface from its archive, without stylesheet files.
  const archive = globalThis.__NUVIO_RTL_CSS__;
  if (archive) {
    const css = await archive.load().catch(() => "");
    if (!css) return;
    base = archive.base;
    sheet = document.createElement("style");
    sheet.textContent = css;
    sheet.media = "not all";
    document.head.appendChild(sheet);
    return;
  }
  base = document.querySelector('link[rel="stylesheet"][href*="css/bundle"]');
  if (!base) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = base.getAttribute("href").replace(/\.css(?=$|\?)/, "-rtl.css");
  // Fetched without being applied until the page direction changes.
  link.media = "not all";
  const loaded = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), SHEET_TIMEOUT_MS);
    const done = (value) => () => {
      clearTimeout(timer);
      resolve(value);
    };
    link.onload = done(true);
    link.onerror = done(false);
    base.parentNode.insertBefore(link, base.nextSibling);
  });
  if (loaded) sheet = link;
  else link.parentNode.removeChild(link);
}

export function applyLayoutDirection(rtl) {
  if (typeof document === "undefined" || !document.documentElement) return;
  const next = Boolean(rtl && sheet);
  if (next && !installed) {
    detectScrollType();
    install();
  }
  mirrored = next;
  heldArrows.clear();
  document.documentElement.setAttribute?.("dir", next ? "rtl" : "ltr");
  if (!sheet) return;
  sheet.media = next ? "all" : "not all";
  base.disabled = next;
}
