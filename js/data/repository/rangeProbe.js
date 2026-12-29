import { fetchVidaaRead, hasVidaaRuntime } from "../../platform/vidaa/companion.js";
/** HTTP range reads shared by the embedded track and chapter probes. */
export function requestHeaders(headers = {}) {
  const result = {};
  Object.entries(headers || {}).forEach(([name, value]) => {
    if (
      !String(name).toLowerCase().startsWith("range") &&
      !String(name).toLowerCase().startsWith("accept-encoding") &&
      value != null
    ) {
      result[name] = String(value);
    }
  });
  return result;
}

// Chromium before 66 (Tizen 5.0 and older) has no AbortController. Range
// probes still run there: the timer settles the probe and cancels the bodies
// still being read, and an expired probe starts no further request.
// A probe that runs out of time settles with null, so callers can tell "not
// finished" from a completed probe that found nothing (an empty result).
// The same happens when the caller aborts its own signal.
export async function runRangeProbe(timeoutMs, task, { signal = null } = {}) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const probe = { signal: controller?.signal, expired: false, readers: new Set() };
  let settle;
  const expired = new Promise((resolve) => {
    settle = resolve;
  });
  const expire = () => {
    probe.expired = true;
    controller?.abort();
    probe.readers.forEach((reader) => void reader.cancel().catch(() => {}));
    settle(null);
  };
  const timeout = setTimeout(expire, timeoutMs);
  signal?.addEventListener("abort", expire);
  if (signal?.aborted) expire();
  try {
    return await Promise.race([
      Promise.resolve()
        .then(() => task(probe))
        .catch(() => []),
      expired
    ]);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", expire);
    controller?.abort();
  }
}

// partialOnly rejects a server that ignores Range and sends the whole file.
export async function fetchRange(
  url,
  headers,
  start,
  length,
  probe = null,
  { partialOnly = false, onResponse = null } = {}
) {
  if (probe?.expired) {
    return null;
  }
  let reader;
  try {
    const readRequest = hasVidaaRuntime() ? fetchVidaaRead : fetch;
    const response = await readRequest(url, {
      headers: {
        ...requestHeaders(headers),
        Range: `bytes=${start}-${start + length - 1}`,
        "Accept-Encoding": "identity"
      },
      ...(probe?.signal ? { signal: probe.signal } : {}),
      credentials: "omit"
    });
    if (probe?.expired) {
      return null;
    }
    // Lets a caller read response headers (Content-Disposition) without another request.
    onResponse?.(response);
    const range = response.headers.get("content-range");
    const validStatus = response.status === 206 || (response.status === 200 && !partialOnly);
    // A 206 already answers the requested range; a Content-Range, when sent, must match it.
    if (
      !validStatus ||
      (range && !new RegExp(`^bytes ${start}-\\d+/\\d+$`, "i").test(range)) ||
      !response.body?.getReader
    ) {
      return null;
    }
    reader = response.body.getReader();
    probe?.readers.add(reader);
    const bytes = new Uint8Array(length);
    let read = 0;
    // A 200 carries the whole entity: drop the bytes before `start` and cancel
    // once the window is filled, as a player reading the file sequentially would.
    // A matching Content-Range already starts at `start`.
    let skip = response.status === 200 && !range ? start : 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        return bytes.subarray(0, read);
      }
      let chunk = value;
      if (skip > 0) {
        if (chunk.length <= skip) {
          skip -= chunk.length;
          continue;
        }
        chunk = chunk.subarray(skip);
        skip = 0;
      }
      if (read + chunk.length > length) {
        if (response.status !== 200) {
          return null;
        }
        chunk = chunk.subarray(0, length - read);
      }
      bytes.set(chunk, read);
      read += chunk.length;
      if (read === length) {
        return bytes;
      }
    }
  } catch (_) {
    return null;
  } finally {
    if (reader) {
      probe?.readers.delete(reader);
      void reader.cancel().catch(() => {});
    }
  }
}
