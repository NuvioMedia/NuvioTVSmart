// Stand-ins for the other Node modules that the bundled TV services require.
import { Buffer } from "buffer";
import pako from "pako";
import { native } from "./native.js";

export { Buffer };

export class TextDecoder {
  decode(bytes) {
    return Buffer.from(bytes).toString("utf8");
  }
}

export function inflateSync(data) {
  return Buffer.from(pako.inflate(data));
}

export function networkInterfaces() {
  const interfaces = {};
  for (const { name, ...entry } of native("addresses").addresses) {
    (interfaces[name] ||= []).push(entry);
  }
  return interfaces;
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
