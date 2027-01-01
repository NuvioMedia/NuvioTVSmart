const MAX_RENEWAL_LEAD_MS = 30000;
const RENEWAL_ATTEMPTS = 3;
const RENEWAL_RETRY_DELAY_MS = 2000;
const HTTP_GONE = 410;

function absoluteUrl(reference, base) {
  try {
    const url = new URL(reference, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch (_) {
    return null;
  }
}

/** The addresses of an HLS playlist, and its text without them. */
export function parseHlsPlaylist(text, baseUrl) {
  const lines = String(text || "").split(/\r?\n/);
  const isMaster = lines.some((line) => line.startsWith("#EXT-X-STREAM-INF"));
  const addresses = [];
  const layout = [];
  lines.forEach((rawLine) => {
    const line = rawLine.trim();
    // A comment can differ between two copies of the same playlist.
    if (!line || (line.startsWith("#") && !line.startsWith("#EXT"))) return;
    const uri = line.startsWith("#EXT") ? /[:,]URI="([^"]+)"/.exec(line) : null;
    const reference = line.startsWith("#EXT") ? uri?.[1] : line;
    const url = reference ? absoluteUrl(reference, baseUrl) : null;
    if (!url) {
      layout.push(line);
      return;
    }
    layout.push(line.replace(reference, ""));
    addresses.push(url);
  });
  return {
    addresses,
    layout: layout.join("\n"),
    isLive: !isMaster && !lines.some((line) => line.startsWith("#EXT-X-ENDLIST"))
  };
}

/**
 * Keeps an HLS stream whose link expires playing: hls.js goes on with the addresses it read
 * first, and each request goes to the same place under the link valid at that moment.
 *
 * Playlist 0 is the link itself; playlist n is what the nth address of the master points to.
 */
export class ExpiringHlsSession {
  /**
   * @param link the registered link (see expiringLinks.js)
   * @param url what the player opens for it, for example a local proxy address
   * @param resolveUrl gives that address for a renewed link
   * @param fetchPlaylist resolves to `{ url, text }`, or null when the request failed
   */
  constructor({ link, url, resolveUrl, fetchPlaylist, now = Date.now, delay = null }) {
    this.now = now;
    this.delay = delay || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.resolveUrl = resolveUrl;
    this.fetchPlaylist = fetchPlaylist;
    this.links = { link, url: absoluteUrl(url), playlists: new Map() };
    this.places = new Map([[this.links.url, { playlist: null, index: 0, links: this.links }]]);
    this.layouts = new Map();
    this.renewal = null;
  }

  /** Where to request `requestedUrl` now: a string, or a promise that gives null when it cannot be renewed. */
  addressOf(requestedUrl) {
    const place = this.places.get(absoluteUrl(requestedUrl));
    if (!place) return requestedUrl;
    const { link } = this.links;
    const lead = Math.min(MAX_RENEWAL_LEAD_MS, (link.expiresAtMs - link.obtainedAtMs) / 3);
    if (this.now() >= link.expiresAtMs - lead) {
      const renewal = this.renew();
      // Renewed ahead of time in the background; waited for only once expired.
      if (this.now() >= link.expiresAtMs) {
        return renewal.then((renewed) => (renewed ? this.locate(place) : null));
      }
    }
    return place.links === this.links ? requestedUrl : this.locate(place);
  }

  async locate(place) {
    if (place.playlist === null) return this.links.url;
    const playlist = await this.loadPlaylist(this.links, place.playlist);
    return playlist?.addresses[place.index] || null;
  }

  /** Takes note of the addresses in a playlist hls.js has just read. */
  learn(requestedUrl, text, responseUrl) {
    const place = this.places.get(absoluteUrl(requestedUrl));
    if (!place) return;
    const id = place.playlist === null ? 0 : place.index + 1;
    const playlist = parseHlsPlaylist(text, responseUrl);
    // The addresses of a live playlist are as fresh as the playlist, which is read again and again.
    if (playlist.isLive) return;
    if (!this.layouts.has(id)) this.layouts.set(id, playlist.layout);
    playlist.addresses.forEach((url, index) => {
      this.places.set(url, { playlist: id, index, links: this.links });
    });
  }

  renew() {
    if (!this.renewal) {
      this.renewal = this.fetchNewLinks(this.links.link).then((links) => {
        this.renewal = null;
        if (links) this.links = links;
        return Boolean(links);
      });
    }
    return this.renewal;
  }

  async fetchNewLinks(link) {
    for (let attempt = 0; attempt < RENEWAL_ATTEMPTS; attempt += 1) {
      if (attempt > 0) await this.delay(RENEWAL_RETRY_DELAY_MS);
      try {
        const renewed = await link.renew();
        if (renewed && renewed.expiresAtMs > this.now()) {
          const links = {
            link: renewed,
            url: absoluteUrl(await this.resolveUrl(renewed.url)),
            playlists: new Map()
          };
          if (await this.loadPlaylist(links, 0)) return links;
        }
      } catch (error) {
        console.warn("Could not renew the stream link", error);
      }
    }
    return null;
  }

  loadPlaylist(links, id) {
    if (!links.playlists.has(id)) {
      const loading = this.readPlaylist(links, id).catch(() => null);
      links.playlists.set(id, loading);
      loading.then((playlist) => {
        if (!playlist) links.playlists.delete(id);
      });
    }
    return links.playlists.get(id);
  }

  async readPlaylist(links, id) {
    const url = id === 0 ? links.url : (await this.loadPlaylist(links, 0))?.addresses[id - 1];
    const answer = url ? await this.fetchPlaylist(url) : null;
    if (!/^\s*#EXTM3U(?:\s|$)/.test(answer?.text || "")) return null;
    const playlist = parseHlsPlaylist(answer.text, answer.url || url);
    // Addresses are matched by their place, so a renewed playlist has to be the same one.
    const known = this.layouts.get(id);
    return known === undefined || known === playlist.layout ? playlist : null;
  }
}

/** An hls.js loader that sends every request where `session` says. */
export function createExpiringHlsLoader(BaseLoader, session) {
  return class ExpiringHlsLoader extends BaseLoader {
    load(context, config, callbacks) {
      const requestedUrl = context.url;
      const start = (url) => {
        context.url = url;
        super.load(context, config, {
          ...callbacks,
          onSuccess: (response, stats, loaderContext, details) => {
            if (typeof response?.data === "string" && response.data.includes("#EXTM3U")) {
              session.learn(requestedUrl, response.data, response.url || url);
            }
            callbacks.onSuccess(response, stats, loaderContext, details);
          }
        });
      };
      const address = session.addressOf(requestedUrl);
      if (typeof address === "string") {
        start(address);
        return;
      }
      const request = {};
      this.waitingRequest = request;
      this.context = context;
      address
        .catch(() => null)
        .then((url) => {
          if (this.waitingRequest !== request) return;
          this.waitingRequest = null;
          if (url) start(url);
          else
            callbacks.onError(
              { code: HTTP_GONE, text: "The stream link has expired" },
              context,
              null,
              this.stats
            );
        });
    }

    abort() {
      this.waitingRequest = null;
      super.abort();
    }

    destroy() {
      this.waitingRequest = null;
      super.destroy();
    }
  };
}
