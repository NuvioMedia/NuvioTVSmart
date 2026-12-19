// Embedded subtitles are read in the native shell (vega/companion), with the
// same requests and answers as the webOS companion service.
const pending = new Map();
let sequence = 0;

export function requestVegaCompanionService({ method, parameters, timeoutMs = 60000 }) {
  globalThis.__NUVIO_VEGA_COMPANION_REPLY__ = (id, payload) => {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    clearTimeout(request.timer);
    if (payload.returnValue === false) request.reject(payload);
    else request.resolve({ serviceId: "vega", payload });
  };
  const id = `companion-${(sequence += 1)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject({ returnValue: false, errorCode: "TIMEOUT", errorText: "Subtitle request timed out" });
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    globalThis.ReactNativeWebView.postMessage(
      JSON.stringify({ type: "companion", id, method, parameters })
    );
  });
}
