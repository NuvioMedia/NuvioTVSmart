// Port of Android's LetterboxDetector: find the black bars baked into a trailer and
// zoom it until they leave the screen. Android samples the playing video; here the
// player is a cross-origin YouTube frame, so the samples are the three stills YouTube
// extracts from every video, padded to 16:9 exactly like its player.
const SAMPLE_WIDTH = 64;
const SAMPLE_HEIGHT = 120;
const DARK_LUMA = 40;
const BRIGHT_PIXEL_TOLERANCE = 0.03;
const MIN_BAR_FRACTION = 0.03;
const MAX_BAR_FRACTION = 0.2;
const EDGE_PADDING = 0.01;
const STABLE_TOLERANCE = 0.015;
const PLAYER_ASPECT = 16 / 9;
const zoomByVideoId = new Map();

function isDarkRow(pixels, width, row) {
  const allowedBright = Math.floor(width * BRIGHT_PIXEL_TOLERANCE);
  let bright = 0;
  for (let index = row * width * 4; index < (row + 1) * width * 4; index += 4) {
    const luma = (pixels[index] * 299 + pixels[index + 1] * 587 + pixels[index + 2] * 114) / 1000;
    if (Math.floor(luma) > DARK_LUMA && ++bright > allowedBright) {
      return false;
    }
  }
  return true;
}

/** Bar height as a fraction of the frame, 0 without bars, null when the frame tells nothing. */
export function detectLetterboxBar(pixels, width, height) {
  let top = 0;
  while (top < height && isDarkRow(pixels, width, top)) {
    top += 1;
  }
  if (top === height) {
    return null;
  }
  let bottom = 0;
  while (isDarkRow(pixels, width, height - 1 - bottom)) {
    bottom += 1;
  }
  const bar = Math.min(top, bottom) / height;
  if (bar > MAX_BAR_FRACTION) {
    return null;
  }
  return bar < MIN_BAR_FRACTION ? 0 : bar + EDGE_PADDING;
}

/**
 * Dark scenes only ever make a bar look taller, so the smallest one is the real one,
 * once a second still confirms it (Android waits for consecutive matching samples).
 */
export function letterboxZoomFromBars(bars) {
  const [bar, confirmation] = bars.filter((value) => value !== null).sort((a, b) => a - b);
  if (confirmation === undefined || confirmation - bar > STABLE_TOLERANCE) {
    return 1;
  }
  return 1 / (1 - 2 * bar);
}

function sampleStill(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onerror = () => reject(new Error("Trailer still unavailable"));
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = SAMPLE_WIDTH;
        canvas.height = SAMPLE_HEIGHT;
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
        const { data } = context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
        resolve(detectLetterboxBar(data, SAMPLE_WIDTH, SAMPLE_HEIGHT));
      } catch (error) {
        reject(error);
      }
    };
    image.src = url;
  });
}

export function resolveTrailerLetterboxZoom(ytId) {
  const id = String(ytId || "").trim();
  if (!id) {
    return Promise.resolve(1);
  }
  if (!zoomByVideoId.has(id)) {
    const stills = [1, 2, 3].map((index) =>
      sampleStill(`https://i.ytimg.com/vi/${encodeURIComponent(id)}/mq${index}.jpg`)
    );
    zoomByVideoId.set(
      id,
      Promise.all(stills)
        .then(letterboxZoomFromBars)
        .catch(() => {
          zoomByVideoId.delete(id);
          return 1;
        })
    );
  }
  return zoomByVideoId.get(id);
}

/** The YouTube player adds bars of its own in a box that is not 16:9; Android crops to fill it. */
function frameFillZoom({ clientWidth, clientHeight }) {
  const ratio = clientWidth / clientHeight / PLAYER_ASPECT;
  return Math.max(ratio, 1 / ratio) || 1;
}

/** Zoom `element` (a YouTube frame, a trailer video or a wrapper of `video`) past the trailer's bars. */
export async function applyTrailerLetterboxZoom(
  element,
  ytId,
  { video = null, isCurrent = () => true } = {}
) {
  let zoom = await resolveTrailerLetterboxZoom(ytId);
  if (video && !video.videoWidth) {
    await new Promise((resolve) =>
      video.addEventListener("loadedmetadata", resolve, { once: true })
    );
  }
  // A file that is not 16:9 carries no baked bars: object-fit already fills the screen.
  if (video && Math.abs(video.videoWidth / video.videoHeight - PLAYER_ASPECT) > 0.02) {
    return;
  }
  if (!video) {
    zoom *= frameFillZoom(element);
  }
  if (zoom > 1 && isCurrent()) {
    element.style.transform = `scale(${zoom.toFixed(4)})`;
  }
}
