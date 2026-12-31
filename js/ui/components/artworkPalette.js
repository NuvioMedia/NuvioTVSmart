// The colours behind the page in the Cinematic and Dominant Color background modes, computed
// like Android's ArtworkPaletteRenderer. A `spec` places the picture on the screen:
// { mode, background, screenWidth, screenHeight, mediaLeft, mediaWidth, mediaHeight,
//   sideFade, bottomFade, rtl }. A picture is { data, width, height } with RGBA pixels.
export const GRID_WIDTH = 48;
export const GRID_HEIGHT = 27;
export const EDGE_WIDTH = 192;
export const EDGE_HEIGHT = 96;
export const GLASS_WIDTH = 96;
export const GLASS_HEIGHT = 48;

const REFLECTION_DEPTH = 0.4;
const TARGET_LUMINANCE = 0.03;
const HIGHLIGHT_KNEE = 0.09;
const SATURATION = 1.35;
const DOMINANT_BLEND = 0.42;
const MAX_DOMINANT_LUMINANCE = 0.06;
const MAX_GLASS_LUMINANCE = 0.22;
/** Android CONTROL_ALPHA: the white tint of the buttons over the artwork. */
const CONTROL_ALPHA = 0.12;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (from, to, amount) => from + (to - from) * amount;
const toLinear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const toSrgb = (value) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
const luminance = (red, green, blue) => red * 0.2126 + green * 0.7152 + blue * 0.0722;
const smoothStep = (value) => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};
const LINEAR = Float32Array.from({ length: 256 }, (_, value) => toLinear(value / 255));

// The picture goes on past its edges as a compressed reflection.
function reflectedIndex(position, count) {
  let inside = position;
  if (position < 0) inside = -position * REFLECTION_DEPTH;
  else if (position > count) inside = count - (position - count) * REFLECTION_DEPTH;
  return clamp(Math.trunc(inside), 0, count - 1);
}

/** Average light of `area` of the screen, with the picture cropped to the media like the page does. */
function sample({ data, width, height }, spec, area, gridWidth, gridHeight, samples) {
  const grid = new Float32Array(gridWidth * gridHeight * 3);
  const scale = Math.max(spec.mediaWidth / width, spec.mediaHeight / height);
  const pictureLeft = spec.rtl ? spec.mediaLeft : spec.mediaLeft + spec.mediaWidth - width * scale;
  const columns = Array.from({ length: gridWidth * samples }, (_, index) => {
    const position = area.left + ((index + 0.5) / (gridWidth * samples)) * area.width;
    return reflectedIndex((position - pictureLeft) / scale, width);
  });
  const weight = 1 / (samples * samples);
  for (let y = 0; y < gridHeight * samples; y += 1) {
    const position = ((y + 0.5) / (gridHeight * samples)) * area.height;
    const rowStart = reflectedIndex(position / scale, height) * width;
    const cellRow = Math.floor(y / samples) * gridWidth;
    for (let x = 0; x < columns.length; x += 1) {
      const pixel = (rowStart + columns[x]) * 4;
      const cell = (cellRow + Math.floor(x / samples)) * 3;
      grid[cell] += LINEAR[data[pixel]] * weight;
      grid[cell + 1] += LINEAR[data[pixel + 1]] * weight;
      grid[cell + 2] += LINEAR[data[pixel + 2]] * weight;
    }
  }
  return grid;
}

function blur(grid, width, height, radius, passes) {
  const blurLine = (start, step, count) => {
    const line = new Float32Array(count);
    for (let index = 0; index < count; index += 1) line[index] = grid[start + index * step];
    for (let index = 0; index < count; index += 1) {
      let sum = 0;
      for (let offset = -radius; offset <= radius; offset += 1) {
        sum += line[clamp(index + offset, 0, count - 1)];
      }
      grid[start + index * step] = sum / (radius * 2 + 1);
    }
  };
  for (let pass = 0; pass < passes; pass += 1) {
    for (let y = 0; y < height; y += 1) {
      for (let channel = 0; channel < 3; channel += 1) blurLine(y * width * 3 + channel, 3, width);
    }
    for (let x = 0; x < width; x += 1) {
      for (let channel = 0; channel < 3; channel += 1) blurLine(x * 3 + channel, width * 3, height);
    }
  }
}

