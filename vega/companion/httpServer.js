// The part of Node's http server that the phone pages of the other TVs use
// (services/phone-config.cjs and its siblings), over the native listener.
import { Buffer } from "buffer";
import { native } from "./native.js";

const POLL_MS = 100;
const servers = new Map();
let timer = null;

function poll() {
  for (const request of native("poll").requests) servers.get(request.server)?.receive(request);
}

class Server {
  listeners = {};
  maxConnections = 8;

  constructor(handler) {
    this.handler = handler;
  }

  // The native server applies its own time limits.
  setTimeout() {}

  once(name, listener) {
    this.listeners[name] = listener;
  }

  listen(port, host, ready) {
    try {
      this.id = native("listen", { host, port, connections: this.maxConnections }).id;
    } catch (error) {
      setTimeout(() => this.listeners.error?.(error), 0);
      return;
    }
    servers.set(this.id, this);
    timer ||= setInterval(poll, POLL_MS);
    setTimeout(ready, 0);
  }

  close() {
    if (!servers.delete(this.id)) return;
    native("close", { id: this.id });
    if (servers.size) return;
    clearInterval(timer);
    timer = null;
  }

  receive({ id, method, url, headers, body }) {
    const events = {};
    let status = 200;
    let sent = {};
    this.handler(
      {
        method,
        url,
        headers,
        resume() {},
        on(name, listener) {
          events[name] = listener;
        }
      },
      {
        writeHead(code, values = {}) {
          status = code;
          sent = values;
        },
        end(content = "") {
          native("respond", {
            id,
            status,
            headers: sent,
            body: Buffer.from(content).toString("base64")
          });
        }
      }
    );
    if (body) events.data?.(Buffer.from(body, "base64"));
    events.end?.();
  }
}

export function createServer(handler) {
  return new Server(handler);
}
