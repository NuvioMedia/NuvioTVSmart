// Android PlayerMediaSourceFactory: HTTP header names and values are visible ASCII;
// Referer/Origin with non-ASCII URLs are normalized before forwarding.

export function isValidHttpHeaderName(name) {
  const text = String(name ?? "");
  if (!text) return false;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x21 || code > 0x7e) return false;
  }
  return true;
}

export function isValidHttpHeaderValue(value) {
  const text = String(value ?? "");
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code !== 0x09 && (code < 0x20 || code > 0x7e)) return false;
  }
  return true;
}

export function normalizeHttpHeaderValue(name, rawValue) {
  const value = String(rawValue ?? "").trim();
  if (!value) return null;
  if (isValidHttpHeaderValue(value)) return value;
  const lower = String(name ?? "").trim().toLowerCase();
  if (lower === "referer" || lower === "origin") {
    try {
      const parsed = new URL(value);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        const href = parsed.href;
        if (isValidHttpHeaderValue(href)) return href;
      }
    } catch (_) {}
  }
  return null;
}

export function normalizeHttpHeaderEntries(headers = {}, excludes = null) {
  if (!headers || typeof headers !== "object") return [];
  const entries = [];
  Object.entries(headers).forEach(([rawName, rawValue]) => {
    const name = String(rawName ?? "").trim();
    if (!name || !isValidHttpHeaderName(name)) return;
    if (excludes && excludes.has(name.toLowerCase())) return;
    const value = normalizeHttpHeaderValue(name, rawValue);
    if (value == null) return;
    entries.push([name, value]);
  });
  return entries;
}
