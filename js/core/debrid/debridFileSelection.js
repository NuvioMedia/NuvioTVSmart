const VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mkv",
  ".webm",
  ".avi",
  ".mov",
  ".m4v",
  ".ts",
  ".m2ts",
  ".wmv",
  ".flv"
]);

export function hasDebridVideoExtension(value) {
  const name = String(value || "")
    .trim()
    .toLowerCase();
  return Array.from(VIDEO_EXTENSIONS).some((extension) => name.endsWith(extension));
}

function displayName(file = {}) {
  return (
    String(
      file.name ||
        file.short_name ||
        file.shortName ||
        file.path ||
        file.absolute_path ||
        file.absolutePath ||
        ""
    )
      .split(/[\\/]/)
      .filter(Boolean)
      .pop() || ""
  );
}

// Port of Android's DebridFileSelection: the file hint must match exactly (case, then ampersand
// variants), then as an extensionless release name, then by episode. A hint or episode that matches
// nothing returns no file, so the player reports a stale link instead of playing the wrong video.
function filePath(file = {}, kind = "") {
  const candidates =
    kind === "torbox"
      ? [file.name, file.absolute_path, file.absolutePath, file.short_name, file.shortName]
      : [
          file.path,
          file.name,
          file.absolute_path,
          file.absolutePath,
          file.short_name,
          file.shortName
        ];
  return String(candidates.find((value) => String(value || "").trim()) || "");
}

function normalizedPath(value) {
  return String(value || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\//, "");
}

function basename(value) {
  return value.slice(value.lastIndexOf("/") + 1);
}

function sameText(left, right, ignoreCase) {
  return ignoreCase ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function endsWithText(value, suffix, ignoreCase) {
  return ignoreCase ? value.toLowerCase().endsWith(suffix.toLowerCase()) : value.endsWith(suffix);
}

function normalizeAmpersandConjunction(value) {
  return value.split(" & ").join(" and ");
}

function removeVideoExtension(value) {
  const lower = value.toLowerCase();
  const extension = Array.from(VIDEO_EXTENSIONS).find((ext) => lower.endsWith(ext));
  return extension ? value.slice(0, -extension.length) : value;
}

function matchingFiles(files, name, pathOf) {
  const byPath = (target) => {
    for (const ignoreCase of [false, true]) {
      const matches = files.filter((file) => {
        const path = target.normalize(normalizedPath(pathOf(file)));
        return (
          sameText(path, target.name, ignoreCase) ||
          (target.name.includes("/") && endsWithText(path, `/${target.name}`, ignoreCase))
        );
      });
      if (matches.length) return matches;
    }
    const base = basename(target.name);
    for (const ignoreCase of [false, true]) {
      const matches = files.filter((file) =>
        sameText(target.normalize(basename(normalizedPath(pathOf(file)))), base, ignoreCase)
      );
      if (matches.length) return matches;
    }
    return [];
  };
  const exact = byPath({ name, normalize: (value) => value });
  if (exact.length) return exact;
  return byPath({
    name: normalizeAmpersandConjunction(name),
    normalize: normalizeAmpersandConjunction
  });
}

function matchingReleaseName(files, name, pathOf) {
  for (const normalize of [(value) => value, normalizeAmpersandConjunction]) {
    const release = normalize(name);
    for (const ignoreCase of [false, true]) {
      const matches = files.filter((file) => {
        const path = normalize(removeVideoExtension(normalizedPath(pathOf(file))));
        return release.includes("/")
          ? sameText(path, release, ignoreCase) || endsWithText(path, `/${release}`, ignoreCase)
          : sameText(basename(path), release, ignoreCase);
      });
      if (matches.length) return matches;
    }
  }
  return [];
}

function buildEpisodePattern(season, episode) {
  const seasonNumber = Number(season);
  const episodeNumber = Number(episode);
  if (
    season == null ||
    episode == null ||
    !Number.isFinite(seasonNumber) ||
    !Number.isFinite(episodeNumber)
  ) {
    return null;
  }
  return new RegExp(
    `(?:^|[^a-z0-9])(?:s0*${seasonNumber}e0*${episodeNumber}|0*${seasonNumber}x0*${episodeNumber})(?![0-9])`,
    "i"
  );
}

function isPlayableVideo(file = {}, kind = "") {
  const name = displayName(file);
  if (kind === "premiumize") {
    return Boolean(file.link) && hasDebridVideoExtension(name);
  }
  if (kind === "realdebrid") {
    return hasDebridVideoExtension(name);
  }
  const mime = String(file.mimetype || file.mimeType || file.mime_type || "").toLowerCase();
  return mime.startsWith("video/") || hasDebridVideoExtension(name);
}

function fileSize(file = {}) {
  return Number(file.size ?? file.bytes ?? 0) || 0;
}

export function selectDebridFile(
  files = [],
  resolve = {},
  { season = null, episode = null, kind = "" } = {}
) {
  const list = Array.isArray(files) ? files : [];
  const playable = list.filter((file) => isPlayableVideo(file, kind));
  if (!playable.length) {
    return null;
  }
  const pathOf = (file) => filePath(file, kind);
  const single = (matches) => (matches.length === 1 ? matches[0] : null);

  const names = [resolve.filename, resolve.stream?.raw?.filename]
    .map(normalizedPath)
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index);
  for (const name of names) {
    const matches = matchingFiles(playable, name, pathOf);
    if (matches.length) return single(matches);
  }
  // Some addons send the release or folder name without an extension; tried only after every strict match.
  for (const name of names) {
    const matches = matchingReleaseName(playable, name, pathOf);
    if (matches.length) return single(matches);
  }

  const episodePattern = buildEpisodePattern(season ?? resolve.season, episode ?? resolve.episode);
  if (episodePattern) {
    const matches = playable.filter((file) =>
      episodePattern.test(basename(normalizedPath(pathOf(file))))
    );
    if (matches.length) return single(matches);
  }

  if (episodePattern) {
    return null;
  }
  // Providers rename files, so a missed hint cannot make a lone video ambiguous.
  if (names.length) {
    return single(playable);
  }

  if (resolve.fileIdx != null) {
    const byIndex = list[Number(resolve.fileIdx)];
    return byIndex && isPlayableVideo(byIndex, kind) ? byIndex : null;
  }

  return playable.reduce(
    (best, file) => (fileSize(file) > fileSize(best) ? file : best),
    playable[0]
  );
}

export function getDebridFileDisplayName(file = {}) {
  return displayName(file);
}

export function getDebridFileSize(file = {}) {
  return fileSize(file);
}
