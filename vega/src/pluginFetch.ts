import { decode } from "base-64";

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
  const xhr = active.get(id);
  active.delete(id);
  xhr?.abort();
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
  xhr.responseType = "blob";
  for (const name of Object.keys(payload.headers))
    xhr.setRequestHeader(name, payload.headers[name]);
  const finish = (bodyBase64: string, truncated: boolean) =>
    reply({
      status: xhr.status,
      url: xhr.responseURL,
      headers: responseHeaders(xhr),
      bodyBase64,
      truncated
    });
  // A response over the limit is of no use to the page: stop it before it fills
  // the memory. A HEAD answer announces a length without sending a body.
  const stopWhenTooLarge = (bytes: number) => {
    if (payload.method === "HEAD" || !(bytes > payload.maxResponseBytes) || !active.delete(id))
      return;
    finish("", true);
    xhr.abort();
  };
  xhr.onreadystatechange = () => {
    if (xhr.readyState === 2) stopWhenTooLarge(Number(xhr.getResponseHeader("content-length")));
  };
  xhr.onprogress = ({ loaded }) => stopWhenTooLarge(loaded);
  xhr.onload = () => {
    const body = xhr.response;
    stopWhenTooLarge(body?.size);
    if (!active.has(id)) return body?.close?.();
    if (!body?.size) {
      active.delete(id);
      return finish("", false);
    }
    // Encoded by the platform: doing it here holds the interface for seconds
    // on a large answer, and the system closes an app that stops responding.
    const reader = new FileReader();
    reader.onloadend = () => {
      body.close?.();
      if (!active.delete(id)) return;
      const data = String(reader.result || "");
      if (reader.error || !data) return fail();
      finish(data.slice(data.indexOf(",") + 1), false);
    };
    reader.readAsDataURL(body);
  };
  const fail = () => reply({ status: 0, statusText: "Network request failed", url: payload.url });
  xhr.onerror = () => {
    if (active.delete(id)) fail();
  };
  if (payload.bodyKind === "base64") {
    xhr.send(Uint8Array.from(decode(payload.bodyBase64 || ""), (char) => char.charCodeAt(0)));
  } else xhr.send(payload.bodyKind === "text" ? payload.body : null);
}
