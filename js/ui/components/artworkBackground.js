import { isLayoutMirrored } from "../../i18n/layoutDirection.js";
import { readArtworkPixels } from "./artworkPixels.js";
import {
  EDGE_HEIGHT,
  EDGE_WIDTH,
  GLASS_HEIGHT,
  GLASS_WIDTH,
  GRID_HEIGHT,
  GRID_WIDTH,
  gridPixels,
  renderEdge,
  renderGlass,
  renderGrid
} from "./artworkPalette.js";
import { computeArtworkPaletteInWorker } from "./artworkPaletteWorker.js";

const PICTURE_SIZE = 160;
// About 150 KB each.
const PALETTE_CACHE_SIZE = 24;
const FADE_MS = 400;
// Over the accelerated canvas threshold of Chromium (128x129), so a fade is one small upload a frame.
const BASE_WIDTH = 192;
const BASE_HEIGHT = 108;

const palettes = new Map();
const pending = new Map();

/** The CSS "ease" curve, the one of the hero crossfade. */
function ease(progress) {
  let low = 0;
  let high = 1;
  let t = progress;
  for (let step = 0; step < 12; step += 1) {
    t = (low + high) / 2;
    if (0.75 * t * (1 - t) + t ** 3 < progress) low = t;
    else high = t;
  }
  return 0.3 * t * (1 - t) ** 2 + 3 * t ** 2 * (1 - t) + t ** 3;
}

/** The opaque colours of the whole page; it goes behind everything else. */
export const ARTWORK_BASE_MARKUP = `<canvas class="artwork-base" width="${BASE_WIDTH}" height="${BASE_HEIGHT}" aria-hidden="true"></canvas>`;
/** The same colours fading over the edges of the picture, in place of its gradients. */
export const ARTWORK_EDGE_MARKUP = `<canvas class="artwork-edge" width="${EDGE_WIDTH}" height="${EDGE_HEIGHT}" aria-hidden="true"></canvas>`;

/** The picture is only sampled, so TMDB can send its smallest size. */
export function smallArtworkUrl(url) {
  return String(url || "").replace(
    /^((?:https?:)?\/\/image\.tmdb\.org\/t\/p\/)(?:original|w\d+)\//i,
    "$1w300/"
  );
}

function createCanvas(width, height, pixels = null) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  if (pixels) {
    const context = canvas.getContext("2d");
    const image = context.createImageData(width, height);
    image.data.set(pixels);
    context.putImageData(image, 0, 0);
  }
  return canvas;
}

function createPaletteFromPixels(grid, basePixels, edgePixels, glassPixels = null) {
  const base = createCanvas(BASE_WIDTH, BASE_HEIGHT);
  base
    .getContext("2d")
    .drawImage(createCanvas(GRID_WIDTH, GRID_HEIGHT, basePixels), 0, 0, BASE_WIDTH, BASE_HEIGHT);
  return {
    grid,
    base,
    edge: createCanvas(EDGE_WIDTH, EDGE_HEIGHT, edgePixels),
    glass: glassPixels ? createCanvas(GLASS_WIDTH, GLASS_HEIGHT, glassPixels).toDataURL() : ""
  };
}

function createPalette(grid, spec, picture = null) {
  return createPaletteFromPixels(
    grid,
    gridPixels(grid),
    renderEdge(grid, spec),
    spec.glass && picture ? renderGlass(picture, grid, spec) : null
  );
}

function themeBackground() {
  const channels = getComputedStyle(document.documentElement).getPropertyValue(
    "--bg-color-rgb-legacy"
  );
  const rgb = channels.split(",").map(Number);
  return (rgb.length === 3 ? rgb : [13, 13, 13]).map((channel) => channel / 255);
}

function copy(target, source) {
  const context = target.getContext("2d");
  context.clearRect(0, 0, target.width, target.height);
  context.drawImage(source, 0, 0);
}

function mix(target, from, to, amount) {
  const context = target.getContext("2d");
  context.clearRect(0, 0, target.width, target.height);
  context.globalAlpha = 1 - amount;
  context.drawImage(from, 0, 0);
  // Adding the two shares keeps the opacity right, which drawing one over the other does not.
  context.globalCompositeOperation = "lighter";
  context.globalAlpha = amount;
  context.drawImage(to, 0, 0);
  context.globalCompositeOperation = "source-over";
  context.globalAlpha = 1;
}

/** Paints the canvases of one screen with the colours of its artwork. */
export class ArtworkBackground {
  constructor() {
    this.url = "";
    this.fadeToken = 0;
  }

