// Stand-ins for the other Node modules the subtitle reader requires.
import { Buffer } from "buffer";
import pako from "pako";

export { Buffer };

export class TextDecoder {
  decode(bytes) {
    return Buffer.from(bytes).toString("utf8");
  }
}

export function inflateSync(data) {
  return Buffer.from(pako.inflate(data));
}

// React Native's URL class cannot be trusted for parsing.
export function parse(text) {
  const match =
    /^(https?:)\/\/(?:([^/?#@]*)@)?(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?([^?#]*)(\?[^#]*)?/i.exec(text);
  if (!match) return null;
  const [href, protocol, auth, hostname, port, pathname, search] = match;
  return {
    href,
    protocol: protocol.toLowerCase(),
    auth: auth ? decodeURIComponent(auth) : "",
    hostname,
    port,
    pathname: pathname || "/",
    path: `${pathname || "/"}${search || ""}`,
    search: search || ""
  };
}
