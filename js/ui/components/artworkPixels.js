import { fetchVidaaRead } from "../../platform/vidaa/companion.js";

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
  // Decoded and scaled off the main thread where the engine can, so the page never draws or
  // holds the full-size picture.
  const bitmap =
    typeof createImageBitmap === "function" &&
    (await createImageBitmap(blob, { resizeWidth: maxSize }).catch(() => null));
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

function drawPixels(image, width, height, maxSize) {
  const scale = maxSize / Math.max(width, height, 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  // Kept in memory: reading pixels back from the GPU stalls the page.
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}
