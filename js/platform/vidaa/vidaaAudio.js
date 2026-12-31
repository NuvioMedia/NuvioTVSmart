let dtsSupported;

function declares(codec) {
  const type = `audio/mp4; codecs="${codec}"`;
  return Boolean(
    globalThis.document?.createElement("video").canPlayType(type) ||
    globalThis.MediaSource?.isTypeSupported?.(type)
  );
}

// DTS depends on the model, and a TV without it plays the video in silence (#2930).
// Every VIDAA TV plays AC-3: a browser that does not declare it says nothing about DTS.
export function canVidaaPlayDts() {
  dtsSupported ??= declares("dtsc") || !declares("ac-3");
  return dtsSupported;
}
