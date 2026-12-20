// Match only the same profile and exact source after an OS restart.
// Do not persist the URL or its authorization parameters.
export function resumeId(url) {
  let profile;
  try {
    profile = globalThis.localStorage.getItem("activeProfileId");
  } catch {
    return "";
  }
  const text = [profile, url].join("\n");
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