  /** Takes over the canvases in `root`, starting from the colours already known for `url`. */
  mount(root, spec, url) {
    const rtl = isLayoutMirrored();
    const screenWidth = window.innerWidth;
    this.root = root;
    this.base = root.querySelector(".artwork-base");
    this.edge = root.querySelector(".artwork-edge");
    this.spec = {
      ...spec,
      background: themeBackground(),
      screenWidth,
      screenHeight: window.innerHeight,
      // The page reports its positions from the start edge, the picture is drawn from the left.
      mediaLeft: rtl ? screenWidth - spec.mediaLeft - spec.mediaWidth : spec.mediaLeft,
      rtl
    };
    this.specKey = JSON.stringify(this.spec);
    this.fadeToken += 1;
    this.url = "";
    const known = palettes.get(this.keyOf(url));
    this.setPalette(
      known || this.fromOtherLayout(url) || this.fromOtherLayout(null) || this.empty()
    );
    copy(this.base, this.palette.base);
    if (this.edge) copy(this.edge, this.palette.edge);
  }

  keyOf(url) {
    return `${smallArtworkUrl(url)}\n${this.specKey}`;
  }

  empty() {
    return createPalette(renderGrid(null, this.spec), this.spec);
  }

  // Home already knows the colours of a title that opens in Details. Without a URL: the colours
  // shown by this screen until now.
  fromOtherLayout(url) {
    let grid = null;
    if (url) {
      const prefix = `${smallArtworkUrl(url)}\n`;
      const background = String(this.spec.background);
      palettes.forEach((palette, key) => {
        if (key.startsWith(prefix) && palette.background === background) grid = palette.grid;
      });
    } else if (this.palette?.background === String(this.spec.background)) {
      grid = this.palette.grid;
    }
    return grid && createPalette(grid, this.spec);
  }

  setPalette(palette) {
    this.palette = palette;
    palette.background = String(this.spec.background);
    this.root.classList.toggle("has-artwork-glass", Boolean(palette.glass));
    if (palette.glass) this.root.style.setProperty("--artwork-glass", `url(${palette.glass})`);
  }

  /**
   * Computes the colours of `url`; the plain background when it cannot be read. `decoded` is a
   * promise of { bitmap } for a picture the page is decoding anyway.
   */
  load(url, decoded = null) {
    const key = this.keyOf(url);
    const known = palettes.get(key);
    if (known) {
      // Reinserted, so the least recently used palette is the first to go.
      palettes.delete(key);
      palettes.set(key, known);
      return Promise.resolve(known);
    }
    if (!pending.has(key)) {
      const { spec } = this;
      const request = Promise.resolve(decoded)
        .then((result) => readArtworkPixels(result?.bitmap || smallArtworkUrl(url), PICTURE_SIZE))
        .then(async (picture) => {
          const computed = await computeArtworkPaletteInWorker(picture, spec);
          const palette = computed
            ? createPaletteFromPixels(
                computed.grid,
                computed.basePixels,
                computed.edgePixels,
                computed.glassPixels
              )
            : createPalette(renderGrid(picture, spec), spec, picture);
          palette.background = String(spec.background);
          if (palettes.size >= PALETTE_CACHE_SIZE) palettes.delete(palettes.keys().next().value);
          palettes.set(key, palette);
          return palette;
        })
        .catch(() => createPalette(renderGrid(null, spec), spec))
        .then((palette) => {
          pending.delete(key);
          return palette;
        });
      pending.set(key, request);
    }
    return pending.get(key);
  }

  /** Fades to the colours of `url` as soon as they are ready. */
  show(url, durationMs = FADE_MS) {
    if (!url || this.url === url) return;
    this.url = url;
    const { specKey } = this;
    void this.load(url).then((palette) => {
      if (this.url === url && this.specKey === specKey) this.fadeTo(palette, durationMs);
    });
  }

  fadeTo(palette, durationMs) {
    if (this.palette === palette) return;
    this.setPalette(palette);
    const token = (this.fadeToken += 1);
    const layers = [
      [this.base, palette.base],
      [this.edge, palette.edge]
    ]
      .filter(([canvas]) => canvas)
      .map(([canvas, target]) => {
        const from = createCanvas(canvas.width, canvas.height);
        copy(from, canvas);
        return { canvas, from, target };
      });
    const startedAt = performance.now();
    const step = () => {
      if (token !== this.fadeToken || !this.base.isConnected) return;
      const progress = Math.min(1, (performance.now() - startedAt) / durationMs);
      layers.forEach(({ canvas, from, target }) => {
        if (progress < 1) mix(canvas, from, target, ease(progress));
        else copy(canvas, target);
      });
      if (progress < 1) requestAnimationFrame(step);
    };
    step();
  }
}
