import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";
import { isLayoutMirrored } from "../../../i18n/layoutDirection.js";
import { ArtworkBackground } from "../../components/artworkBackground.js";

/** Classes of the Details shell; empty in the Normal background mode. */
export function detailBackgroundClass() {
  const mode = LayoutPreferences.get().detailBackgroundMode;
  if (mode === "NORMAL") return "";
  return ` detail-artwork-background${mode === "CINEMATIC" ? " detail-artwork-cinematic" : ""}`;
}

/** Colours the mounted Details page, or its loading page, from the artwork at `url`. */
export function syncDetailArtworkBackground(screen, url) {
  const shell = screen.container?.querySelector(".detail-artwork-background");
  const base = shell?.querySelector(".artwork-base");
  if (!base) return;
  const background = (screen.artworkBackground ||= new ArtworkBackground());
  if (background.base !== base) {
    background.mount(
      shell,
      {
        mode: LayoutPreferences.get().detailBackgroundMode,
        mediaLeft: 0,
        mediaWidth: window.innerWidth,
        mediaHeight: window.innerHeight,
        sideFade: 0.78,
        bottomFade: 0,
        glass: true
      },
      url
    );
  }
  background.show(url);
  // The glass stays aligned with the picture on the screen, whatever the button.
  const scrollTop = screen.container.querySelector(".series-detail-content")?.scrollTop || 0;
  Array.from(
    shell.querySelectorAll(
      ".series-detail-actions > .series-circle-btn, .series-detail-actions > .series-secondary-btn"
    )
  )
    .map((button) => [button, button.getBoundingClientRect()])
    .forEach(([button, box]) => {
      const left = isLayoutMirrored() ? window.innerWidth - box.right : box.left;
      button.style.setProperty("--artwork-glass-position", `${-left}px ${-box.top - scrollTop}px`);
    });
}
