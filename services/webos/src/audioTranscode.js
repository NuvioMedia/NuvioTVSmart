var parseUrl = require("url").parse;
var fs = require("fs"),
  path = require("path"),
  crypto = require("crypto"),
  root = path.resolve(__dirname, "../runtime/dts"),
  t = require("./bitmapSubtitles").matroska,
  mkv = require("./audioTranscodeMatroska"),
  prepare = require("./audioTranscodeSource").prepare,
  openSource = require("./audioTranscodeSource").openSource,
  videoCues = require("./audioTranscodeSource").videoCues,
  cueAt = require("./audioTranscodeSource").cueAt,
  silentFrame = require("./audioTranscodeSilence").silentFrame,
  prepareCompatible = require("./audioTranscodeSource").prepareCompatible,
  createUnits = require("./audioTranscodeUnits").createUnits,
  planPrepare = require("./audioTranscodeUnits").planPrepare,
  createReadAhead = require("./audioTranscodeUnits").createReadAhead,
  createSourceRequest = require("./audioTranscodeUnits").createSourceRequest,
  withRetry = require("./audioTranscodeUnits").withRetry,
  patches = require("./audioTranscodePatches"),
  reconcileDtsClock = require("./audioTranscodeClock").reconcileDtsClock;
const BUFFER_BUDGET = 24 * 1024 * 1024;
// Convert past the next cue so a Tizen seek has enough contiguous audio for
// AVPlay to finish seeking, without converting an unbounded sparse cue range.
const PREPARE_READ_AHEAD_MS = 15000;
const PREPARE_MAX_AHEAD_MS = 60000;
// The audio has ended after this many consecutive units without it that also
// span this much time, so trailing video does not make the worker scan the rest
// of the file. The count alone is not enough: at 100 Mb/s a unit is a Cluster of
// a fraction of a second, and two in a row can hold only video (#2103).
// shortcut: a longer audio gap is treated as the track end instead of a
// discontinuity; raise the limit if such tracks must fail conversion.
const EMPTY_INPUT_LIMIT = 2;
const EMPTY_INPUT_MS = 5000;
var source = null,
  meta = null,
  header = null,
  cues = [],
  units = null,
  sessionId = "",
  requestContext = null,
  mediaError = null,
  opening = null,
  creation = 0;
const waiters = new Set();
let sentBytes = 0;
// #2291 test build: milliseconds spent waiting at each step, for the stats HUD.
const spent = { source: 0, pace: 0, output: 0, frames: 0, player: 0, lag: 0, busy: 0, idle: 0 };
let lagAt = 0;
function measureLag() {
  if (lagAt) return;
  lagAt = Date.now();
  setInterval(() => {
    const now = Date.now();
    spent.lag += Math.max(0, now - lagAt - 50);
    lagAt = now;
  }, 50).unref();
}
async function timed(step, promise) {
  const from = Date.now();
  try {
    return await promise;
  } finally {
    spent[step] += Date.now() - from;
  }
}
let generation = 0,
  session = null,
  playhead = 0;
const wake = () => {
  for (const f of waiters) f();
  waiters.clear();
};
const wait = () =>
  new Promise((r) => {
    waiters.add(r);
    setTimeout(() => {
      waiters.delete(r);
      r();
    }, 250);
  });
// Reads a range from the RAM buffer of this service, or null (webOS only).
let readBuffered = () => null;
const requestFrom = (request, start, end, ctx, sequential) =>
  withRetry(
    ctx,
    () =>
      (request.resolvedUrl && readBuffered(request.resolvedUrl(), start, end, ctx, sequential)) ||
      request(start, end, 8 * 1024 * 1024, ctx)
  );
const fetchRange = (start, end, context, sequential) =>
  requestFrom(source.request, start, end, context || requestContext, sequential);
const sourceReader = (ctx) =>
  createReadAhead(
    (start, end) => fetchRange(start, end, ctx, true),
    meta.cuesOffset,
    // Tizen paces the conversion and serves prepared windows from small reads.
    source.ahead === null
  );
