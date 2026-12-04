// Pure helpers for the live diagnostics build, kept import-free so they can be
// tested without a browser.

export function estimateDecodedImageBytes(images) {
  let bytes = 0;
  const count = Number(images?.length) || 0;
  for (let index = 0; index < count; index += 1) {
    const image = images[index];
    if (!image?.complete) {
      continue;
    }
    const width = Number(image.naturalWidth) || 0;
    const height = Number(image.naturalHeight) || 0;
    if (width > 0 && height > 0) {
      bytes += width * height * 4;
    }
  }
  return bytes;
}

export function formatMegabytes(bytes) {
  return (Number(bytes || 0) / (1024 * 1024)).toFixed(1);
}
