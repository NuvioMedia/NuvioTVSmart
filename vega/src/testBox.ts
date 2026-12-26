import { NuvioEngine } from "nuvio-engine-vega";

// Test build: what happens on the device, kept on disk by the native module.
const call = (operation: string, data = "") => NuvioEngine.convertAudio(`box:${operation}`, data);
call("start");
call("line", "START");
setInterval(() => call("beat"), 250);

const previous = call("previous").trim();
export const lastSession = previous && !/ BACKGROUND$/.test(previous) ? previous : "";
export const traffic = { bytes: 0 };
export function note(...parts: unknown[]) {
  const text = parts.join(" ");
  call("line", text);
  console.warn("[vega test]", text);
}
