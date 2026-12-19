import { decode, encode } from "base-64";

type Payload = {
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyKind: "none" | "text" | "base64";
  body: string;
  bodyBase64?: string;
  maxResponseBytes: number;
};
const active = new Map<string, XMLHttpRequest>();

export function cancelPluginFetch(id: string) {
  active.get(id)?.abort();
  active.delete(id);
}

function responseHeaders(xhr: XMLHttpRequest) {
  const headers: Record<string, string> = {};
  for (const line of (xhr.getAllResponseHeaders() || "").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon > 0)
      headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return headers;
}

export function pluginFetch(id: string, payload: Payload, reply: (result: object) => void) {
  if (!/^https?:\/\//i.test(payload.url)) {
    reply({ returnValue: true, status: 0, statusText: "Only HTTP(S) URLs are allowed" });
    return;
  }
  const xhr = new XMLHttpRequest();
  active.set(id, xhr);
  xhr.open(payload.method, payload.url);
  xhr.withCredentials = false;
  xhr.responseType = "arraybuffer";
  for (const name of Object.keys(payload.headers))
    xhr.setRequestHeader(name, payload.headers[name]);
  xhr.onload = () => {
    active.delete(id);
    const all = new Uint8Array(xhr.response as ArrayBuffer);
    const bytes = all.subarray(0, payload.maxResponseBytes);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    reply({
      status: xhr.status,
      url: xhr.responseURL,
      headers: responseHeaders(xhr),
      bodyBase64: encode(binary),
      truncated: all.length > bytes.length
    });
  };
  xhr.onerror = () => {
    active.delete(id);
    reply({ status: 0, statusText: "Network request failed", url: payload.url });
  };
  if (payload.bodyKind === "base64") {
    xhr.send(Uint8Array.from(decode(payload.bodyBase64 || ""), (char) => char.charCodeAt(0)));
  } else xhr.send(payload.bodyKind === "text" ? payload.body : null);
}
