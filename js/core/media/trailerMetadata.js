// Android MetadataFieldMappers.mapTrailers: meta.trailerStreams (and
// meta.trailers) are Stream Objects. A YouTube id keeps the trailer list,
// a direct http(s) url plays without YouTube. Legacy trailer entries take the
// name of the matching trailer stream.
function resolveYoutubeId(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return "";
  }
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) {
    return raw;
  }
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtube\.com\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{11})/i,
    /(?:youtube\.com\/shorts\/)([A-Za-z0-9_-]{11})/i
  ];
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }
  return "";
}

function isHttpUrl(value) {
  return /^https?:\/\/\S+$/i.test(String(value || "").trim());
}

function clean(value) {
  return String(value ?? "").trim();
}

function entryName(source = {}) {
  return clean(source.name) || clean(source.title) || clean(source.description);
}

// A description that already serves as the name is not repeated below it.
function distinctDescription(description, name) {
  return description && description !== name ? description : "";
}

export function collectTrailerEntries(meta = {}) {
  const streamsByYtId = new Map();
  const streams = Array.isArray(meta?.trailerStreams) ? meta.trailerStreams : [];
  streams.forEach((stream) => {
    const ytId = resolveYoutubeId(stream?.ytId || stream?.source || stream?.url);
    if (!ytId) {
      return;
    }
    const known = streamsByYtId.get(ytId) || {};
    streamsByYtId.set(ytId, {
      name: known.name || entryName(stream),
      description: known.description || clean(stream?.description),
      thumbnail: known.thumbnail || clean(stream?.thumbnail) || null
    });
  });

  const entries = [];
  const seenYtIds = new Set();
  const seenUrls = new Set();
  const push = (raw) => {
    const source = raw && typeof raw === "object" ? raw : { ytId: raw };
    const ytId = resolveYoutubeId(
      source.ytId ||
        source.youtubeId ||
        source.source ||
        (isHttpUrl(source.url) ? source.url : "") ||
        source.link ||
        ""
    );
    if (ytId) {
      if (seenYtIds.has(ytId)) {
        return;
      }
      seenYtIds.add(ytId);
      const fallback = streamsByYtId.get(ytId) || {};
      const name = entryName(source) || fallback.name || "";
      entries.push({
        ytId,
        url: "",
        name,
        description: distinctDescription(clean(source.description) || fallback.description, name),
        type: clean(source.type),
        lang: clean(source.lang || source.language),
        thumbnail: clean(source.thumbnail) || fallback.thumbnail || null
      });
      return;
    }
    const url = clean(source.url);
    if (!isHttpUrl(url) || seenUrls.has(url)) {
      return;
    }
    seenUrls.add(url);
    entries.push({
      ytId: "",
      url,
      name: entryName(source),
      description: distinctDescription(clean(source.description), entryName(source)),
      type: clean(source.type),
      lang: clean(source.lang || source.language),
      thumbnail: clean(source.thumbnail) || null
    });
  };

  (Array.isArray(meta?.trailers) ? meta.trailers : []).forEach(push);
  streams.forEach(push);
  (Array.isArray(meta?.trailerYtIds) ? meta.trailerYtIds : []).forEach((ytId) =>
    push({ ytId, name: "Trailer" })
  );
  return entries;
}
