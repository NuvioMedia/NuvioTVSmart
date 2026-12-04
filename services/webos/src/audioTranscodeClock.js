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
    // The first block of a generation can be the outlier itself (a seek or a
    // track switch into it). If the next two units agree with each other but
    // not with this one, take the anchor they imply.
    const n1 = await load(index + 1);
    check();
    if (usable(n1)) {
      const implied1 = n1.first - ctx.sourceSamples / SAMPLES_PER_MS;
      if (Math.abs(implied1 - ctx.first) > ANCHOR_MS) {
        const n2 = await load(index + 2);
        check();
        if (usable(n2)) {
          const implied2 = n2.first - (ctx.sourceSamples + n1.sourceSamples) / SAMPLES_PER_MS;
          if (Math.abs(implied2 - implied1) <= ANCHOR_MS) {
            s.dtsAnchor = implied1;
            s.clockCorrections++;
          }
        }
      }
    }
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
