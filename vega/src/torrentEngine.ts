import { NuvioEngine } from "nuvio-engine-vega";

type Settings = { profile: number; upload: boolean; cacheBytes: number };
type EngineEvent = {
  type: number;
  requestId: number;
  torrentId: string;
  message: string;
  fileIndex: number;
  fileSize: number;
  streamId: string;
  url: string;
};
type Waiter = {
  done: number;
  matches: (event: EngineEvent) => boolean;
  resolve: (event: EngineEvent) => void;
  reject: (error: Error) => void;
};

// nuvio_engine_event_type
const METADATA_READY = 2;
const TORRENT_ERROR = 3;
const STREAM_PREPARED = 4;
const CACHE_RECLAIMED = 7;

const POLL_MS = 100;
const METADATA_TIMEOUT_MS = 90000;
const SUPERSEDED = "SUPERSEDED";

const waiters = new Set<Waiter>();
let running = "";
// Torrent the player asked for last.
let wanted = "";
// Stream being played. It goes on until the next one is ready.
let streamId = "";
let streamTorrent = "";
let timer: ReturnType<typeof setInterval> | undefined;

function call(answer: string) {
  const result = JSON.parse(answer);
  if (result.error) throw new Error(result.error);
  return result;
}

function drain() {
  for (let text = NuvioEngine.poll(); text; text = NuvioEngine.poll()) {
    const event: EngineEvent = JSON.parse(text);
    const waiter = [...waiters].find(
      (entry) => (event.type === entry.done || event.type === TORRENT_ERROR) && entry.matches(event)
    );
    if (waiter) {
      waiters.delete(waiter);
      if (event.type === waiter.done) waiter.resolve(event);
      else waiter.reject(new Error(event.message || "Torrent error"));
    } else if (event.type === STREAM_PREPARED) {
      // Ready after the player had moved on.
      NuvioEngine.stopStream(event.streamId);
    }
  }
}

function wait(done: number, matches: Waiter["matches"]) {
  return new Promise<EngineEvent>((resolve, reject) => {
    waiters.add({ done, matches, resolve, reject });
  });
}

function rejectWaiters(reason: string, done?: number) {
  for (const waiter of waiters) {
    if (done && waiter.done !== done) continue;
    waiters.delete(waiter);
    waiter.reject(new Error(reason));
  }
}

function ensureEngine(settings: Settings) {
  const key = JSON.stringify(settings);
  if (running === key) return;
  clearInterval(timer);
  rejectWaiters(SUPERSEDED);
  running = "";
  streamId = "";
  call(
    NuvioEngine.start(
      "/data/nuvio-engine",
      "/cache/nuvio-engine",
      "/pkg/assets/trackers-ca.pem",
      settings.profile,
      settings.upload,
      settings.cacheBytes
    )
  );
  running = key;
  timer = setInterval(drain, POLL_MS);
}

function cancelPending() {
  rejectWaiters(SUPERSEDED, METADATA_READY);
  rejectWaiters(SUPERSEDED, STREAM_PREPARED);
}

function stopStream() {
  if (streamId) NuvioEngine.stopStream(streamId);
  streamId = "";
}

const METHODS: Record<string, (parameters: any) => Promise<object>> = {
  async torrentOpen({ infoHash, magnet, settings }) {
    ensureEngine(settings);
    cancelPending();
    wanted = infoHash;
    // Adding a torrent pauses the others and resumes a known one, so it is asked
    // every time. The answer may carry the number of an earlier request.
    call(NuvioEngine.add(magnet));
    const timeout = setTimeout(() => {
      NuvioEngine.remove(infoHash);
      rejectWaiters("No peers answered for this torrent", METADATA_READY);
    }, METADATA_TIMEOUT_MS);
    try {
      await wait(METADATA_READY, (event) => event.torrentId === infoHash);
    } finally {
      clearTimeout(timeout);
    }
    return call(NuvioEngine.files(infoHash));
  },
  async torrentStream({ infoHash, fileIndex, filename }) {
    if (infoHash !== wanted) throw new Error(SUPERSEDED);
    const { requestId } = call(NuvioEngine.prepare(infoHash, fileIndex, filename || ""));
    const event = await wait(STREAM_PREPARED, (entry) => entry.requestId === requestId);
    stopStream();
    streamId = event.streamId;
    streamTorrent = infoHash;
    return { url: event.url, fileIndex: event.fileIndex, fileSize: event.fileSize };
  },
  // The player releases a torrent after it has already opened the next one.
  async torrentStop({ infoHash }) {
    if (infoHash === wanted) cancelPending();
    if (infoHash === streamTorrent) stopStream();
    return {};
  },
  async torrentStats() {
    return running ? { running: true, ...call(NuvioEngine.stats(streamId)) } : { running: false };
  },
  async torrentCacheClear({ settings }) {
    if (!running) ensureEngine(settings);
    const before = call(NuvioEngine.stats("")).cacheUsed;
    const { requestId } = call(NuvioEngine.reclaim(0));
    await wait(CACHE_RECLAIMED, (event) => event.requestId === requestId);
    return { reclaimedBytes: Math.max(0, before - call(NuvioEngine.stats("")).cacheUsed) };
  }
};

export const isTorrentRequest = (method: string) => Object.hasOwn(METHODS, method);

export async function handleTorrentRequest(method: string, parameters: any) {
  try {
    return { ...(await METHODS[method](parameters)), returnValue: true };
  } catch (error: any) {
    const errorText = String(error?.message);
    return {
      returnValue: false,
      errorCode: errorText === SUPERSEDED ? SUPERSEDED : "TORRENT_FAILED",
      errorText
    };
  }
}