function tone(grid, spec) {
  const background = spec.background.map(toLinear);
  let total = 0;
  for (let cell = 0; cell < grid.length; cell += 3) {
    total += luminance(grid[cell], grid[cell + 1], grid[cell + 2]);
  }
  const mean = total / (grid.length / 3);
  const gain = mean > 0 ? clamp(TARGET_LUMINANCE / mean, 0.05, 1) : 0;
  for (let cell = 0; cell < grid.length; cell += 3) {
    const index = cell / 3;
    const down = (Math.floor(index / GRID_WIDTH) + 0.5) / GRID_HEIGHT;
    const across = ((index % GRID_WIDTH) + 0.5) / GRID_WIDTH;
    const fromStart = spec.rtl ? 1 - across : across;
    const shade = (1 - 0.3 * smoothStep(down)) * (1 - 0.3 * (1 - smoothStep(fromStart / 0.7)));
    const light = luminance(grid[cell], grid[cell + 1], grid[cell + 2]) * gain;
    const level = shade / (1 + light / HIGHLIGHT_KNEE);
    const grey = light * level;
    for (let channel = 0; channel < 3; channel += 1) {
      const toned = Math.max(0, grey + (grid[cell + channel] * gain * level - grey) * SATURATION);
      grid[cell + channel] = toSrgb(clamp(background[channel] + toned, 0, 1));
    }
  }
}

// androidx.palette DEFAULT_FILTER: no near black, near white or skin-like tones.
function isIgnoredColor([red, green, blue]) {
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 510;
  if (lightness <= 0.05 || lightness >= 0.95) return true;
  if (max === min) return false;
  const delta = max - min;
  const saturation = delta / 255 / (1 - Math.abs(2 * lightness - 1));
  let hue;
  if (max === red) hue = ((green - blue) / delta) % 6;
  else if (max === green) hue = (blue - red) / delta + 2;
  else hue = (red - green) / delta + 4;
  hue = (hue * 60 + 360) % 360;
  return hue >= 10 && hue <= 37 && saturation <= 0.82;
}

/** The dominant swatch of androidx.palette (median cut to 16 colours), or null. */
export function dominantColor({ data }) {
  const histogram = new Map();
  for (let pixel = 0; pixel < data.length; pixel += 4) {
    const key = ((data[pixel] >> 3) << 10) | ((data[pixel + 1] >> 3) << 5) | (data[pixel + 2] >> 3);
    histogram.set(key, (histogram.get(key) || 0) + 1);
  }
  const colors = [];
  histogram.forEach((count, key) => {
    const rgb = [key >> 10, (key >> 5) & 31, key & 31];
    if (!isIgnoredColor(rgb.map((value) => value << 3))) colors.push({ rgb, count });
  });
  if (!colors.length) return null;
  const createBox = (items) => {
    const min = [31, 31, 31];
    const max = [0, 0, 0];
    let count = 0;
    items.forEach((item) => {
      count += item.count;
      for (let channel = 0; channel < 3; channel += 1) {
        min[channel] = Math.min(min[channel], item.rgb[channel]);
        max[channel] = Math.max(max[channel], item.rgb[channel]);
      }
    });
    const lengths = max.map((value, channel) => value - min[channel]);
    const volume = lengths.reduce((product, length) => product * (length + 1), 1);
    return { items, lengths, volume, count };
  };
  const boxes =
    colors.length <= 16 ? colors.map((color) => createBox([color])) : [createBox(colors)];
  while (boxes.length < 16) {
    boxes.sort((first, second) => second.volume - first.volume);
    const { items, lengths, count } = boxes[0];
    if (items.length < 2) break;
    const longest = lengths.indexOf(Math.max(...lengths));
    const order = [longest, ...[0, 1, 2].filter((channel) => channel !== longest)];
    // The library swaps the longest channel with red, so blue is followed by green.
    if (longest === 2) order.splice(1, 2, 1, 0);
    items.sort((first, second) => {
      const channel = order.find((index) => first.rgb[index] !== second.rgb[index]);
      return channel === undefined ? 0 : first.rgb[channel] - second.rgb[channel];
    });
    let split = 0;
    for (let seen = items[0].count; seen < Math.floor(count / 2); seen += items[split].count)
      split += 1;
    split = Math.min(split, items.length - 2) + 1;
    boxes.splice(0, 1, createBox(items.slice(0, split)), createBox(items.slice(split)));
  }
  let dominant = null;
  boxes.forEach(({ items, count }) => {
    const rgb = [0, 1, 2].map(
      (channel) =>
        Math.round(items.reduce((sum, item) => sum + item.rgb[channel] * item.count, 0) / count) <<
        3
    );
    if (!isIgnoredColor(rgb) && count > (dominant?.count || 0)) dominant = { rgb, count };
  });
  return dominant && dominant.rgb.map((value) => value / 255);
}

function flatGrid(color) {
  return Float32Array.from(
    { length: GRID_WIDTH * GRID_HEIGHT * 3 },
    (_, index) => color[index % 3]
  );
}

