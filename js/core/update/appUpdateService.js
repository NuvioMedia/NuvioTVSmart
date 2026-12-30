import { withRequestTimeout } from "../network/requestTimeout.js";

const LATEST_RELEASE_URL = "https://api.github.com/repos/NuvioMedia/NuvioTVSmart/releases/latest";
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_RETRY_DELAY_MS = 2000;
const DEFAULT_MAX_ATTEMPTS = 2;

export function normalizeAppVersion(raw) {
  return String(raw || "")
    .trim()
    .replace(/^[vV]/, "");
}

export function parseAppVersionParts(raw) {
  const normalized = normalizeAppVersion(raw);
  if (!normalized) {
    return null;
  }

  const parts = normalized
    .split(/[.\-_]/)
    .filter(Boolean)
    .map((token) => {
      const match = String(token).match(/^\d+/);
      return match ? Number.parseInt(match[0], 10) : null;
    })
    .filter((part) => Number.isFinite(part));

  return parts.length > 0 ? parts : null;
}

export function isRemoteAppVersionNewer(remote, local) {
  const remoteParts = parseAppVersionParts(remote);
  const localParts = parseAppVersionParts(local);

  if (!remoteParts || !localParts) {
    const normalizedRemote = normalizeAppVersion(remote);
    const normalizedLocal = normalizeAppVersion(local);
    return Boolean(normalizedRemote && normalizedLocal && normalizedRemote !== normalizedLocal);
  }

  const length = Math.max(remoteParts.length, localParts.length);
  for (let index = 0; index < length; index += 1) {
    const remotePart = remoteParts[index] || 0;
    const localPart = localParts[index] || 0;
    if (remotePart !== localPart) {
      return remotePart > localPart;
    }
  }
  return false;
}

function releaseTag(release) {
  return String(release?.tag_name || release?.name || "").trim();
}

// The release's webOS package, only when GitHub lists a checksum for it. Full HD
// and HD sets draw apps on a 1280x720 plane and need the package declaring it.
export function parseWebosPackage(release, tag) {
  // Keep the installed package variant even when the viewport is resized.
  const resolution = globalThis.__NUVIO_WEBOS_RESOLUTION__;
  const use720 = resolution
    ? resolution === "1280x720"
    : Boolean(globalThis.__NUVIO_WEBOS_UI_PLANE__);
  return findWebosPackage(release, tag, use720 ? "NuvioTV-webOS-FullHD-" : "NuvioTV-webOS-");
}

function findWebosPackage(release, tag, prefix) {
  const rawTag = String(tag || "").trim();
  const names = new Set([`${prefix}${normalizeAppVersion(tag)}.ipk`]);
  // Release tags are usually bare (1.5.4), but accept a v-prefixed tag too:
  // the release workflow names the asset from the tag as published.
  if (rawTag) {
    names.add(`${prefix}${rawTag}.ipk`);
  }
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const asset = assets.find((item) => names.has(item?.name));
  const url = String(asset?.browser_download_url || "");
  const digest = String(asset?.digest || "").match(/^sha256:([0-9a-f]{64})$/i);
  if (!digest || !/^https:\/\/github\.com\/NuvioMedia\//i.test(url)) {
    return null;
  }
  return { url, sha256: digest[1].toLowerCase() };
}

// The release's unsigned Tizen WGT: Tizen self-update reads its files with
// HTTP Range requests and checks each one against the update.json inside it.
export function parseTizenPackage(release, tag) {
  const names = new Set([
    `NuvioTV-Tizen-${normalizeAppVersion(tag)}.wgt`,
    `NuvioTV-Tizen-${String(tag || "").trim()}.wgt`
  ]);
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const asset = assets.find((item) => names.has(item?.name));
  if (!asset || !/^v?\d+\.\d+\.\d+$/i.test(tag)) return null;
  const base = "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/" + tag + "/";
  function verifiedAsset(item, limit) {
    const size = Number(item?.size);
    const digest = /^sha256:([a-f0-9]{64})$/i.exec(item?.digest || "");
    if (
      !digest ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      size > limit ||
      item.browser_download_url !== base + item.name
    )
      return null;
    return { url: item.browser_download_url, size, sha256: digest[1].toLowerCase() };
  }
  const wgt = verifiedAsset(asset, 64 * 1024 * 1024);
  if (!wgt) return null;
  const manifest = verifiedAsset(
    assets.find((item) => item.name === asset.name + ".json"),
    256 * 1024
  );
  return { ...wgt, manifest };
}

