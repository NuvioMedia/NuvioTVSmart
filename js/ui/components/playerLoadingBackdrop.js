import { escapeHtml } from "../screens/home/homeUtils.js";

// A CSS background is decoded before the page can present its next frame: a 4K
// backdrop stopped an LG TV for about half a second while the player opened. An
// image decoded asynchronously shows the same picture without holding the page.
// One that fails stays invisible, as the background did, instead of drawing the
// browser's broken-image frame.
function backdropImageMarkup(source) {
  return source
    ? `<img class="player-loading-backdrop-image" src="${escapeHtml(source)}" alt="" decoding="async" onload="this.style.visibility=''" onerror="this.style.visibility='hidden'" />`
    : "";
}

export function renderPlayerLoadingBackdrop(url) {
  return `<div class="player-loading-backdrop">${backdropImageMarkup(String(url || "").trim())}</div>`;
}

export function updatePlayerLoadingBackdrop(backdrop, url) {
  const source = String(url || "").trim();
  const image = backdrop.querySelector(".player-loading-backdrop-image");
  if (!source || !image) {
    backdrop.innerHTML = backdropImageMarkup(source);
  } else if (image.getAttribute("src") !== source) {
    image.src = source;
  }
}
