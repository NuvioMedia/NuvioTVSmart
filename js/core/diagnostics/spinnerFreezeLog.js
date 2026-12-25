// Test build for #2462: records what runs while the buffering spinner is stuck.
// Lines go to Settings > Console debug through console.warn.
const SLOW_CALL_MS = 100;
const PAGE_CHECK_MS = 100;
const PAGE_BLOCK_MS = 400;
const LISTENER_EVENTS = ["onbufferingstart", "onbufferingcomplete", "onerror"];
const wrapped = new WeakMap();
let watching = false;

export function logSpinner(text) {
  console.warn(`[2462] ${text}`);
}

export function watchPageBlocks() {
  if (watching) return;
  watching = true;
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    const blocked = now - last - PAGE_CHECK_MS;
    last = now;
    if (blocked >= PAGE_BLOCK_MS) logSpinner(`page blocked ${blocked} ms`);
  }, PAGE_CHECK_MS);
  // Node only: do not keep test processes alive.
  timer?.unref?.();
}

function wrapListener(listener) {
  const copy = { ...listener };
  LISTENER_EVENTS.forEach((name) => {
    const handler = listener[name];
    if (typeof handler !== "function") return;
    copy[name] = (...args) => {
      logSpinner(`event ${name}`);
      return handler(...args);
    };
  });
  return copy;
}

export function timeAvPlayCalls(target) {
  const known = wrapped.get(target);
  if (known) return known;
  const methods = new Map();
  // An empty target: read-only native methods cannot be replaced through a proxy of the real object.
  const proxy = new Proxy(
    {},
    {
      has: (_, name) => name in target,
      get(_, name) {
        const value = target[name];
        if (typeof value !== "function" || typeof name !== "string") return value;
        if (methods.has(name)) return methods.get(name);
        const timed = (...args) => {
          const callArgs = name === "setListener" && args[0] ? [wrapListener(args[0])] : args;
          const startedAt = Date.now();
          if (name === "seekTo") logSpinner(`seekTo ${args[0]} start`);
          try {
            return value.apply(target, callArgs);
          } finally {
            const elapsed = Date.now() - startedAt;
            if (name === "seekTo" || elapsed >= SLOW_CALL_MS)
              logSpinner(`${name} took ${elapsed} ms`);
          }
        };
        methods.set(name, timed);
        return timed;
      }
    }
  );
  wrapped.set(target, proxy);
  return proxy;
}
