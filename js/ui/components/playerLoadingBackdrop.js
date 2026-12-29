import { escapeHtml } from "../screens/home/homeUtils.js";

// A CSS background is decoded before the page can present its next frame: a 4K
// backdrop stopped an LG TV for about half a second while the player opened. An
// image decoded asynchronously shows the same picture without holding the page.
export function renderPlayerLoadingBackdrop(url) {
  const source = String(url || "").trim();
  return `<div class="player-loading-backdrop">${
    source
      ? `<img class="player-loading-backdrop-image" src="${escapeHtml(source)}" alt="" decoding="async" />`
      : ""
  }</div>`;
}

export function updatePlayerLoadingBackdrop(backdrop, url) {
  const source = String(url || "").trim();
  let image = backdrop.querySelector(".player-loading-backdrop-image");
  if (!source) {
    image?.remove();
    return;
  }
  if (image?.getAttribute("src") === source) return;
  if (!image) {
    image = document.createElement("img");
    image.className = "player-loading-backdrop-image";
    image.alt = "";
    image.decoding = "async";
    backdrop.appendChild(image);
  }
  image.src = source;
}