async function unitFor(s, index) {
  if (s.units.has(index)) return s.units.get(index);
  if (index === 0) return null;
  const previous = await unitFor(s, index - 1);
  if (!previous || previous.end >= meta.cuesOffset) return null;
  if (!s.unitLoads.has(index))
    s.unitLoads.set(
      index,
      units.at(previous.end, s.requestContext, s.readAhead.peek).then((unit) => {
        if (s.cancelled) throw Error("cancelled");
        s.units.set(index, unit);
        return unit;
      })
    );
  return s.unitLoads.get(index);
}
async function prepareUnit(s, index) {
  const unit = await unitFor(s, index);
  return unit && (index === 0 || unit.timeMs < s.prepareUntilMs) ? unit : null;
}
function contextBytes(s) {
  let total = 0;
  for (const c of s.contexts.values()) total += c.bytes;
  return total;
}
function cacheBytes(s) {
  let total = 0;
  for (const entry of s.cache.values()) total += patches.entryBytes(entry);
  return total;
}
// Units prepared ahead of a Tizen seek stay cached until the seek settles.
// A media response streaming the prepared window protects the units it has
// not served yet so the worker cannot evict data AVPlay is still reading.
function evict(s) {
  for (const key of s.cache.keys()) {
    const entry = s.cache.get(key);
    if (!patches.evictable(entry, key, s.pinned, s.preparedProtectFrom)) continue;
    // Converted before the player opened the file: without these units the conversion,
    // and what was read ahead for it, would start again (#2291).
    if (key > s.reading) continue;
    s.cache.delete(key);
    if (entry && entry.prepared && s.units) s.units.delete(key);
    return true;
  }
  return false;
}
// Compact prepared units are small and may all remain cached for playback;
// only full converted buffers are limited to two entries as before.
function pruneCache(s) {
  let full = 0;
  for (const entry of s.cache.values()) if (!entry.prepared) full++;
  while (full > 2) {
    let removed = false;
    for (const pair of s.cache) {
      if (!pair[1].prepared && !s.pinned.has(pair[0])) {
        s.cache.delete(pair[0]);
        full--;
        removed = true;
        break;
      }
    }
    if (!removed) break;
  }
}
async function context(s, index) {
  if (s.contexts.has(index)) return s.contexts.get(index);
  const unit = await unitFor(s, index);
  if (!unit) return null;
  if (s.contexts.has(index)) return s.contexts.get(index);
  const end = unit.end - 1;
  const bytes = unit.end - unit.start;
  while (contextBytes(s) + cacheBytes(s) + bytes > BUFFER_BUDGET) {
    if (evict(s)) continue;
    // An active prepared-window response frees its units as it serves them.
    // A unit read early for the worker waits until the current one is served.
    if (!Number.isFinite(s.preparedProtectFrom) && index <= s.index) throw Error("buffer-budget");
    await wait();
    if (s.cancelled) throw Error("cancelled");
    if (s.contexts.has(index)) return s.contexts.get(index);
  }
  const read = s.readAhead.covers(unit)
    ? s.readAhead.read(unit.start, end)
    : fetchRange(unit.start, end, s.requestContext).then((r) => r.buffer);
  const promise = read.then((buffer) =>
    mkv.parse(
      buffer,
      unit.start,
      s.trackNumber,
      source.format,
      source.sampleRate,
      source.spareTracks
    )
  );
  promise.bytes = bytes;
  s.contexts.set(index, promise);
  return promise;
}
// The player reads the start of the file before it moves to the position it was
// given. That audio is never heard: serve silence instead of starting the encoder
// there and again at the position. A player that keeps reading was not
// moving, and gets a conversion from there as usual.
const PROBE_BYTES = 8 * 1024 * 1024;
const PROBE_HOLD_MS = 1500;
async function writeProbe(pos, end, ctx, write, isClosed) {
  const head = source.head;
  while (pos < PROBE_BYTES && pos <= end && !isClosed()) {
    const unit = await units.at(pos, ctx);
    if (!unit || unit.timeMs >= source.startMs) break;
    const buffer = Buffer.alloc(unit.end - unit.start);
    const known = Math.max(0, head.copy(buffer, 0, Math.min(unit.start, head.length), unit.end));
    // What the head does not hold is left out as well: the player only counts it.
    mkv.silence(buffer, known, source.trackNumber, source.silentFrame);
    const stop = Math.min(end + 1, unit.end);
    await write(buffer.subarray(pos - unit.start, stop - unit.start));
    pos = stop;
  }
  // It needs a moment to move.
  const until = Date.now() + PROBE_HOLD_MS;
  while (pos <= end && !isClosed() && Date.now() < until) await wait();
  return pos;
}
function createGeneration(unit) {
  if (session) {
    session.cancelled = true;
    t.cancelRequestContext(session.requestContext);
    // The first generation reads through the connection the opening made.
    closeOpening(claimed);
  }
  // A new generation starts where the player reads. Tizen AVPlay blocks the
  // page while it seeks, so /control cannot report that position first.
  playhead = unit.timeMs / 1000;
  // Every seek starts a generation: a new connection each time added its
  // handshakes to the wait.
  const requests = t.createRangeRequestContext(source.agents);
  session = {
    requestContext: requests,
    readAhead: source.reader || sourceReader(requests),
    g: ++generation,
    index: 0,
    nextInput: 0,
    units: new Map([[0, unit]]),
    unitLoads: new Map(),
    contexts: new Map(),
    silent: new Set(),
    emptyInputs: 0,
    emptyMs: 0,
    startMs: unit.timeMs,
    emptyLimit: cues.length && unit.start === cues[0].start ? Infinity : EMPTY_INPUT_LIMIT,
    raw: [],
    rawCursor: 0,
    frames: [],
    previousFrame: null,
    partial: Buffer.alloc(0),
    frameIndex: 0,
    wanted: 0,
    anchor: null,
    cancelled: false,
    inputBytes: 0,
    outputBytes: 0,
    processed: 0,
    cache: new Map(),
    pinned: new Set(),
    seekReaders: 0,
    preparedProtectFrom: Infinity,
    reading: Infinity,
    error: null,
    conversions: new Map(),
    expectedPts: null,
    dtsAnchor: null,
    dtsSamples: 0,
    clockCorrections: 0,
    trackNumber: source.trackNumber
  };
  source.reader = null;
  wake();
  return session;
}
async function noteEmptyInput(s, index) {
  const unit = await unitFor(s, index);
  s.emptyInputs++;
  if (unit) s.emptyMs = unit.timeMs - (s.expectedPts === null ? s.startMs : s.expectedPts);
}
async function input(s) {
  while (!s.cancelled) {
    // A seek can only settle after AVPlay receives the bytes it is waiting
    // for. Keep the worker held unless a Range needs the next contiguous unit.
    if (s.seekHold && s.seekReaders === 0) {
      await wait();
      continue;
    }
    if (
      s.emptyInputs >= (s.anchor === null ? s.emptyLimit : EMPTY_INPUT_LIMIT) &&
      s.emptyMs >= EMPTY_INPUT_MS
    )
      return Buffer.alloc(0);
    if (s.raw.length) {
      // Each worker request is a synchronous round trip (on Tizen 5.0 through
      // the page thread), so hand over large chunks.
      const out = Buffer.alloc(262144);
      let used = 0;
      while (s.raw.length && used < 262144) {
        const b = s.raw[0],
          n = Math.min(262144 - used, b.length - s.rawCursor);
        b.copy(out, used, s.rawCursor, s.rawCursor + n);
        s.rawCursor += n;
        used += n;
        if (s.rawCursor === b.length) {
          s.raw.shift();
          s.rawCursor = 0;
        }
      }
      s.inputBytes += used;
      return out.subarray(0, used);
    }
    // Read ahead of the converted unit only while it still needs frames. The
    // worker returns audio in batches, so a unit that wants more input than the
    // lookahead holds would otherwise wait for output the worker cannot yet emit.
    // While preparing a Tizen seek keep one unit of lookahead free for the
    // worker to resume conversion after the seek settles.
    const lookahead = s.compact ? 1 : 2;
    if (s.nextInput > s.index + lookahead && !(s.wanted > s.frames.length)) {
      await timed("pace", wait());
      continue;
    }
    const inputIndex = s.nextInput++;
    if (s.silent.has(inputIndex)) {
      await noteEmptyInput(s, inputIndex);
      continue;
    }
    const ctx = await timed("source", context(s, inputIndex));
    if (s.cancelled) throw Error("cancelled");
    if (!ctx) return Buffer.alloc(0);
    if (ctx.first === null) {
      s.silent.add(inputIndex);
      await noteEmptyInput(s, inputIndex);
      // Looking further ahead must not use up the buffer: read it again later.
      if (s.emptyInputs > EMPTY_INPUT_LIMIT && inputIndex > s.index) s.contexts.delete(inputIndex);
      continue;
    }
    s.emptyInputs = 0;
    s.emptyMs = 0;
    if (source.format === "dts") {
      await reconcileDtsClock(s, inputIndex, ctx, (i) => context(s, i));
      wake();
    } else if (s.expectedPts !== null && Math.abs(ctx.first - s.expectedPts) > 25)
      throw Error("audio-discontinuity");
    s.expectedPts = ctx.last;
    if (s.anchor === null && source.format === "truehd") {
      const major = ctx.input.findIndex((b) => b.length >= 8 && b.readUInt32BE(4) === 0xf8726fba);
      if (major < 0) throw Error("truehd-sync");
      s.anchor = ctx.inputPts[major];
      s.raw = ctx.input.slice(major);
    } else {
      // The FLAC decoder reads a raw stream: each generation opens with its header.
      s.raw =
        s.anchor === null && source.codecPrivate
          ? [source.codecPrivate].concat(ctx.input)
          : ctx.input.slice();
      if (s.anchor === null) s.anchor = ctx.first;
    }
  }
  throw Error("cancelled");
}
// The last frames of a unit need audio of the next one to be encoded. For the unit
// the player waits for after a start or a seek, leave them to the next unit, which
// stores them with their own timestamps, instead of waiting for its download. A short
// unit without room for them passes them on, as they are, to the one after it.
// Tizen converts the whole window before it seeks, so it has nothing to gain.
const FIRST_UNIT_SPARE_FRAMES = 3;
function sparedFrames(ctx, unit) {
  const blocks = ctx.slots.filter((slot) => !slot.crc && !slot.drop).length;
  return source.format === "dts" &&
    source.ahead === null &&
    unit.end < meta.cuesOffset &&
    blocks >= FIRST_UNIT_SPARE_FRAMES * 8
    ? FIRST_UNIT_SPARE_FRAMES
    : 0;
}
async function buildConverted(s, index) {
  if (s.cache.has(index)) return s.cache.get(index);
  if (index !== s.index) throw Error("noncontiguous");
  const unit = await unitFor(s, index);
  if (!unit) throw Error("cluster-boundary");
  // Only Tizen asks for a lead; on webOS the conversion runs ahead freely, so a
  // seek back cannot leave the new generation waiting behind a far-ahead unit.
  // A seek being prepared explicitly needs its whole window before playhead
  // can move to the target, so it is not paced by the old position.
  while (
    !s.cancelled &&
    !s.compact &&
    source.ahead !== null &&
    unit.timeMs / 1000 > playhead + source.ahead
  )
    await wait();
  const ctx = await context(s, index);
  while (!s.cancelled) {
    if (s.error) throw Error(s.error);
    let out = ctx.b;
    if (ctx.first !== null) {
      if (source.format === "dts" && !ctx.clockReady) {
        await wait();
        continue;
      }
      if (s.anchor === null) {
        await wait();
        continue;
      }
      const spare = index === 0 ? sparedFrames(ctx, unit) : 0;
      let wanted = Math.max(0, Math.ceil((ctx.last - s.anchor - 0.5) / 32) - s.frameIndex - spare);
      // /output must keep accepting frames until this unit's demand is met.
      if (wanted * source.frameBytes > 8 * 1024 * 1024) throw Error("frame-budget");
      s.wanted = wanted;
      if (s.frames.length < wanted) {
        await wait();
        continue;
      }
      ctx.previousFrame = s.previousFrame;
      let passedOn = 0;
      const project = (parsed) =>
        mkv.project(
          parsed,
          s.frames.slice(0, wanted),
          s.anchor,
          s.frameIndex,
          source.frameBytes,
          source.format === "flac"
        );
      let converted;
      try {
        while (!converted) {
          try {
            converted = project(ctx);
          } catch (error) {
            if (error.message !== "slot-capacity" || !s.sparedFrames || !wanted) throw error;
            s.sparedFrames--;
            wanted--;
            passedOn++;
          }
        }
      } catch (error) {
        if (error.message !== "slot-capacity" || !source.lastResortTracks.length) throw error;
        // The DTS blocks around the TrueHD ones leave no piece large enough.
        const joined = mkv.parse(
          ctx.b,
          unit.start,
          s.trackNumber,
          source.format,
          source.sampleRate,
          source.lastResortTracks
        );
        joined.previousFrame = s.previousFrame;
        converted = project(joined);
      }
      if (converted.used !== wanted) throw Error("slot-capacity");
      s.previousFrame = s.frames.splice(0, converted.used).pop() || s.previousFrame;
      s.frameIndex += converted.used;
      s.sparedFrames = spare || passedOn;
      s.wanted = 0;
      out = converted.out;
    }
    if (ctx.first === null) s.silent.add(index);
    const stored = s.compact ? patches.compact(ctx, out) : out;
    s.cache.set(index, stored);
    pruneCache(s);
    s.contexts.delete(index);
    s.unitLoads.delete(index);
    if (index >= 4 && !s.pinned.has(index - 4) && !s.cache.has(index - 4))
      s.units.delete(index - 4);
    s.processed++;
    s.index++;
    if (s.compact) {
      const next = await prepareUnit(s, s.index);
      const next2 = next && (await prepareUnit(s, s.index + 1));
      // Stop before a unit that would not leave room for the worker to
      // load the next units and resume, or after the whole planned seek
      // window is converted.
      const nextBytes = next ? next.end - next.start : 0;
      // The unit after the planned window is bounded by the 8 MiB unit limit.
      const reserve =
        nextBytes +
        (next2 ? next2.end - next2.start : next ? Math.max(nextBytes, 8 * 1024 * 1024) : 0);
      if (!next || cacheBytes(s) + Math.max(contextBytes(s), reserve) > BUFFER_BUDGET)
        s.seekHold = true;
    }
    wake();
    return stored;
  }
  throw Error("cancelled");
}
function converted(s, index) {
  if (s.cache.has(index)) return Promise.resolve(s.cache.get(index));
  if (s.conversions.has(index)) return s.conversions.get(index);
  const cleanup = () => {
    s.conversions.delete(index);
  };
  const promise = buildConverted(s, index).then(
    (result) => {
      cleanup();
      return result;
    },
    (error) => {
      cleanup();
      throw error;
    }
  );
  s.conversions.set(index, promise);
  return promise;
}
function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
}
// Serve a unit prepared for a Tizen seek: the source bytes supply video and
// other tracks, the compact patch pool supplies the converted audio blocks.
async function writePreparedUnit(s, unit, entry, startPos, endPos, write, isClosed, reader) {
  const buffer = reader.covers(unit)
    ? await reader.read(unit.start, unit.end - 1)
    : (await fetchRange(unit.start, unit.end - 1, s.requestContext)).buffer;
  if (isClosed()) return;
  if (buffer.length < unit.end - unit.start) throw Error("source-range");
  const from = startPos - unit.start;
  const to = endPos - unit.start + 1;
  patches.apply(entry, buffer, from, to);
  let pos = from;
  while (pos < to && !isClosed()) {
    const stop = Math.min(to, pos + 262144);
    await write(buffer.subarray(pos, stop));
    pos = stop;
  }
}
async function handleRequest(req, res) {
  let operationSession = session;
  const operationContext = requestContext;
  cors(res);
  // url.parse: the Tizen 5.0 service runs Node 4.4.3, which has no URL class.
  const u = parseUrl(req.url, true);
  u.pathname = String(u.pathname || "").replace("/audio-transcode/" + sessionId, "");
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      });
      return res.end();
    }
    if (u.pathname === "/control") {
      const current = Number(u.query.time);
      if (Number.isFinite(current) && current >= 0) playhead = current;
      wake();
      res.setHeader("Content-Type", "application/json");
      return res.end(
        JSON.stringify(
          session
            ? {
                g: session.g,
                error: session.error,
                processed: session.processed,
                inputBytes: session.inputBytes,
                outputBytes: session.outputBytes,
                frames: session.frames.length,
                contexts: session.contexts.size,
                clockCorrections: session.clockCorrections
              }
            : { g: 0, mediaError: mediaError }
        )
      );
    }
    if (u.pathname === "/prepare") {
      // Tizen AVPlay blocks the page, and with it the worker's requests, until
      // a seek has data. Convert the contiguous cue range around the target
      // before the player seeks there; AVPlay may land on the cue at or before
      // the target or the next one, and reads ahead past both.
      const time = Number(u.query.time);
      if (!Number.isFinite(time) || time < 0) throw Error("prepare-time");
      const ctx = requestContext;
      const plan = planPrepare(cues, time * 1000, PREPARE_READ_AHEAD_MS, PREPARE_MAX_AHEAD_MS);
      const first = plan && (await units.at(plan.start, ctx));
      if (ctx.cancelled || requestContext !== ctx) throw Error("cancelled");
      if (!first) throw Error("prepare-units");
      const s = createGeneration(first);
      operationSession = s;
      s.prepareUntilMs = plan.untilMs;
      s.compact = true;
      for (let i = 0; !s.seekHold && (await prepareUnit(s, i)); i++) {
        s.pinned.add(i);
        await converted(s, i);
      }
      s.compact = false;
      s.seekHold = true;
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ g: s.g }));
    }
    if (u.pathname === "/release") {
      // The native seek settled or failed: prepared units may now be evicted
      // as the worker resumes conversion from the new playhead.
      const g = Number(u.query.g);
      const s = session;
      if (s && (!Number.isFinite(g) || !g || s.g === g)) {
        s.pinned.clear();
        s.seekHold = false;
        wake();
      }
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ ok: true }));
    }
    if (u.pathname === "/input") {
      const s = session;
      if (!s || s.g !== Number(u.query.g)) throw Error("cancelled");
      spent.busy += Number(u.query.busy) || 0;
      spent.idle += Number(u.query.idle) || 0;
      const b = await input(s);
      res.writeHead(b.length ? 200 : 204);
      return res.end(b);
    }
    if (u.pathname === "/output") {
      const s = session;
      if (!s || s.g !== Number(u.query.g)) throw Error("cancelled");
      let bytes = 0,
        parts = [];
      let ended = false;
      await new Promise((resolve, reject) => {
        const cleanup = () => {
          req.removeListener("data", onData);
          req.removeListener("end", onEnd);
          req.removeListener("error", onError);
          req.removeListener("close", onClose);
        };
        const onData = (b) => {
          bytes += b.length;
          if (bytes > 65536) {
            const limitError = new Error("Payload too large");
            cleanup();
            req.destroy();
            reject(limitError);
            return;
          }
          parts.push(b);
        };
        const onEnd = () => {
          ended = true;
          cleanup();
          resolve();
        };
        const onError = (error) => {
          cleanup();
          reject(error);
        };
        const onClose = () => {
          if (ended) return;
          cleanup();
          reject(new Error("cancelled"));
        };
        req.on("data", onData);
        req.on("end", onEnd);
        req.on("error", onError);
        req.on("close", onClose);
      });
      while (!s.cancelled && s.frames.length > Math.max(96, s.wanted))
        await timed("output", wait());
      if (s.cancelled) throw Error("cancelled");
      const b = Buffer.concat([s.partial].concat(parts));
      let p = 0;
      const frameBytes = source.frameBytes;
      while (p + frameBytes <= b.length) {
        if (b[p] !== 11 || b[p + 1] !== 119) throw Error("ac3-sync");
        s.frames.push(Buffer.from(b.subarray(p, p + frameBytes)));
        p += frameBytes;
      }
      s.partial = Buffer.from(b.subarray(p));
      s.outputBytes += bytes;
      wake();
      return res.end("ok");
    }
    if (u.pathname !== "/media.mkv") {
      res.writeHead(404);
      return res.end();
    }
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "bytes=0-");
    if (!r) throw Error("range");
    let pos = r[1] ? Number(r[1]) : meta.totalSize - Number(r[2]),
      end = r[1] && r[2] ? Number(r[2]) : meta.totalSize - 1;
    if (pos < 0 || pos > end || end >= meta.totalSize) throw Error("range");
    const start = pos;
    res.writeHead(206, {
      "Content-Type": "video/x-matroska",
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${pos}-${end}/${meta.totalSize}`,
      "Content-Length": end - pos + 1
    });
    if (req.method === "HEAD") return res.end();
    let closed = false,
      mediaSession = null;
    res.on("close", () => {
      closed = true;
      if (mediaSession && mediaSession.preparedProtectFrom !== Infinity) {
        mediaSession.preparedProtectFrom = Infinity;
        wake();
      }
    });
    const write = async (b) => {
      if (closed) return;
      sentBytes += b.length;
      if (!res.write(b))
        await new Promise((r) => {
          const done = () => {
            res.removeListener("drain", done);
            res.removeListener("close", done);
            r();
          };
          res.once("drain", done);
          res.once("close", done);
        });
    };
    if (pos < header.length) {
      let stop = Math.min(header.length, end + 1);
      await write(header.subarray(pos, stop));
      pos = stop;
    }
    if (source.passthrough) {
      // Only the header differs from the source: stream the rest unchanged,
      // fetching the next range while the player reads the current one.
      let next = pos <= end ? fetchRange(pos, Math.min(end, pos + 8388607)) : null;
      while (next && !closed) {
        const b = (await next).buffer;
        pos += b.length;
        next = pos <= end && b.length ? fetchRange(pos, Math.min(end, pos + 8388607)) : null;
        await write(b);
      }
      if (next) next.catch(() => {});
      return res.end();
    }
    if (pos >= meta.cuesOffset && source.cueBytes) {
      const from = pos - meta.cuesOffset;
      const cached = source.cueBytes.subarray(from, end - meta.cuesOffset + 1);
      await write(cached);
      pos += cached.length;
    }
    if (pos >= meta.cuesOffset) {
      while (pos <= end && !closed) {
        const stop = Math.min(end, pos + 1048575),
          b = (await fetchRange(pos, stop)).buffer;
        await write(b);
        pos += b.length;
      }
      return res.end();
    }
    if (source.startMs && session && !session.cancelled && pos < session.units.get(0)?.start) {
      const probed = session;
      pos = await writeProbe(pos, end, probed.requestContext, write, () => closed);
      // The player already reads elsewhere: this is a connection it left behind.
      if (session !== probed || !source || !source.startMs) return res.end();
    }
    if (closed || pos > end) return res.end();
    let s = session;
    let index = s
      ? (Array.from(s.units).find((pair) => pos >= pair[1].start && pos < pair[1].end)?.[0] ?? -1)
      : -1;
    if (!s || s.cancelled || index < 0 || (!s.cache.has(index) && s.index !== index)) {
      const ctx = requestContext,
        resolver = units;
      const unit = await resolver.at(pos, ctx);
      if (ctx.cancelled || requestContext !== ctx) throw Error("cancelled");
      // A prepared Tizen seek owns the session until the player reads it. Hold
      // other reads (AVPlay drops them when it seeks) instead of replacing it.
      const holdUntil = Date.now() + 20000;
      while (
        !closed &&
        session &&
        !session.cancelled &&
        session.pinned.size &&
        Date.now() < holdUntil
      )
        await wait();
      if (closed) return res.end();
      // Header discovery awaits I/O; another request may have created the same
      // generation meanwhile. Reuse it rather than cancelling its encoder.
      s = session;
      index = s
        ? (Array.from(s.units).find((pair) => pos >= pair[1].start && pos < pair[1].end)?.[0] ?? -1)
        : -1;
      if (!s || s.cancelled || index < 0 || (!s.cache.has(index) && s.index !== index)) {
        s = createGeneration(unit);
        index = 0;
      }
    }
    operationSession = s;
    mediaSession = s;
    let reader = null;
    while (pos <= end && !closed && pos < meta.cuesOffset) {
      const unit = s.units.get(index);
      const cached = s.cache.get(index);
      if (cached && cached.prepared) {
        if (!unit || pos < unit.start || pos >= unit.end) throw Error("offset");
        s.preparedProtectFrom = index;
        const unitEnd = Math.min(end, unit.end - 1);
        reader = reader || sourceReader(s.requestContext);
        await writePreparedUnit(s, unit, cached, pos, unitEnd, write, () => closed, reader);
        pos = unitEnd + 1;
        index++;
        s.preparedProtectFrom = index;
        wake();
        continue;
      }
      s.preparedProtectFrom = Infinity;
      if (s.reading < index) s.reading = index;
      let endSeekRead;
      if (
        source.format === "dts" &&
        source.ahead !== null &&
        s.seekHold &&
        !s.compact &&
        !s.cancelled &&
        !closed &&
        !cached &&
        index === s.index
      ) {
        s.seekReaders++;
        endSeekRead = () => {
          res.removeListener("close", endSeekRead);
          s.seekReaders--;
          endSeekRead = null;
          wake();
        };
        res.once("close", endSeekRead);
      }
      wake();
      let b;
      try {
        b = await timed("frames", converted(s, index));
      } finally {
        if (endSeekRead) endSeekRead();
      }
      if (closed) break;
      // The unit was converted for a seek still being prepared: only its audio is
      // kept, so serve it from the cache like the other prepared units (#2103).
      if (b.prepared) continue;
      const offset = pos - s.units.get(index).start;
      if (offset < 0 || offset > b.length) throw Error("offset");
      const len = Math.min(b.length - offset, end - pos + 1);
      // The player reached its position: from here on, a read before it is a seek.
      if (!s.cancelled) source.startMs = 0;
      await timed("player", write(b.subarray(offset, offset + len)));
      pos += len;
      index++;
    }
    if (pos <= end && !closed) {
      while (pos <= end && !closed) {
        const stop = Math.min(end, pos + 1048575),
          b = (await fetchRange(pos, stop)).buffer;
        await write(b);
        pos += b.length;
      }
    }
    res.end();
  } catch (e) {
    if (
      session &&
      session === operationSession &&
      !session.cancelled &&
      e.code !== "REQUEST_SUPERSEDED" &&
      !["cancelled", "noncontiguous"].includes(e.message)
    ) {
      session.error = e.message;
      wake();
    } else if (!session && operationContext && operationContext === requestContext)
      // No generation holds the error yet: keep the reason for /control.
      mediaError = e.message;
    // A read aborted because a newer generation replaced this one (Node 4
    // reports the abort as "socket hang up") is superseded, not a failure.
    const superseded =
      e.code === "REQUEST_SUPERSEDED" ||
      e.message === "cancelled" ||
      Boolean(operationSession && operationSession.cancelled);
    if (!res.headersSent) res.writeHead(superseded ? 409 : 500);
    // The page logs why a seek could not be prepared.
    res.end(u.pathname === "/prepare" ? JSON.stringify({ errorText: e.message }) : undefined);
  }
}

function stop(id) {
  if (id && id !== sessionId) return false;
  creation++;
  if (session) {
    session.cancelled = true;
    t.cancelRequestContext(session.requestContext);
  }
  session = null;
  if (requestContext) t.cancelRequestContext(requestContext);
  requestContext = null;
  mediaError = null;
  wake();
  closeOpening(claimed);
  if (source && source.agents) t.destroyRangeAgents(source.agents);
  source = null;
  meta = null;
  header = null;
  cues = [];
  units = null;
  sessionId = "";
  return true;
}
const OPENING_TTL_MS = 30000;
let claimed = null;
// Read a file that will probably need a conversion, and the part it opens at, while
// the page still finds out which of its tracks to convert. Without a URL, the page
// found that it needs none.
function open(url, startSeconds) {
  closeOpening(opening);
  opening = null;
  if (!url) return;
  const ctx = t.createRangeRequestContext();
  const entry = { url: url, at: Date.now(), context: ctx, result: null };
  entry.result = openSource(url, ctx)
    .then((opened) => {
      const startMs = Math.round(Number(startSeconds) * 1000);
      if (startMs > 0 && !ctx.cancelled) {
        const cue = cueAt(videoCues(opened.meta, opened.cueBytes), startMs);
        const read = (start, end) => requestFrom(opened.request, start, end, ctx, true);
        opened.reader = createReadAhead(read, opened.meta.cuesOffset, true);
        opened.readerStart = cue.start;
        opened.reader.prime(cue.start);
      }
      return opened;
    })
    .catch(() => null);
  opening = entry;
  // The page may never ask for this conversion.
  setTimeout(() => {
    if (opening !== entry) return;
    opening = null;
    closeOpening(entry);
  }, OPENING_TTL_MS).unref();
}
function closeOpening(entry) {
  if (!entry) return;
  if (claimed === entry) claimed = null;
  t.cancelRequestContext(entry.context);
}
function takeOpening(url) {
  const entry = opening;
  opening = null;
  if (entry && entry.url === url && Date.now() - entry.at < OPENING_TTL_MS) return entry;
  closeOpening(entry);
  return null;
}
async function createSession(options) {
  stop();
  const token = creation,
    ctx = t.createRangeRequestContext();
  requestContext = ctx;
  const early = options.compatible ? null : takeOpening(options.url);
  const opened = early && early.result;
  claimed = early;
  const deadline = setTimeout(() => {
    t.cancelRequestContext(ctx);
    closeOpening(early);
  }, 25000);
  let prepared;
  try {
    prepared = options.compatible
      ? await prepareCompatible(options.url, ctx)
      : await prepare(
          options.url,
          Number(options.trackNumber),
          Number(options.trackIndex),
          ctx,
          Boolean(options.hideIncompatible),
          opened
        );
  } catch (error) {
    closeOpening(early);
    throw error;
  } finally {
    clearTimeout(deadline);
  }
  if (token !== creation || ctx.cancelled) {
    closeOpening(early);
    throw Error("cancelled");
  }
  if (prepared.convert) return prepared.convert;
  // Seconds converted ahead of the playhead, requested by Tizen only: AVPlay
  // holds its clock until a model-specific buffer is full, which can exceed the
  // webOS window. Without it (webOS) the conversion is not paced by the playhead.
  const ahead = Number(options.ahead);
  source = {
    request: prepared.request || createSourceRequest(options.url, t.requestRange),
    agents: t.createRangeAgents(),
    passthrough: Boolean(options.compatible),
    trackNumber: prepared.trackNumber,
    format: prepared.format,
    frameBytes: (prepared.bitrate || 640) * 4,
    sampleRate: prepared.sampleRate || 48000,
    codecPrivate: prepared.codecPrivate || null,
    // AVPlay hides these tracks; webOS may list them, so their blocks stay as
    // long as the conversion can do without them (#2562).
    spareTracks: Number.isFinite(ahead) ? prepared.spareTracks : [],
    lastResortTracks: Number.isFinite(ahead) ? [] : prepared.spareTracks,
    ahead: Number.isFinite(ahead) ? (ahead >= 8 && ahead <= 120 ? ahead : 8) : null,
    startMs: 0,
    reader: null,
    head: null,
    silentFrame: silentFrame(prepared.channels, prepared.bitrate),
    cueBytes: prepared.cueBytes || null
  };
  meta = prepared.meta;
  header = prepared.header;
  cues = prepared.cues || [];
  units = cues.length ? createUnits(cues, meta.cuesOffset, fetchRange) : null;
  sessionId = crypto.randomBytes(16).toString("hex");
  playhead = 0;
  const startMs = Math.round(Number(options.startSeconds) * 1000);
  // The player opens at this position: have it converted by the time it asks for it.
  if (startMs > 0 && units && !options.compatible && source.silentFrame) {
    const cue = cueAt(cues, startMs);
    if (cue !== cues[0]) {
      const read = opened && (await opened);
      const unit = await units.at(cue.start, ctx);
      if (token !== creation || ctx.cancelled) throw Error("cancelled");
      source.startMs = cue.timeMs;
      source.head = prepared.head;
      if (read && read.readerStart === unit.start) source.reader = read.reader;
      const first = createGeneration(unit);
      first.reading = -1;
      converted(first, 0)
        .then(() => converted(first, 1))
        .catch(() => {});
    }
  }
  if (!session || !session.readAhead || session.readAhead !== (opened && (await opened))?.reader)
    closeOpening(early);
  const lastCue = cues[cues.length - 1];
  return {
    id: sessionId,
    path: "/audio-transcode/" + sessionId,
    trackIndex: prepared.trackIndex,
    listedIndex: prepared.listedIndex,
    listedCount: prepared.listedCount,
    downmix: prepared.downmix,
    format: prepared.format,
    bitrate: prepared.bitrate,
    bytesPerSecond: lastCue && lastCue.timeMs > 0 ? (lastCue.start * 1000) / lastCue.timeMs : 0
  };
}
function handle(req, res) {
  const pathname = String(req.url || "").split("?")[0];
  if (
    /^\/audio-transcode\/assets\/(ffmpeg-core\.js|ffmpeg-core\.wasm|worker\.js)$/.test(pathname)
  ) {
    cors(res);
    const name = pathname.split("/").pop();
    res.setHeader(
      "Content-Type",
      name.endsWith(".wasm") ? "application/wasm" : "application/javascript"
    );
    const stream = fs.createReadStream(path.join(root, name));
    stream.on("error", () => {
      if (!res.headersSent) {
        res.statusCode = 404;
      }
      res.end();
    });
    res.on("close", () => {
      if (typeof stream.destroy === "function") {
        stream.destroy();
      }
    });
    stream.pipe(res);
    return true;
  }
  if (!pathname.startsWith("/audio-transcode/")) return false;
  if (!sessionId || !pathname.startsWith("/audio-transcode/" + sessionId + "/")) {
    res.statusCode = 404;
    res.end();
    return true;
  }
  void handleRequest(req, res);
  return true;
}
// #2291 test build: what the conversion delivers to the TV, for the stats HUD.
function diagnostics() {
  measureLag();
  return {
    format: source ? source.format : "",
    sent: sentBytes,
    spent: Object.assign({}, spent),
    error: (session && session.error) || mediaError || ""
  };
}
module.exports = {
  useBuffer: (readRange) => {
    readBuffered = readRange;
  },
  createSession: createSession,
  open: open,
  stop: stop,
  handle: handle,
  diagnostics: diagnostics
};
