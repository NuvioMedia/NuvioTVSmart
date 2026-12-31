// Self-contained Blob Worker for ArtworkBackground palette math (mirroring
// HERO_BACKDROP_WORKER_SOURCE): keeping literal source avoids esbuild renaming
// internal helpers inside the worker scope when minified.
//
// Moves renderGrid (3-pass blur / median-cut dominant color), gridPixels,
// renderEdge, and renderGlass off the main thread. Zero OffscreenCanvas
// dependency so it works on older Chromium builds with Worker support.
const ARTWORK_PALETTE_WORKER_TIMEOUT_MS = 5000;

export const ARTWORK_PALETTE_WORKER_SOURCE = `
var GRID_WIDTH = 48;
var GRID_HEIGHT = 27;
var EDGE_WIDTH = 192;
var EDGE_HEIGHT = 96;
var GLASS_WIDTH = 96;
var GLASS_HEIGHT = 48;
var REFLECTION_DEPTH = 0.4;
var TARGET_LUMINANCE = 0.03;
var HIGHLIGHT_KNEE = 0.09;
var SATURATION = 1.35;
var DOMINANT_BLEND = 0.42;
var MAX_DOMINANT_LUMINANCE = 0.06;
var MAX_GLASS_LUMINANCE = 0.22;
var CONTROL_ALPHA = 0.12;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function lerp(from, to, amount) {
  return from + (to - from) * amount;
}
function toLinear(value) {
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}
function toSrgb(value) {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
}
function luminance(red, green, blue) {
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}
function smoothStep(value) {
  var t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}
var LINEAR = new Float32Array(256);
for (var li = 0; li < 256; li += 1) {
  LINEAR[li] = toLinear(li / 255);
}

function reflectedIndex(position, count) {
  var inside = position;
  if (position < 0) inside = -position * REFLECTION_DEPTH;
  else if (position > count) inside = count - (position - count) * REFLECTION_DEPTH;
  return clamp(Math.trunc(inside), 0, count - 1);
}

function sample(picture, spec, area, gridWidth, gridHeight, samples) {
  var data = picture.data;
  var width = picture.width;
  var height = picture.height;
  var grid = new Float32Array(gridWidth * gridHeight * 3);
  var scale = Math.max(spec.mediaWidth / width, spec.mediaHeight / height);
  var pictureLeft = spec.rtl ? spec.mediaLeft : spec.mediaLeft + spec.mediaWidth - width * scale;
  var columns = new Array(gridWidth * samples);
  for (var index = 0; index < columns.length; index += 1) {
    var colPos = area.left + ((index + 0.5) / (gridWidth * samples)) * area.width;
    columns[index] = reflectedIndex((colPos - pictureLeft) / scale, width);
  }
  var weight = 1 / (samples * samples);
  for (var y = 0; y < gridHeight * samples; y += 1) {
    var position = ((y + 0.5) / (gridHeight * samples)) * area.height;
    var rowStart = reflectedIndex(position / scale, height) * width;
    var cellRow = Math.floor(y / samples) * gridWidth;
    for (var x = 0; x < columns.length; x += 1) {
      var pixel = (rowStart + columns[x]) * 4;
      var cell = (cellRow + Math.floor(x / samples)) * 3;
      grid[cell] += LINEAR[data[pixel]] * weight;
      grid[cell + 1] += LINEAR[data[pixel + 1]] * weight;
      grid[cell + 2] += LINEAR[data[pixel + 2]] * weight;
    }
  }
  return grid;
}

function blur(grid, width, height, radius, passes) {
  function blurLine(start, step, count) {
    var line = new Float32Array(count);
    for (var index = 0; index < count; index += 1) line[index] = grid[start + index * step];
    for (var i = 0; i < count; i += 1) {
      var sum = 0;
      for (var offset = -radius; offset <= radius; offset += 1) {
        sum += line[clamp(i + offset, 0, count - 1)];
      }
      grid[start + i * step] = sum / (radius * 2 + 1);
    }
  }
  for (var pass = 0; pass < passes; pass += 1) {
    for (var y = 0; y < height; y += 1) {
      for (var ch = 0; ch < 3; ch += 1) blurLine(y * width * 3 + ch, 3, width);
    }
    for (var x = 0; x < width; x += 1) {
      for (var c = 0; c < 3; c += 1) blurLine(x * 3 + c, width * 3, height);
    }
  }
}

function tone(grid, spec) {
  var background = spec.background.map(toLinear);
  var total = 0;
  for (var cell = 0; cell < grid.length; cell += 3) {
    total += luminance(grid[cell], grid[cell + 1], grid[cell + 2]);
  }
  var mean = total / (grid.length / 3);
  var gain = mean > 0 ? clamp(TARGET_LUMINANCE / mean, 0.05, 1) : 0;
  for (var i = 0; i < grid.length; i += 3) {
    var index = i / 3;
    var down = (Math.floor(index / GRID_WIDTH) + 0.5) / GRID_HEIGHT;
    var across = ((index % GRID_WIDTH) + 0.5) / GRID_WIDTH;
    var fromStart = spec.rtl ? 1 - across : across;
    var shade = (1 - 0.3 * smoothStep(down)) * (1 - 0.3 * (1 - smoothStep(fromStart / 0.7)));
    var light = luminance(grid[i], grid[i + 1], grid[i + 2]) * gain;
    var level = shade / (1 + light / HIGHLIGHT_KNEE);
    var grey = light * level;
    for (var channel = 0; channel < 3; channel += 1) {
      var toned = Math.max(0, grey + (grid[i + channel] * gain * level - grey) * SATURATION);
      grid[i + channel] = toSrgb(clamp(background[channel] + toned, 0, 1));
    }
  }
}

function isIgnoredColor(rgb) {
  var red = rgb[0];
  var green = rgb[1];
  var blue = rgb[2];
  var max = Math.max(red, green, blue);
  var min = Math.min(red, green, blue);
  var lightness = (max + min) / 510;
  if (lightness <= 0.05 || lightness >= 0.95) return true;
  if (max === min) return false;
  var delta = max - min;
  var saturation = delta / 255 / (1 - Math.abs(2 * lightness - 1));
  var hue;
  if (max === red) hue = ((green - blue) / delta) % 6;
  else if (max === green) hue = (blue - red) / delta + 2;
  else hue = (red - green) / delta + 4;
  hue = (hue * 60 + 360) % 360;
  return hue >= 10 && hue <= 37 && saturation <= 0.82;
}

function dominantColor(picture) {
  var data = picture.data;
  var histogram = new Map();
  for (var pixel = 0; pixel < data.length; pixel += 4) {
    var key = ((data[pixel] >> 3) << 10) | ((data[pixel + 1] >> 3) << 5) | (data[pixel + 2] >> 3);
    histogram.set(key, (histogram.get(key) || 0) + 1);
  }
  var colors = [];
  histogram.forEach(function (count, k) {
    var rgb = [k >> 10, (k >> 5) & 31, k & 31];
    if (!isIgnoredColor([rgb[0] << 3, rgb[1] << 3, rgb[2] << 3])) colors.push({ rgb: rgb, count: count });
  });
  if (!colors.length) return null;
  function createBox(items) {
    var min = [31, 31, 31];
    var max = [0, 0, 0];
    var count = 0;
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      count += item.count;
      for (var ch = 0; ch < 3; ch += 1) {
        if (item.rgb[ch] < min[ch]) min[ch] = item.rgb[ch];
        if (item.rgb[ch] > max[ch]) max[ch] = item.rgb[ch];
      }
    }
    var lengths = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    var volume = (lengths[0] + 1) * (lengths[1] + 1) * (lengths[2] + 1);
    return { items: items, lengths: lengths, volume: volume, count: count };
  }
  var boxes = colors.length <= 16 ? colors.map(function (color) { return createBox([color]); }) : [createBox(colors)];
  while (boxes.length < 16) {
    boxes.sort(function (first, second) { return second.volume - first.volume; });
    var top = boxes[0];
    if (top.items.length < 2) break;
    var longest = top.lengths.indexOf(Math.max(top.lengths[0], top.lengths[1], top.lengths[2]));
    var order = [longest];
    for (var oc = 0; oc < 3; oc += 1) {
      if (oc !== longest) order.push(oc);
    }
    if (longest === 2) order.splice(1, 2, 1, 0);
    top.items.sort(function (first, second) {
      for (var oi = 0; oi < order.length; oi += 1) {
        var diff = first.rgb[order[oi]] - second.rgb[order[oi]];
        if (diff !== 0) return diff;
      }
      return 0;
    });
    var split = 0;
    for (var seen = top.items[0].count; seen < Math.floor(top.count / 2); seen += top.items[split].count) {
      split += 1;
    }
    split = Math.min(split, top.items.length - 2) + 1;
    boxes.splice(0, 1, createBox(top.items.slice(0, split)), createBox(top.items.slice(split)));
  }
  var dominant = null;
  for (var bi = 0; bi < boxes.length; bi += 1) {
    var box = boxes[bi];
    var avg = [0, 0, 0];
    for (var ch2 = 0; ch2 < 3; ch2 += 1) {
      var sum = 0;
      for (var ii = 0; ii < box.items.length; ii += 1) {
        sum += box.items[ii].rgb[ch2] * box.items[ii].count;
      }
      avg[ch2] = Math.round(sum / box.count) << 3;
    }
    if (!isIgnoredColor(avg) && box.count > (dominant ? dominant.count : 0)) {
      dominant = { rgb: avg, count: box.count };
    }
  }
  return dominant ? [dominant.rgb[0] / 255, dominant.rgb[1] / 255, dominant.rgb[2] / 255] : null;
}

function flatGrid(color) {
  var grid = new Float32Array(GRID_WIDTH * GRID_HEIGHT * 3);
  for (var i = 0; i < grid.length; i += 1) grid[i] = color[i % 3];
  return grid;
}

function renderGrid(picture, spec) {
  if (!picture) return flatGrid(spec.background);
  if (spec.mode === "DOMINANT_COLOR") {
    var dominant = dominantColor(picture) || spec.background;
    var blended = [
      toLinear(lerp(spec.background[0], dominant[0], DOMINANT_BLEND)),
      toLinear(lerp(spec.background[1], dominant[1], DOMINANT_BLEND)),
      toLinear(lerp(spec.background[2], dominant[2], DOMINANT_BLEND))
    ];
    var gain = Math.min(1, MAX_DOMINANT_LUMINANCE / luminance(blended[0], blended[1], blended[2]));
    return flatGrid([
      toSrgb(blended[0] * gain),
      toSrgb(blended[1] * gain),
      toSrgb(blended[2] * gain)
    ]);
  }
  var screen = { left: 0, width: spec.screenWidth, height: spec.screenHeight };
  var grid = sample(picture, spec, screen, GRID_WIDTH, GRID_HEIGHT, 3);
  blur(grid, GRID_WIDTH, GRID_HEIGHT, 4, 3);
  tone(grid, spec);
  return grid;
}

function gridPixels(grid) {
  var count = grid.length / 3;
  var pixels = new Uint8ClampedArray(count * 4);
  for (var cell = 0; cell < count; cell += 1) {
    pixels[cell * 4] = grid[cell * 3] * 255;
    pixels[cell * 4 + 1] = grid[cell * 3 + 1] * 255;
    pixels[cell * 4 + 2] = grid[cell * 3 + 2] * 255;
    pixels[cell * 4 + 3] = 255;
  }
  return pixels;
}

function renderEdge(grid, spec, width, height) {
  width = width || EDGE_WIDTH;
  height = height || EDGE_HEIGHT;
  var pixels = new Uint8ClampedArray(width * height * 4);
  for (var y = 0; y < height; y += 1) {
    var down = (y + 0.5) / height;
    var gridY = clamp(((down * spec.mediaHeight) / spec.screenHeight) * GRID_HEIGHT - 0.5, 0, GRID_HEIGHT - 1);
    var row = Math.min(Math.trunc(gridY), GRID_HEIGHT - 2);
    var bottomClear = spec.bottomFade ? smoothStep((1 - down) / spec.bottomFade) : 1;
    for (var x = 0; x < width; x += 1) {
      var across = (x + 0.5) / width;
      var screenX = (spec.mediaLeft + across * spec.mediaWidth) / spec.screenWidth;
      var gridX = clamp(screenX * GRID_WIDTH - 0.5, 0, GRID_WIDTH - 1);
      var column = Math.min(Math.trunc(gridX), GRID_WIDTH - 2);
      var top = (row * GRID_WIDTH + column) * 3;
      var bottom = top + GRID_WIDTH * 3;
      var pixel = (y * width + x) * 4;
      for (var channel = 0; channel < 3; channel += 1) {
        var upper = lerp(grid[top + channel], grid[top + 3 + channel], gridX - column);
        var lower = lerp(grid[bottom + channel], grid[bottom + 3 + channel], gridX - column);
        pixels[pixel + channel] = lerp(upper, lower, gridY - row) * 255;
      }
      var sideClear = smoothStep((spec.rtl ? 1 - across : across) / spec.sideFade);
      pixels[pixel + 3] = (1 - sideClear * bottomClear) * 255;
    }
  }
  return pixels;
}

function renderGlass(picture, grid, spec) {
  var area = { left: spec.mediaLeft, width: spec.mediaWidth, height: spec.mediaHeight };
  var artwork = sample(picture, spec, area, GLASS_WIDTH, GLASS_HEIGHT, 2);
  blur(artwork, GLASS_WIDTH, GLASS_HEIGHT, 1, 2);
  var pixels = renderEdge(grid, spec, GLASS_WIDTH, GLASS_HEIGHT);
  for (var cell = 0; cell < GLASS_WIDTH * GLASS_HEIGHT; cell += 1) {
    var cover = pixels[cell * 4 + 3] / 255;
    var linear = [
      toLinear(lerp(toSrgb(artwork[cell * 3]), pixels[cell * 4] / 255, cover)),
      toLinear(lerp(toSrgb(artwork[cell * 3 + 1]), pixels[cell * 4 + 1] / 255, cover)),
      toLinear(lerp(toSrgb(artwork[cell * 3 + 2]), pixels[cell * 4 + 2] / 255, cover))
    ];
    var light = luminance(linear[0], linear[1], linear[2]);
    var gain = light > MAX_GLASS_LUMINANCE ? MAX_GLASS_LUMINANCE / light : 1;
    pixels[cell * 4] = lerp(toSrgb(linear[0] * gain), 1, CONTROL_ALPHA) * 255;
    pixels[cell * 4 + 1] = lerp(toSrgb(linear[1] * gain), 1, CONTROL_ALPHA) * 255;
    pixels[cell * 4 + 2] = lerp(toSrgb(linear[2] * gain), 1, CONTROL_ALPHA) * 255;
    pixels[cell * 4 + 3] = 255;
  }
  return pixels;
}

self.onmessage = function (event) {
  var message = event.data || {};
  var id = message.id;
  try {
    var picture = message.pixels
      ? { data: new Uint8ClampedArray(message.pixels), width: message.width, height: message.height }
      : null;
    var spec = message.spec;
    var grid = renderGrid(picture, spec);
    var basePixels = gridPixels(grid);
    var edgePixels = renderEdge(grid, spec, EDGE_WIDTH, EDGE_HEIGHT);
    var glassPixels = spec.glass && picture ? renderGlass(picture, grid, spec) : null;
    var transfers = [grid.buffer, basePixels.buffer, edgePixels.buffer];
    if (glassPixels) transfers.push(glassPixels.buffer);
    self.postMessage(
      {
        id: id,
        ok: true,
        grid: grid,
        basePixels: basePixels,
        edgePixels: edgePixels,
        glassPixels: glassPixels
      },
      transfers
    );
  } catch (_) {
    self.postMessage({ id: id, ok: false });
  }
};
`;

