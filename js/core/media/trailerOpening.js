import { detachTrailerVideoSource } from "./trailerVideoSource.js";

// Only an opaque id travels through history. The signed URL and decoder stay in memory.
let pending = null;
let sequence = 0;

export function prepareTrailerOpening(container, url, animate) {
  pending?.cancel();
  const id = ++sequence;
  let video = null;
  let animation = null;
  let finish;
  const ready = new Promise((resolve) => {
    finish = resolve;
  });
  let timeout = setTimeout(cancel, 4000);

  function cancel() {
    if (pending?.id !== id) return;
    pending = null;
    clearTimeout(timeout);
    animation?.cancel();
    finish();
    if (video) {
      video.pause();
      detachTrailerVideoSource(video);
      video.removeAttribute("src");
      video.load();
      video.remove();
    }
  }

  function begin() {
    if (pending?.id !== id) return;
    // The destination must claim the opening on mount, even on a slow network.
    clearTimeout(timeout);
    timeout = setTimeout(cancel, 1000);
    const candidate = container.querySelector("video");
    const box = container.getBoundingClientRect?.();
    if (
      !animate ||
      !candidate?.animate ||
      candidate.isConnected === false ||
      candidate.paused ||
      candidate.error ||
      !box?.width ||
      !box.height ||
      !container.classList.contains("is-active") ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    ) {
      finish();
      return;
    }
    video = candidate;
    video.releaseHomeEvents?.();
    video.style?.removeProperty("transform");
    video.className = "detail-opening-video";
    try {
      if (document.body.moveBefore) document.body.moveBefore(video, null);
      else document.body.appendChild(video);
    } catch (_) {
      video = null;
      finish();
      return;
    }
    const target = video.getBoundingClientRect();
    if (!target.width || !target.height) {
      cancel();
      return;
    }
    const transform = `translate(${box.left - target.left}px, ${box.top - target.top}px) scale(${box.width / target.width}, ${box.height / target.height})`;
    try {
      animation = video.animate([{ transform }, { transform: "none" }], {
        duration: 320,
        easing: "cubic-bezier(0.2,0,0,1)"
      });
    } catch (_) {
      finish();
      return;
    }
    animation.onfinish = finish;
    animation.oncancel = finish;
    setTimeout(finish, 380);
  }

  function take(source) {
    if (pending?.id !== id || !video || source !== url || video.error || video.paused) {
      cancel();
      return null;
    }
    const result = video;
    video = null;
    cancel();
    result.loop = false;
    result.className = "detail-trailer-video";
    return result;
  }

  pending = {
    id,
    url,
    ready,
    begin,
    cancel,
    take,
    claim() {
      clearTimeout(timeout);
      timeout = setTimeout(cancel, 4500);
    }
  };
  return pending;
}

export function claimTrailerOpening(id) {
  if (!id || id !== pending?.id) return null;
  pending.claim();
  return pending;
}
