const MAX_PLAYLIST_BYTES = 8 * 1024 * 1024;
const HEAD_BYTES = 384;

export function videoSignature(bytes) {
  if (bytes.length < 4) return null;
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3)
    return "video/x-matroska";
  const box = String.fromCharCode(...bytes.subarray(4, 8));
  if (box === "ftyp" || box === "moov" || box === "mdat") return "video/mp4";
  if (bytes[0] === 0x47 && bytes[188] === 0x47 && bytes[376] === 0x47) return "video/mp2t";
  if (
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "AVI "
  )
    return "video/x-msvideo";
  return null;
}

// Do not trust a .m3u8 suffix, Content-Length, or a server honoring Range.
export async function inspectPlaylist(url, headers, probe = false) {
  if (
    typeof AbortController !== "function" ||
    typeof ReadableStream !== "function" ||
    typeof TextDecoder !== "function"
  )
    return legacyPlaylist(url, headers, probe);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), probe ? 1800 : 15000);
  let reader;
  try {
    const response = await fetch(url, {
      headers: probe ? { ...headers, Range: `bytes=0-${HEAD_BYTES - 1}` } : headers,
      signal: controller.signal
    });
    if (!response.ok || !response.body?.getReader) return null;
    reader = response.body.getReader();
    const head = new Uint8Array(HEAD_BYTES);
    const decoder = new TextDecoder();
    let size = 0;
    let text = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size < HEAD_BYTES) {
        head.set(value.subarray(0, HEAD_BYTES - size), size);
        const type = videoSignature(head.subarray(0, size + value.length));
        if (type) return probe ? type : null;
      }
      size += value.length;
      if (probe) {
        if (size >= HEAD_BYTES || head[0] === 35) return null;
        continue;
      }
      if (size > MAX_PLAYLIST_BYTES) return null;
      text += decoder.decode(value, { stream: true });
      if (size >= HEAD_BYTES && !/^\s*#EXTM3U/.test(text)) return null;
    }
    text += decoder.decode();
    return !probe && /^\s*#EXTM3U(?:\s|$)/.test(text) ? { url: response.url || url, text } : null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timeout);
    controller.abort();
    reader?.cancel()?.catch(() => {});
  }
}

// Old TV browsers have XHR progress events but no streaming fetch.
function legacyPlaylist(url, headers, probe) {
  if (typeof XMLHttpRequest !== "function") return null;
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.timeout = probe ? 1800 : 15000;
    for (const [name, value] of Object.entries(headers || {})) {
      try {
        xhr.setRequestHeader(name, value);
      } catch (_) {}
    }
    if (probe) {
      // responseText is available before load, even if Range was ignored.
      xhr.overrideMimeType("text/plain; charset=x-user-defined");
      xhr.setRequestHeader("Range", `bytes=0-${HEAD_BYTES - 1}`);
    }
    const sniff = () => {
      const prefix = xhr.responseText.slice(0, HEAD_BYTES);
      const bytes = new Uint8Array(prefix.length);
      for (let i = 0; i < bytes.length; i++) bytes[i] = prefix.charCodeAt(i) & 255;
      return videoSignature(bytes);
    };
    xhr.onerror = xhr.onabort = xhr.ontimeout = () => resolve(null);
    xhr.onprogress = ({ loaded }) => {
      if (probe && loaded >= HEAD_BYTES) {
        resolve(xhr.status >= 200 && xhr.status < 300 ? sniff() : null);
        xhr.abort();
      } else if (
        !probe &&
        (loaded > MAX_PLAYLIST_BYTES ||
          (loaded >= HEAD_BYTES && !/^\s*#EXTM3U/.test(xhr.responseText)))
      ) {
        xhr.abort();
      }
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return resolve(null);
      if (probe) return resolve(sniff());
      const text = xhr.responseText;
      resolve(
        text.length <= MAX_PLAYLIST_BYTES && /^\s*#EXTM3U(?:\s|$)/.test(text)
          ? { url: xhr.responseURL || url, text }
          : null
      );
    };
    xhr.send();
  }).catch(() => null);
}

export function guardPlaylistTransfer(xhr) {
  xhr.addEventListener?.("progress", ({ loaded }) => {
    // hls.js requests fragments and keys as array buffers.
    if (xhr.responseType && xhr.responseType !== "text") return;
    if (
      loaded > MAX_PLAYLIST_BYTES ||
      (loaded >= HEAD_BYTES && !/^\s*#EXTM3U/.test(xhr.responseText))
    )
      xhr.abort();
  });
}