/** The page colours as a 48x27 grid of sRGB values (0-1). Without a picture, the plain background. */
export function renderGrid(picture, spec) {
  if (!picture) return flatGrid(spec.background);
  if (spec.mode === "DOMINANT_COLOR") {
    const dominant = dominantColor(picture) || spec.background;
    const blended = spec.background.map((value, channel) =>
      toLinear(lerp(value, dominant[channel], DOMINANT_BLEND))
    );
    const gain = Math.min(1, MAX_DOMINANT_LUMINANCE / luminance(...blended));
    return flatGrid(blended.map((value) => toSrgb(value * gain)));
  }
  const screen = { left: 0, width: spec.screenWidth, height: spec.screenHeight };
  const grid = sample(picture, spec, screen, GRID_WIDTH, GRID_HEIGHT, 3);
  blur(grid, GRID_WIDTH, GRID_HEIGHT, 4, 3);
  tone(grid, spec);
  return grid;
}

export function gridPixels(grid) {
  const pixels = new Uint8ClampedArray((grid.length / 3) * 4);
  for (let cell = 0; cell < grid.length / 3; cell += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      pixels[cell * 4 + channel] = grid[cell * 3 + channel] * 255;
    }
    pixels[cell * 4 + 3] = 255;
  }
  return pixels;
}

/** RGBA pixels laid over the media: the page colours, opaque at the start and bottom edges. */
export function renderEdge(grid, spec, width = EDGE_WIDTH, height = EDGE_HEIGHT) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const down = (y + 0.5) / height;
    const gridY = clamp(
      ((down * spec.mediaHeight) / spec.screenHeight) * GRID_HEIGHT - 0.5,
      0,
      GRID_HEIGHT - 1
    );
    const row = Math.min(Math.trunc(gridY), GRID_HEIGHT - 2);
    const bottomClear = spec.bottomFade ? smoothStep((1 - down) / spec.bottomFade) : 1;
    for (let x = 0; x < width; x += 1) {
      const across = (x + 0.5) / width;
      const screenX = (spec.mediaLeft + across * spec.mediaWidth) / spec.screenWidth;
      const gridX = clamp(screenX * GRID_WIDTH - 0.5, 0, GRID_WIDTH - 1);
      const column = Math.min(Math.trunc(gridX), GRID_WIDTH - 2);
      const top = (row * GRID_WIDTH + column) * 3;
      const bottom = top + GRID_WIDTH * 3;
      const pixel = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const upper = lerp(grid[top + channel], grid[top + 3 + channel], gridX - column);
        const lower = lerp(grid[bottom + channel], grid[bottom + 3 + channel], gridX - column);
        pixels[pixel + channel] = lerp(upper, lower, gridY - row) * 255;
      }
      const sideClear = smoothStep((spec.rtl ? 1 - across : across) / spec.sideFade);
      pixels[pixel + 3] = (1 - sideClear * bottomClear) * 255;
    }
  }
  return pixels;
}

/** RGBA pixels of the blurred artwork seen through the Details buttons, tint included. */
export function renderGlass(picture, grid, spec) {
  const area = { left: spec.mediaLeft, width: spec.mediaWidth, height: spec.mediaHeight };
  const artwork = sample(picture, spec, area, GLASS_WIDTH, GLASS_HEIGHT, 2);
  blur(artwork, GLASS_WIDTH, GLASS_HEIGHT, 1, 2);
  const pixels = renderEdge(grid, spec, GLASS_WIDTH, GLASS_HEIGHT);
  for (let cell = 0; cell < GLASS_WIDTH * GLASS_HEIGHT; cell += 1) {
    const cover = pixels[cell * 4 + 3] / 255;
    const linear = [0, 1, 2].map((channel) =>
      toLinear(lerp(toSrgb(artwork[cell * 3 + channel]), pixels[cell * 4 + channel] / 255, cover))
    );
    const light = luminance(...linear);
    const gain = light > MAX_GLASS_LUMINANCE ? MAX_GLASS_LUMINANCE / light : 1;
    linear.forEach((value, channel) => {
      pixels[cell * 4 + channel] = lerp(toSrgb(value * gain), 1, CONTROL_ALPHA) * 255;
    });
    pixels[cell * 4 + 3] = 255;
  }
  return pixels;
}

/** Every pixel a screen needs for `picture`; `glass` is null when the screen has none. */
export function renderPalette(picture, spec, grid = renderGrid(picture, spec)) {
  return {
    grid,
    base: gridPixels(grid),
    edge: renderEdge(grid, spec),
    glass: spec.glass && picture ? renderGlass(picture, grid, spec) : null
  };
}
