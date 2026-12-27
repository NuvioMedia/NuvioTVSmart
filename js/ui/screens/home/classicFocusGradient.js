import { I18n } from "../../../i18n/index.js";

// Android ClassicFocusGradientBackdrop: the Classic layouts are tinted with the prominent
// colour of the focused artwork.
const DEBOUNCE_MS = 140;
const RETRY_MS = 360;
const COLOR_CACHE_SIZE = 256;
const SAMPLE_SIZE = 72;
// Android draws from (12% width, top) to (right edge, 82% height). On a 16:9 screen this is
// the CSS line of this angle, with the colour stops moved to the same points.
const GRADIENT_ANGLE_DEG = 117.66;
const GRADIENT_STOPS = [
  [0, 45.65],
  [0.16, 66.44],
  [0.3, 82.04],
  [0.44, 95.9]
];

const colorCache = new Map();

export function renderClassicFocusBackdrop() {
  return '<div class="home-classic-focus-backdrop" aria-hidden="true"><div></div><div></div></div>';
}

function firstUrl(...values) {
  return values.map((value) => String(value || "").trim()).find(Boolean) || "";
}

/** The artwork of a card, in the order Android looks for it. */
export function classicFocusArtwork(item, useBackdrop, useLandscape = false) {
  const seed = [item.contentId || item.id, item.name || item.title, item.apiType || item.type]
    .map((value) => value || "")
    .join("|");
  if (item.heroSource === "continueWatching") {
    const still = item.isNextUp ? item.thumbnail : item.episodeThumbnail;
    const url = useBackdrop
      ? item.isNextUp
        ? firstUrl(item.backdrop, still, item.poster)
        : firstUrl(still, item.backdrop, item.poster)
      : firstUrl(item.poster, still, item.backdrop);
    return { url, seed };
  }
  if (item.heroSource === "collection") {
    return {
      url: useBackdrop
        ? firstUrl(item.heroBackdropUrl, item.coverImageUrl)
        : firstUrl(item.coverImageUrl, item.heroBackdropUrl),
      seed: `${item.folderId || item.id}|${item.rawTitle || item.title || ""}`
    };
  }
  const background = item.background || item.backdrop;
  return {
    url: useLandscape
      ? firstUrl(item.landscapePoster, background, item.poster)
      : useBackdrop
        ? firstUrl(background, item.landscapePoster, item.poster)
        : firstUrl(item.poster, item.landscapePoster, background),
    seed
  };
}

const toLinear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const toGamma = (value) => {
  const clamped = Math.max(0, Math.min(1, value));
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
};

function toOklab(rgb) {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ];
}

// Compose mixes colours in Oklab.
function mix(from, to, amount) {
  const target = toOklab(to);
  const [L, a, b] = toOklab(from).map((value, index) => value + (target[index] - value) * amount);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    toGamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toGamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toGamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  ];
}

function stabilize(rgb) {
  const [r, g, b] = rgb.map(toLinear);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (luminance < 0.16) return mix(rgb, [1, 1, 1], 0.34);
  if (luminance > 0.72) return mix(rgb, [0, 0, 0], 0.32);
  return rgb;
}

function hsvToRgb(hue, saturation, value) {
  const channel = (offset) => {
    const k = (offset + hue / 60) % 6;
    return value - value * saturation * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [channel(5), channel(3), channel(1)];
}

/** The colour used when a card has no readable artwork: always the same for one title. */
export function deriveSeedColor(seed, fallback) {
  if (!String(seed).replace(/\|/g, "").trim()) return stabilize(fallback);
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (Math.imul(hash, 31) + seed.charCodeAt(index)) | 0;
  }
  return stabilize(mix(fallback, hsvToRgb((hash >>> 0) % 360, 0.58, 0.82), 0.58));
}

/** Average of a 14x14 grid of RGBA pixels, where vivid and bright ones weigh more. */
export function sampledProminentColor(pixels, width, height) {
  const stepX = Math.max(1, Math.floor(width / 14));
  const stepY = Math.max(1, Math.floor(height / 14));
  const sum = [0, 0, 0];
  let total = 0;
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const at = (y * width + x) * 4;
      const alpha = pixels[at + 3] / 255;
      const rgb = [pixels[at], pixels[at + 1], pixels[at + 2]];
      const max = Math.max(...rgb);
      const value = max / 255;
      if (alpha < 0.35 || value < 0.08) continue;
      const saturation = (max - Math.min(...rgb)) / max;
      const weight = alpha * (0.35 + saturation * 1.65) * (0.5 + value);
      rgb.forEach((channel, index) => {
        sum[index] += channel * weight;
      });
      total += weight;
    }
  }
  return total > 0 ? stabilize(sum.map((channel) => channel / total / 255)) : null;
}