let paletteWorker = null;
let paletteWorkerUrl = "";
let paletteWorkerNextId = 1;
let paletteWorkerUnavailable = false;
const paletteWorkerJobs = new Map();

export function resetArtworkPaletteWorker() {
  const pending = Array.from(paletteWorkerJobs.values());
  paletteWorkerJobs.clear();
  if (paletteWorker) {
    try {
      paletteWorker.terminate?.();
    } catch (_) {}
    paletteWorker = null;
  }
  if (paletteWorkerUrl) {
    try {
      globalThis.URL?.revokeObjectURL?.(paletteWorkerUrl);
    } catch (_) {}
    paletteWorkerUrl = "";
  }
  pending.forEach((job) => {
    clearTimeout(job.timer);
    job.resolve(null);
  });
}

function getPaletteWorker() {
  if (paletteWorkerUnavailable) {
    return null;
  }
  if (paletteWorker) {
    return paletteWorker;
  }
  if (
    typeof globalThis.Worker !== "function" ||
    typeof globalThis.URL?.createObjectURL !== "function" ||
    typeof Blob === "undefined"
  ) {
    paletteWorkerUnavailable = true;
    return null;
  }
  let workerUrl = "";
  try {
    workerUrl = globalThis.URL.createObjectURL(
      new Blob([ARTWORK_PALETTE_WORKER_SOURCE], { type: "text/javascript" })
    );
    const worker = new globalThis.Worker(workerUrl);
    worker.onmessage = (event) => {
      const data = event.data || {};
      const job = paletteWorkerJobs.get(data.id);
      if (!job) {
        return;
      }
      paletteWorkerJobs.delete(data.id);
      clearTimeout(job.timer);
      if (data.ok && data.grid && data.basePixels && data.edgePixels) {
        job.resolve({
          grid: data.grid,
          basePixels: data.basePixels,
          edgePixels: data.edgePixels,
          glassPixels: data.glassPixels || null
        });
      } else {
        job.resolve(null);
      }
    };
    worker.onerror = () => {
      resetArtworkPaletteWorker();
    };
    paletteWorker = worker;
    paletteWorkerUrl = workerUrl;
    return worker;
  } catch (_) {
    if (workerUrl) {
      try {
        globalThis.URL?.revokeObjectURL?.(workerUrl);
      } catch (__) {}
    }
    paletteWorkerUnavailable = true;
    return null;
  }
}

/**
 * Computes palette pixels off the main thread. Returns null when workers are
 * unavailable, fail, or time out so callers fall back synchronously.
 */
export function computeArtworkPaletteInWorker(picture, spec) {
  if (!picture?.data) {
    return Promise.resolve(null);
  }
  const worker = getPaletteWorker();
  if (!worker) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const id = paletteWorkerNextId++;
    const timer = setTimeout(() => {
      if (paletteWorkerJobs.delete(id)) {
        resetArtworkPaletteWorker();
        resolve(null);
      }
    }, ARTWORK_PALETTE_WORKER_TIMEOUT_MS);
    paletteWorkerJobs.set(id, { resolve, timer });
    try {
      const copy = new Uint8ClampedArray(picture.data);
      worker.postMessage(
        { id, pixels: copy.buffer, width: picture.width, height: picture.height, spec },
        [copy.buffer]
      );
    } catch (_) {
      paletteWorkerJobs.delete(id);
      clearTimeout(timer);
      resetArtworkPaletteWorker();
      resolve(null);
    }
  });
}
