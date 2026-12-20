import JSZip from "jszip";

const MAX_SIZE = 12 * 1024 * 1024;
const REPO = "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/";
const VERSION = /^v?\d+\.\d+\.\d+$/;

export function packageFor(release, shell) {
  const tag = release?.tag_name;
  if (
    !/^[0-9a-f]{32}$/.test(shell) ||
    !VERSION.test(tag) ||
    release.draft ||
    release.prerelease ||
    !Array.isArray(release.assets)
  )
    return null;
  const name = "NuvioTV-Vega-UI-" + tag.replace(/^v/, "") + "-" + shell + ".zip";
  const url = REPO + tag + "/" + name;
  const asset = release.assets.find(
    (item) => item?.name === name && item.browser_download_url === url
  );
  if (
    !asset ||
    asset.state !== "uploaded" ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > MAX_SIZE ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest)
  )
    return null;
  return { tag, url, size: asset.size, digest: asset.digest };
}

export async function verifiedArchive(bytes, asset, shell) {
  if (!bytes || bytes.byteLength !== asset.size || bytes.byteLength > MAX_SIZE)
    throw Error("Incomplete Vega update");
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if ("sha256:" + Array.from(sum, (n) => n.toString(16).padStart(2, "0")).join("") !== asset.digest)
    throw Error("Vega update checksum mismatch");
  const zip = await JSZip.loadAsync(bytes);
  const manifest = JSON.parse(await zip.file("manifest.json").async("string"));
  if (
    manifest.shell !== shell ||
    manifest.version !== asset.tag.replace(/^v/, "") ||
    !["app.bundle.js", "chunks/player.js", "css/bundle.css", "res/i18n/en.js"].every((name) =>
      zip.file(name)
    )
  ) {
    throw Error("Use Nuvio TV Installer");
  }
  return zip;
}

// Two slots keep the last working package readable while a replacement is written.
export function slot(index, bytes) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("nuvio-vega-ui", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("packages");
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(Error("Update storage unavailable"));
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction("packages", bytes ? "readwrite" : "readonly");
        const store = tx.objectStore("packages");
        const request = bytes ? store.put(bytes, index) : store.get(index);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error || Error("Vega update storage failed"));
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}