// The VIDAA package is installed only by Nuvio TV Installer. The app checks
// that the release asset is public before offering the update notice.
export function parseVidaaPackage(release, tag) {
  const rawTag = String(tag || "").trim();
  const version = normalizeAppVersion(rawTag);
  if (!/^\d+\.\d+\.\d+$/.test(version)) return null;
  const names = new Set([`NuvioTV-VIDAA-${version}.zip`]);
  if (rawTag && rawTag !== version) names.add(`NuvioTV-VIDAA-${rawTag}.zip`);
  const base = "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/" + rawTag + "/";
  const asset = (Array.isArray(release?.assets) ? release.assets : []).find(
    (item) => names.has(item?.name) && item?.browser_download_url === base + item.name
  );
  if (!asset || asset.state !== "uploaded") return null;
  const size = Number(asset.size);
  const digest = /^sha256:([a-f0-9]{64})$/i.exec(asset.digest || "");
  if (!digest || !Number.isSafeInteger(size) || size <= 0 || size > 256 * 1024 * 1024) return null;
  return { url: asset.browser_download_url, size, sha256: digest[1].toLowerCase() };
}

export function parseLatestRelease(release) {
  if (!release || release.draft || release.prerelease) {
    return null;
  }

  const tag = releaseTag(release);
  if (!tag) {
    return null;
  }

  return {
    tag,
    title: String(release.name || tag).trim() || tag,
    notes: String(release.body || "").trim(),
    releaseUrl: String(release.html_url || "").trim() || null,
    webosPackage: parseWebosPackage(release, tag),
    tizenPackage: parseTizenPackage(release, tag),
    vidaaPackage: parseVidaaPackage(release, tag)
  };
}

// Only advertise a sideload update once the matching device package is public.
export function hasVegaPackage(release) {
  const tag = releaseTag(release);
  if (!/^v?\d+\.\d+\.\d+$/.test(tag) || !Array.isArray(release.assets)) return false;
  const name = "NuvioTV-Vega-armv7-" + tag + ".vpkg";
  const url = "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/" + tag + "/" + name;
  return release.assets.some(
    (asset) =>
      asset?.name === name &&
      asset.browser_download_url === url &&
      asset.state === "uploaded" &&
      asset.size > 0 &&
      /^sha256:[a-f0-9]{64}$/i.test(asset.digest)
  );
}

export async function getLatestAppUpdate({
  currentVersion,
  platform = globalThis.__NUVIO_PLATFORM__,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch is unavailable");
  }
  return withRequestTimeout(
    async (signal) => {
      const response = await fetchImpl(LATEST_RELEASE_URL, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json"
        },
        cache: "no-store",
        ...(signal ? { signal } : {})
      });

      if (!response?.ok) {
        const error = new Error(`GitHub release check failed: HTTP ${response?.status || 0}`);
        error.status = Number(response?.status || 0);
        throw error;
      }

      const payload = await response.json();
      if (platform === "vega" && !hasVegaPackage(payload)) return null;
      const release = parseLatestRelease(payload);
      if (!release || !isRemoteAppVersionNewer(release.tag, currentVersion)) {
        return null;
      }
      // The release workflow uploads the packages a few minutes after publishing,
      // and both self-update and Nuvio TV Installer need them.
      if (platform === "tizen" && !release.tizenPackage) return null;
      if (platform === "webos" && !release.webosPackage) return null;
      if (platform === "vidaa" && !release.vidaaPackage) return null;
      if (platform === "vega") {
        release.vegaPackage = globalThis.__NUVIO_VEGA_UPDATE__?.packageFor(payload) || null;
        release.assetSizeBytes = release.vegaPackage?.size || 0;
      }
      return release;
    },
    Math.max(1, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)
  );
}

function isRetryableUpdateCheckError(error) {
  const status = Number(error?.status || 0);
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

export async function getLatestAppUpdateWithRetry({
  currentVersion,
  platform = globalThis.__NUVIO_PLATFORM__,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS
} = {}) {
  const attempts = Math.max(1, Number(maxAttempts) || DEFAULT_MAX_ATTEMPTS);
  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await getLatestAppUpdate({ currentVersion, platform, fetchImpl, timeoutMs });
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isRetryableUpdateCheckError(error)) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(retryDelayMs) || 0)));
    }
  }

  throw lastError || new Error("App update check failed");
}
