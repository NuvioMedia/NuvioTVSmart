// Worker entry, built by scripts/build.mjs to assets/runtime/artwork-palette-worker.js.
import { renderPalette } from "./artworkPalette.js";

self.onmessage = ({ data: { id, picture, spec } }) => {
  self.postMessage({ id, palette: renderPalette(picture, spec) });
};
