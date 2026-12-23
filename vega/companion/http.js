// The part of Node's http client that the subtitle reader uses, over the
// shell's XMLHttpRequest. Redirects are followed by the platform.
import { Buffer } from "buffer";

export { createServer } from "./httpServer.js";

let sessionHeaders = {};

export function setRequestHeaders(headers) {
  sessionHeaders = headers || {};
}

export class Agent {}

export function request(options, onResponse) {
  const xhr = new XMLHttpRequest();
  const listeners = {};
  const emit = (name, value) => listeners[name]?.(value);
  const port = options.port ? `:${options.port}` : "";
  xhr.open(options.method, `${options.protocol}//${options.hostname}${port}${options.path}`);
  xhr.responseType = "arraybuffer";
  const headers = { ...options.headers, ...sessionHeaders };
  for (const name of Object.keys(headers)) xhr.setRequestHeader(name, headers[name]);

  let answered = false;
  const answer = (body) => {
    if (answered) return;
    answered = true;
    const events = {};
    const response = {
      statusCode: xhr.status,
      headers: {
        "content-range": xhr.getResponseHeader("content-range"),
        "content-length": xhr.getResponseHeader("content-length")
      },
      resume() {},
      on(name, listener) {
        events[name] = listener;
      },
      once(name, listener) {
        events[name] = listener;
      }
    };
    onResponse(response);
    if (body) events.data?.(Buffer.from(body));
    events.end?.();
  };
  xhr.onreadystatechange = () => {
    const { readyState, status } = xhr;
    // Vega also reports the headers of every redirect it follows.
    if (readyState !== 2 || status === 206 || (status >= 300 && status < 400)) return;
    // Anything but a partial answer would download the whole film.
    answer(null);
    xhr.abort();
  };
  xhr.onload = () => answer(xhr.response);
  xhr.onerror = () => emit("error", new Error("Network request failed"));
  xhr.ontimeout = () => emit("timeout");
  return {
    on(name, listener) {
      listeners[name] = listener;
    },
    setTimeout(milliseconds, listener) {
      xhr.timeout = milliseconds;
      listeners.timeout = listener;
    },
    end() {
      xhr.send();
    },
    abort() {
      xhr.abort();
    }
  };
}
