// DTS block timestamps are rounded to the container timescale and some muxes
// carry isolated outliers: a block 42 ms off in a stream whose sample counts
// are contiguous. The converted AC-3 timeline is therefore built from the DTS
// sample counts, anchored at the first block of a generation, and the container
// timestamps are only used to detect a real gap or overlap.
const SAMPLES_PER_MS = 48;
// A unit that disagrees with the anchor this much is checked against the units
// after it before the anchor is replaced.
const ANCHOR_MS = 25;
// Deviations up to this are timestamp jitter and are re-stamped from the
// sample clock. Larger ones must be confirmed by a later unit.
const TOLERANCE_MS = 100;
const LOOKAHEAD = 2;

const usable = (ctx) => Boolean(ctx && ctx.input.length && Number.isSafeInteger(ctx.sourceSamples));

// Where most blocks of a unit say it starts, once their sample counts are taken
// out: one outlier does not move it. Null when too few blocks can agree.
const MIN_AGREEING_BLOCKS = 8;
function anchorWithin(ctx) {
  const implied = [];
  let samples = 0;
  for (const slot of ctx.slots || []) {
    if (slot.crc || slot.drop) continue;
    implied.push(slot.pts - samples / SAMPLES_PER_MS);
    samples += slot.sampleCount;
  }
  if (implied.length < MIN_AGREEING_BLOCKS) return null;
  const median = implied.slice().sort((a, b) => a - b)[implied.length >> 1];
  const agreeing = implied.filter((start) => Math.abs(start - median) <= ANCHOR_MS).length;
  return agreeing * 4 >= implied.length * 3 ? median : null;
}

// The first block of a generation can be the outlier itself (a seek or a
// track switch into it). If the next two units agree with each other but
// not with this one, take the anchor they imply.
async function anchorFromNextUnits(s, index, ctx, load, check) {
  const n1 = await load(index + 1);
  check();
  if (!usable(n1)) return;
  const implied1 = n1.first - ctx.sourceSamples / SAMPLES_PER_MS;
  if (Math.abs(implied1 - ctx.first) <= ANCHOR_MS) return;
  const n2 = await load(index + 2);
  check();
  if (!usable(n2)) return;
  const implied2 = n2.first - (ctx.sourceSamples + n1.sourceSamples) / SAMPLES_PER_MS;
  if (Math.abs(implied2 - implied1) > ANCHOR_MS) return;
  s.dtsAnchor = implied1;
  s.clockCorrections++;
}

// s: { dtsAnchor, dtsSamples, clockCorrections, cancelled, error }
// load(i): resolves the parsed unit i of the generation, or null past the end.
async function reconcileDtsClock(s, index, ctx, load) {
  if (ctx.clockReady) return;
  if (!Number.isSafeInteger(ctx.sourceSamples) || ctx.sourceSamples <= 0)
    throw Error("audio-sample-count");
  const check = () => {
    if (s.cancelled) throw Error("cancelled");
    if (s.error) throw Error(s.error);
  };
  if (s.dtsAnchor === null) {
    s.dtsAnchor = ctx.first;
    // Asking the next units delayed every start and seek by their download, 1 s
    // or more in a 4K film: use the blocks of this one when they are enough.
    const within = anchorWithin(ctx);
    if (within !== null) {
      if (Math.abs(within - ctx.first) > ANCHOR_MS) {
        s.dtsAnchor = within;
        s.clockCorrections++;
      }
    } else await anchorFromNextUnits(s, index, ctx, load, check);
  }
  const first = s.dtsAnchor + s.dtsSamples / SAMPLES_PER_MS;
  const last = s.dtsAnchor + (s.dtsSamples + ctx.sourceSamples) / SAMPLES_PER_MS;
  const deviation = Math.abs(ctx.first - first);
  if (s.dtsSamples > 0 && deviation > ANCHOR_MS) {
    if (deviation > TOLERANCE_MS) {
      let predicted = last,
        confirmed = false;
      for (let ahead = 1; ahead <= LOOKAHEAD; ahead++) {
        const next = await load(index + ahead);
        check();
        if (!next) break;
        if (!next.input.length) continue;
        if (Math.abs(next.first - predicted) <= ANCHOR_MS) {
          confirmed = true;
          break;
        }
        if (!Number.isSafeInteger(next.sourceSamples) || next.sourceSamples <= 0)
          throw Error("audio-sample-count");
        predicted += next.sourceSamples / SAMPLES_PER_MS;
      }
      if (!confirmed) throw Error("audio-discontinuity");
    }
    s.clockCorrections++;
  }
  let consumed = 0;
  for (const slot of ctx.slots) {
    if (slot.crc || slot.drop) continue;
    slot.pts = s.dtsAnchor + (s.dtsSamples + consumed) / SAMPLES_PER_MS;
    consumed += slot.sampleCount;
    slot.end = s.dtsAnchor + (s.dtsSamples + consumed) / SAMPLES_PER_MS;
  }
  if (consumed !== ctx.sourceSamples) throw Error("audio-sample-count");
  ctx.first = first;
  ctx.last = last;
  ctx.clockReady = true;
  s.dtsSamples += ctx.sourceSamples;
}

module.exports = { reconcileDtsClock: reconcileDtsClock };
