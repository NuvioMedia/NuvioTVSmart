// The shell hands over its native module (vega/src/App.tsx). Operations are those
// of vega/engine/local.
let bridge = null;

export function setNativeBridge(call) {
  bridge = call;
}

export function native(operation, data = {}) {
  if (!bridge) throw new Error("Native services unavailable");
  const answer = JSON.parse(bridge(operation, JSON.stringify(data)));
  if (answer.error) throw Object.assign(new Error(answer.error), { code: answer.code });
  return answer;
}
