import { fetchVidaaRead } from "../../platform/vidaa/companion.js";
import { jpegDimensions, pngStillDimensions, webpArtworkInfo } from "../images/tvPosterRescaler.js";

const HEADER_SLICE_BYTES = 65536;
let scratchCanvas = null;
let scratchContext = null;

async function readHeaderDimensions(blob) {
  if (!blob || typeof blob.slice !== "function") return null;
  try {
    const buffer = await blob.slice(0, HEADER_SLICE_BYTES).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const dims = jpegDimensions(bytes) || pngStillDimensions(bytes) || webpArtworkInfo(bytes);
    if (!dims || dims.animated) return null;
    const width = Number(dims.width);
    const height = Number(dims.height);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch (_) {
    return null;
  }
}

async function decodeArtworkBitmap(blob, maxSize) {
  if (typeof createImageBitmap !== "function") return null;
  const targetSize = Math.max(1, Math.round(Number(maxSize) || 0));
  const dims = await readHeaderDimensions(blob);
  const needsDownscale = Boolean(dims && Math.max(dims.width, dims.height) > targetSize);
  if (needsDownscale) {
    const options =
      dims.width >= dims.height
        ? { resizeWidth: targetSize, resizeQuality: "low" }
        : { resizeHeight: targetSize, resizeQuality: "low" };
    try {
      const resized = await createImageBitmap(blob, options);
      if (resized) return resized;
    } catch (_) {
      // Fall through to plain createImageBitmap on engines that reject resize options.
    }
  }
  try {
    return await createImageBitmap(blob);
  } catch (_) {
    return null;
  }
}

/**
 * The pixels of an artwork scaled to `maxSize`; throws when they cannot be read.
 * `source` is an already decoded image or a URL. A URL is read through a blob: the pixels
 * of a cross-origin <img> cannot be read.
 */
export async function readArtworkPixels(source, maxSize) {
  if (typeof source !== "string") return drawPixels(source, source.width, source.height, maxSize);
  // Some artwork hosts do not allow the VIDAA page origin; its local service reads them.
  const response = await fetchVidaaRead(source, { cache: "force-cache" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  // Decoded (and downscaled when header dimensions are known) off the main thread where the engine can.
  const bitmap = await decodeArtworkBitmap(blob, maxSize);
  if (bitmap) {
    try {
      return drawPixels(bitmap, bitmap.width, bitmap.height, maxSize);
    } finally {
      bitmap.close();
    }
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("Artwork could not be decoded"));
      image.src = objectUrl;
    });
    return drawPixels(image, image.naturalWidth, image.naturalHeight, maxSize);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function getScratchContext(width, height) {
  if (!scratchCanvas || !scratchContext) {
    scratchCanvas = document.createElement("canvas");
    // Kept in memory: reading pixels back from the GPU stalls the page.
    scratchContext = scratchCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (scratchCanvas.width !== width) scratchCanvas.width = width;
  if (scratchCanvas.height !== height) scratchCanvas.height = height;
  if (typeof scratchContext.clearRect === "function") {
    scratchContext.clearRect(0, 0, width, height);
  }
  return scratchContext;
}

function drawPixels(image, width, height, maxSize) {
  const scale = maxSize / Math.max(width, height, 1);
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  const context = getScratchContext(targetWidth, targetHeight);
  context.drawImage(image, 0, 0, targetWidth, targetHeight);
  return context.getImageData(0, 0, targetWidth, targetHeight);
}