// Read through a blob: the pixels of a cross-origin <img> cannot be read.
async function readArtworkColor(url) {
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const objectUrl = URL.createObjectURL(await response.blob());
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("Artwork could not be decoded"));
      image.src = objectUrl;
    });
    const scale = SAMPLE_SIZE / Math.max(image.naturalWidth, image.naturalHeight, 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    return sampledProminentColor(data, canvas.width, canvas.height);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function themeFallbackColor() {
  const hex = getComputedStyle(document.documentElement).getPropertyValue("--focus-bg").trim();
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) || ["", "30", "30", "30"];
  return match.slice(1).map((channel) => parseInt(channel, 16) / 255);
}

export function classicFocusGradientCss(rgb, rtl) {
  const channels = rgb.map((channel) => Math.round(channel * 255)).join(", ");
  const stops = GRADIENT_STOPS.map(([alpha, at]) => `rgba(${channels}, ${alpha}) ${at}%`);
  return `linear-gradient(${rtl ? -GRADIENT_ANGLE_DEG : GRADIENT_ANGLE_DEG}deg, ${stops.join(", ")})`;
}

// Two layers take turns, so a new colour fades in over the previous one.
function paint(screen, background) {
  const layers = screen.container?.querySelector(".home-classic-focus-backdrop")?.children;
  if (!layers?.length) return;
  const state = screen.classicFocusGradient;
  const current = Array.from(layers).findIndex((layer) => layer.classList.contains("is-visible"));
  if ((current < 0 ? "" : state.background) === background) return;
  state.background = background;
  if (current >= 0) layers[current].classList.remove("is-visible");
  if (!background) return;
  const next = layers[current === 0 ? 1 : 0];
  next.style.background = background;
  next.classList.add("is-visible");
}

/** Follows the focus of a Classic layout; `node` is the card that has it now. */
export function syncClassicFocusGradient(screen, node) {
  if (screen.layoutMode !== "classic" || !screen.layoutPrefs?.classicFocusGradientEnabled) return;
  const state = (screen.classicFocusGradient ||= { background: "", token: 0 });
  // A new render starts with empty layers.
  paint(screen, state.background);
  if (!node?.closest?.(".home-main")) return;
  const isHero = node.classList.contains("home-hero-card");
  const item = isHero ? null : screen.getNodeHeroSource?.(node);
  if (!isHero && !item) return;
  const token = (state.token += 1);
  clearTimeout(state.timer);
  if (isHero) {
    paint(screen, "");
    return;
  }
  const artwork = classicFocusArtwork(
    item,
    Boolean(screen.layoutPrefs.focusedPosterBackdropExpandEnabled),
    Boolean(screen.layoutPrefs.modernLandscapePostersEnabled)
  );
  const fallback = themeFallbackColor();
  const key = `${artwork.url}\n${artwork.seed}\n${fallback}`;

  const resolve = async (mayRetry) => {
    let color = colorCache.get(key);
    if (!color) {
      try {
        color =
          (artwork.url && (await readArtworkColor(artwork.url))) ||
          deriveSeedColor(artwork.seed, fallback);
        if (colorCache.size >= COLOR_CACHE_SIZE) colorCache.delete(colorCache.keys().next().value);
      } catch (_) {
        if (token !== state.token) return;
        if (mayRetry) {
          state.timer = setTimeout(() => void resolve(false), RETRY_MS);
          return;
        }
        color = null;
      }
    }
    if (color) {
      // Reinserted, so the least recently used colour is the first to go.
      colorCache.delete(key);
      colorCache.set(key, color);
    }
    if (token !== state.token) return;
    paint(
      screen,
      classicFocusGradientCss(color || deriveSeedColor(artwork.seed, fallback), I18n.isRtl())
    );
  };
  state.timer = setTimeout(() => void resolve(true), DEBOUNCE_MS);
}
