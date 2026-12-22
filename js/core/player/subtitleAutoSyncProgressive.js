/**
 * AutoSync progressive policy, scheduler and local cut alignment, ported from
 * the Android TV AutoSyncProgressivePolicy / AutoSyncProgressiveSession /
 * AutoSyncLocalAlignment modules.
 */

export const AUTO_SYNC_MIN_FULL_UPGRADE_QUALITY_GAIN = 0.03;
export const AUTO_SYNC_MAX_UPGRADE_COVERAGE_LOSS = 0.03;
export const AUTO_SYNC_RESIDUAL_UPGRADE_REDUCTION_MS = 150;
export const AUTO_SYNC_RESIDUAL_UPGRADE_MIN_QUALITY_GAIN = 0.015;
export const AUTO_SYNC_COSMETIC_SWITCH_COOLDOWN_MS = 2500;
export const AUTO_SYNC_SAFE_BOUNDARY_WAIT_MS = 2500;
export const AUTO_SYNC_SAFE_BOUNDARY_POLL_MS = 100;
export const AUTO_SYNC_PARTIAL_POSITION_MARGIN_MS = 5000;
export const AUTO_SYNC_PARTIAL_START_LEAD_WINDOW_MS = 180000;
export const AUTO_SYNC_FINAL_STATUS = Object.freeze({
  SYNCED: "synced",
  PARTIAL: "partial",
  NOT_NEEDED: "not_needed",
  NO_FIT: "no_fit",
  NO_REFERENCE: "no_reference",
  FAILED: "failed"
});
export const AUTO_SYNC_ANALYSIS_OUTCOME = Object.freeze({
  NO_FIT: "no_fit",
  NO_SUBTITLE_TRACKS: "no_subtitle_tracks",
  NO_USABLE_REFERENCE: "no_usable_reference"
});
export const AUTO_SYNC_UPGRADE_DECISION = Object.freeze({
  APPLY_INITIAL: "apply_initial",
  KEEP_ORIGINAL: "keep_original",
  UPGRADE_DECISIVE: "upgrade_decisive",
  UPGRADE_COSMETIC: "upgrade_cosmetic",
  DEFER_COOLDOWN: "defer_cooldown",
  SKIP: "skip"
});

export function autoSyncContentDigest(value = "") {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  let hash = 0x811c9dc5;
  hash = Math.imul(hash ^ text.length, 0x01000193) >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

export function makeAutoSyncProposal({
  runId = 0,
  revision = 0,
  candidateKey = "",
  subtitleUrl = "",
  subtitleHeaders = {},
  subtitleLanguage = "",
  subtitleName = null,
  subtitleBody = null,
  timeline,
  sampledReference = false,
  partial = false,
  spanRatio = 1,
  qualityScore = 0,
  medianResidualMs = 0,
  targetCoverage = 0,
  referenceCoverage = 0,
  reused = false,
  cues = null
} = {}) {
  const key =
    typeof candidateKey === "string" ? candidateKey : String(candidateKey?.url || candidateKey);
  return {
    runId,
    revision,
    candidateKey: key,
    subtitleUrl,
    subtitleHeaders,
    subtitleLanguage,
    subtitleName,
    subtitleBody,
    bodyDigest: autoSyncContentDigest(
      subtitleBody != null ? subtitleBody : cues || timeline?.cues || []
    ),
    timeline,
    sampledReference: Boolean(sampledReference),
    partial: Boolean(partial),
    spanRatio: Number(spanRatio) || 1,
    qualityScore: Number(qualityScore) || 0,
    medianResidualMs: Number.isFinite(Number(medianResidualMs)) ? Number(medianResidualMs) : 0,
    targetCoverage: Number(targetCoverage) || 0,
    referenceCoverage: Number(referenceCoverage) || 0,
    reused: Boolean(reused),
    cues: cues || timeline?.cues || []
  };
}

export function proposalSignature(proposal = {}) {
  const timeline = proposal.timeline || {};
  return [
    String(proposal.candidateKey || proposal.subtitleUrl || ""),
    String(proposal.bodyDigest || ""),
    String(timeline.source || timeline.alignmentSource || ""),
    String(timeline.scale ?? 1),
    String(Math.round(Number(timeline.interceptMs) || 0)),
    String(
      Array.isArray(timeline.edits)
        ? timeline.edits.length
        : Array.isArray(timeline.segments)
          ? timeline.segments.length
          : 0
    )
  ].join("|");
}

export function maxAlignmentShiftMs(timeline = {}) {
  if (Number.isFinite(Number(timeline.maxShiftMs))) return Number(timeline.maxShiftMs);
  const cues = Array.isArray(timeline.cues) ? timeline.cues : [];
  if (!cues.length) return 0;
  const scale = Number(timeline.scale ?? 1) || 1;
  const intercept = Number(timeline.interceptMs || 0) || 0;
  const first = Number(cues[0]?.originalStartTimeMs ?? cues[0]?.startTimeMs ?? 0) || 0;
  const last =
    Number(cues[cues.length - 1]?.originalStartTimeMs ?? cues[cues.length - 1]?.startTimeMs ?? 0) ||
    0;
  const shiftAt = (timeMs) => Math.abs((scale - 1) * timeMs + intercept);
  return Math.max(shiftAt(first), shiftAt(last));
}

export function isOriginalWithinTolerance(proposal, originalKey, syncToleranceMs) {
  return Boolean(
    Number(syncToleranceMs) > 0 &&
    proposal?.candidateKey === originalKey &&
    !proposal?.partial &&
    proposal?.timeline?.confident &&
    maxAlignmentShiftMs(proposal.timeline) <= Number(syncToleranceMs)
  );
}

export function coversAutoSyncPosition(timeline, positionMs) {
  const cues = Array.isArray(timeline?.cues) ? timeline.cues : [];
  if (!cues.length) return false;
  if (positionMs < 0) return true;
  const firstStart = cues[0].startTimeMs;
  const lastEnd = cues[cues.length - 1].endTimeMs;
  const startMargin =
    positionMs <= AUTO_SYNC_PARTIAL_START_LEAD_WINDOW_MS
      ? AUTO_SYNC_PARTIAL_START_LEAD_WINDOW_MS
      : AUTO_SYNC_PARTIAL_POSITION_MARGIN_MS;
  return (
    positionMs >= firstStart - startMargin &&
    positionMs <= lastEnd + AUTO_SYNC_PARTIAL_POSITION_MARGIN_MS
  );
}

export function hasAutoSyncActiveCue(cues, positionMs) {
  const list = Array.isArray(cues) ? cues : [];
  if (!list.length || positionMs < 0) return false;
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const start = Number(list[mid]?.startTimeMs ?? 0);
    if (start <= positionMs) low = mid + 1;
    else high = mid;
  }
  const startCheck = Math.max(0, low - 8);
  for (let index = startCheck; index < low; index += 1) {
    const cue = list[index];
    if (Number(cue?.startTimeMs ?? 0) <= positionMs && positionMs < Number(cue?.endTimeMs ?? 0))
      return true;
  }
  return false;
}

export function isSafeAutoSyncSwitchInstant(currentCues, nextCues, positionMs) {
  const currentActive = Array.isArray(currentCues) && hasAutoSyncActiveCue(currentCues, positionMs);
  const nextActive = hasAutoSyncActiveCue(nextCues, positionMs);
  return !currentActive && !nextActive;
}

export function decideAutoSyncUpgrade({
  candidate,
  applied = null,
  originalKey,
  syncToleranceMs,
  currentPositionMs = 0,
  nowElapsedMs = Date.now(),
  lastSwitchElapsedMs = -1,
  appliedSignatures = new Set(),
  failedSignatures = new Set()
} = {}) {
  if (!candidate?.timeline?.confident)
    return { decision: AUTO_SYNC_UPGRADE_DECISION.SKIP, reason: "not-confident" };
  const signature = proposalSignature(candidate);
  if (failedSignatures.has(signature))
    return { decision: AUTO_SYNC_UPGRADE_DECISION.SKIP, reason: "previously-failed" };
  if (!applied) {
    if (candidate.partial && !coversAutoSyncPosition(candidate.timeline, currentPositionMs)) {
      return {
        decision: AUTO_SYNC_UPGRADE_DECISION.SKIP,
        reason: "partial-does-not-cover-position"
      };
    }
    return isOriginalWithinTolerance(candidate, originalKey, syncToleranceMs)
      ? { decision: AUTO_SYNC_UPGRADE_DECISION.KEEP_ORIGINAL, reason: "original-within-tolerance" }
      : { decision: AUTO_SYNC_UPGRADE_DECISION.APPLY_INITIAL, reason: "initial" };
  }
  if (
    Number(candidate.revision || 0) <= Number(applied.revision || 0) &&
    signature === proposalSignature(applied)
  ) {
    return { decision: AUTO_SYNC_UPGRADE_DECISION.SKIP, reason: "stale-or-duplicate" };
  }
  if (signature === proposalSignature(applied)) {
    return { decision: AUTO_SYNC_UPGRADE_DECISION.SKIP, reason: "equivalent-already-applied" };
  }
  if (appliedSignatures.has(signature)) {
    return { decision: AUTO_SYNC_UPGRADE_DECISION.SKIP, reason: "oscillation-prevented" };
  }
  if (!applied.partial && candidate.partial) {
    return { decision: AUTO_SYNC_UPGRADE_DECISION.SKIP, reason: "no-downgrade-to-partial" };
  }
  if (applied.partial && !candidate.partial) {
    return {
      decision: AUTO_SYNC_UPGRADE_DECISION.UPGRADE_DECISIVE,
      reason: "full-replaces-partial"
    };
  }
  if (applied.partial && candidate.partial) {
    if (!coversAutoSyncPosition(candidate.timeline, currentPositionMs)) {
      return {
        decision: AUTO_SYNC_UPGRADE_DECISION.SKIP,
        reason: "partial-does-not-cover-position"
      };
    }
    if (
      Number(candidate.spanRatio || 0) >= Number(applied.spanRatio || 0) + 0.15 &&
      Number(candidate.qualityScore || 0) >= Number(applied.qualityScore || 0) - 0.02
    ) {
      return {
        decision: AUTO_SYNC_UPGRADE_DECISION.UPGRADE_DECISIVE,
        reason: "partial-clear-gain"
      };
    }
    return { decision: AUTO_SYNC_UPGRADE_DECISION.SKIP, reason: "partial-no-clear-gain" };
  }
  const spanLoss =
    !applied.sampledReference && !candidate.sampledReference
      ? Number(applied.spanRatio || 1) - Number(candidate.spanRatio || 1)
      : 0;
  const refCoverageLoss =
    Number(applied.referenceCoverage || 0) - Number(candidate.referenceCoverage || 0);
  if (
    spanLoss > AUTO_SYNC_MAX_UPGRADE_COVERAGE_LOSS ||
    refCoverageLoss > AUTO_SYNC_MAX_UPGRADE_COVERAGE_LOSS
  ) {
    return { decision: AUTO_SYNC_UPGRADE_DECISION.SKIP, reason: "material-coverage-loss" };
  }
  const appliedScale = Number(applied.timeline?.scale ?? 1);
  const candidateScale = Number(candidate.timeline?.scale ?? 1);
  const appliedIntercept = Number(applied.timeline?.interceptMs ?? 0);
  const candidateIntercept = Number(candidate.timeline?.interceptMs ?? 0);
  const editsOf = (proposal) =>
    Array.isArray(proposal.timeline?.edits)
      ? proposal.timeline.edits.length
      : Array.isArray(proposal.timeline?.segments)
        ? proposal.timeline.segments.length
        : 0;
  const sameShiftAndScale =
    Math.abs(candidateScale - appliedScale) < 1e-5 &&
    Math.abs(candidateIntercept - appliedIntercept) <= 150 &&
    editsOf(candidate) === editsOf(applied);
  const qualityGain = Number(candidate.qualityScore || 0) - Number(applied.qualityScore || 0);
  const residualDrop =
    Number(applied.medianResidualMs || 0) - Number(candidate.medianResidualMs || 0);
  const meaningfulGain =
    qualityGain >= AUTO_SYNC_MIN_FULL_UPGRADE_QUALITY_GAIN ||
    (residualDrop >= AUTO_SYNC_RESIDUAL_UPGRADE_REDUCTION_MS &&
      qualityGain >= AUTO_SYNC_RESIDUAL_UPGRADE_MIN_QUALITY_GAIN);
  if (
    !meaningfulGain ||
    (sameShiftAndScale && qualityGain < AUTO_SYNC_MIN_FULL_UPGRADE_QUALITY_GAIN)
  ) {
    return { decision: AUTO_SYNC_UPGRADE_DECISION.SKIP, reason: "insufficient-gain" };
  }
  if (
    applied.candidateKey === originalKey &&
    isOriginalWithinTolerance(applied, originalKey, syncToleranceMs) &&
    qualityGain < AUTO_SYNC_MIN_FULL_UPGRADE_QUALITY_GAIN * 1.5
  ) {
    return {
      decision: AUTO_SYNC_UPGRADE_DECISION.SKIP,
      reason: "original-already-within-tolerance"
    };
  }
  const elapsed = Math.max(0, Number(nowElapsedMs) - Number(lastSwitchElapsedMs));
  if (lastSwitchElapsedMs >= 0 && elapsed < AUTO_SYNC_COSMETIC_SWITCH_COOLDOWN_MS) {
    return {
      decision: AUTO_SYNC_UPGRADE_DECISION.DEFER_COOLDOWN,
      remainingMs: AUTO_SYNC_COSMETIC_SWITCH_COOLDOWN_MS - elapsed
    };
  }
  return { decision: AUTO_SYNC_UPGRADE_DECISION.UPGRADE_COSMETIC, reason: "cosmetic-gain" };
}

export function autoSyncFinalStatus(applied, keptOriginalWithinTolerance, terminalOutcome = null) {
  if (applied && keptOriginalWithinTolerance) return AUTO_SYNC_FINAL_STATUS.NOT_NEEDED;
  if (applied && applied.partial) return AUTO_SYNC_FINAL_STATUS.PARTIAL;
  if (applied) return AUTO_SYNC_FINAL_STATUS.SYNCED;
  if (terminalOutcome === AUTO_SYNC_ANALYSIS_OUTCOME.NO_FIT) return AUTO_SYNC_FINAL_STATUS.NO_FIT;
  if (
    terminalOutcome === AUTO_SYNC_ANALYSIS_OUTCOME.NO_SUBTITLE_TRACKS ||
    terminalOutcome === AUTO_SYNC_ANALYSIS_OUTCOME.NO_USABLE_REFERENCE
  ) {
    return AUTO_SYNC_FINAL_STATUS.NO_REFERENCE;
  }
  return AUTO_SYNC_FINAL_STATUS.FAILED;
}

export class AutoSyncProgressiveSession {
  constructor({
    runId = 0,
    originalKey = "",
    syncToleranceMs = 300,
    clockMs = () => Date.now(),
    delayFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    isOwnerValid = () => true,
    currentPlaybackPositionMs = () => 0,
    isPlaybackPaused = () => false,
    originalCuesProvider = () => null,
    prepare = async (proposal) => proposal,
    commit = async () => true,
    onApplied = async () => {},
    allowSafeBoundaryWait = true
  } = {}) {
    this.runId = runId;
    this.originalKey = String(originalKey || "");
    this.syncToleranceMs = Math.max(0, Math.trunc(Number(syncToleranceMs) || 0));
    this.clockMs = clockMs;
    this.delayFn = delayFn;
    this.isOwnerValid = isOwnerValid;
    this.currentPlaybackPositionMs = currentPlaybackPositionMs;
    this.isPlaybackPaused = isPlaybackPaused;
    this.originalCuesProvider = originalCuesProvider;
    this.prepare = prepare;
    this.commit = commit;
    this.onApplied = onApplied;
    this.allowSafeBoundaryWait = allowSafeBoundaryWait;
    this.startedAtMs = this.clockMs();
    this.bestEvaluated = null;
    this.pendingReplacement = null;
    this.fallbackProposals = [];
    this.lastApplied = null;
    this.lastAppliedKeptOriginal = false;
    this.lastSwitchElapsedMs = -1;
    this.currentExpectedKey = this.originalKey;
    this.learnedOriginalCues = null;
    this.appliedSignatures = new Set();
    this.failedSignatures = new Set();
    this.firstProposalAtMs = null;
    this.firstAppliedAtMs = null;
    this.finalAppliedAtMs = null;
    this.proposalsOffered = 0;
    this.applyAttempts = 0;
    this.successfulApplies = 0;
    this.switchCount = 0;
    this.failedUpgrades = 0;
    this.skippedUpgrades = 0;
    this.finished = false;
    this.closing = false;
    this.drainPromise = null;
  }

  get currentApplied() {
    return this.lastApplied;
  }

  get expectedActiveKey() {
    return this.currentExpectedKey;
  }

  start() {
    return this;
  }

  offer(proposal) {
    if (!proposal || Number(proposal.runId || 0) !== Number(this.runId || 0)) return;
    if (!proposal.timeline?.confident) return;
    if (!proposal.candidateKey) proposal.candidateKey = proposal.subtitleUrl;
    if (proposal.candidateKey === this.originalKey && !this.learnedOriginalCues) {
      this.learnedOriginalCues = (proposal.timeline.cues || [])
        .map((cue) => ({
          originalStartTimeMs: cue.originalStartTimeMs ?? cue.startTimeMs,
          originalEndTimeMs: cue.originalEndTimeMs ?? cue.endTimeMs,
          startTimeMs: cue.originalStartTimeMs ?? cue.startTimeMs,
          endTimeMs: cue.originalEndTimeMs ?? cue.endTimeMs
        }))
        .sort((left, right) => left.startTimeMs - right.startTimeMs);
    }
    const now = this.clockMs();
    if (this.firstProposalAtMs == null) this.firstProposalAtMs = now;
    this.proposalsOffered += 1;
    const signature = proposalSignature(proposal);
    if (this.failedSignatures.has(signature)) return;
    const previousPending = this.pendingReplacement;
    if (
      previousPending &&
      proposalSignature(previousPending) !== signature &&
      !this.failedSignatures.has(proposalSignature(previousPending)) &&
      !this.lastApplied
    ) {
      this.rememberFallback(previousPending);
    }
    if (!this.lastApplied) this.rememberFallback(proposal);
    if (
      !this.bestEvaluated ||
      Number(proposal.revision || 0) >= Number(this.bestEvaluated.revision || 0)
    ) {
      this.bestEvaluated = proposal;
    }
    this.pendingReplacement = proposal;
    if (!this.closing) this.startDrain();
  }

  rememberFallback(proposal) {
    const signature = proposalSignature(proposal);
    if (this.fallbackProposals.some((entry) => proposalSignature(entry) === signature)) return;
    while (this.fallbackProposals.length >= 2) this.fallbackProposals.shift();
    this.fallbackProposals.push(proposal);
  }

  nextCandidate() {
    if (this.pendingReplacement) {
      const pending = this.pendingReplacement;
      this.pendingReplacement = null;
      if (!this.failedSignatures.has(proposalSignature(pending))) return pending;
    }
    const applied = this.lastApplied;
    while (this.fallbackProposals.length) {
      const candidate = this.fallbackProposals.shift();
      if (this.failedSignatures.has(proposalSignature(candidate))) continue;
      if (!applied || (applied.partial && !candidate.partial)) return candidate;
    }
    return null;
  }

  startDrain() {
    if (this.drainPromise) return this.drainPromise;
    const run = this.drain();
    this.drainPromise = run.finally(() => {
      if (this.drainPromise === run) this.drainPromise = null;
    });
    return this.drainPromise;
  }

  async drain() {
    while (true) {
      if (!this.isOwnerValid()) return;
      const candidate = this.nextCandidate();
      if (!candidate) {
        if (!this.closing) return;
        if (this.closing && (this.pendingReplacement || this.fallbackProposals.length)) continue;
        return;
      }
      await this.processCandidate(candidate);
    }
  }

  async finishAndDrain(finalProposal, terminalOutcome) {
    if (finalProposal && this.isOwnerValid()) {
      const wasClosing = this.closing;
      this.closing = false;
      this.offer(finalProposal);
      this.closing = wasClosing;
    }
    this.closing = true;
    if (this.drainPromise) await this.drainPromise;
    // Drain any candidates left after offer.
    while (this.isOwnerValid() && (this.pendingReplacement || this.fallbackProposals.length)) {
      const candidate = this.nextCandidate();
      if (!candidate) break;
      await this.processCandidate(candidate);
    }
    this.finished = true;
    const ownerStillValid = Boolean(this.isOwnerValid());
    return {
      applied: this.lastApplied,
      keptOriginalWithinTolerance: this.lastAppliedKeptOriginal,
      finalStatus: autoSyncFinalStatus(
        this.lastApplied,
        this.lastAppliedKeptOriginal,
        terminalOutcome
      ),
      ownerStillValid,
      metrics: this.metrics()
    };
  }

  cancel() {
    this.finished = true;
    this.closing = true;
    this.pendingReplacement = null;
    this.fallbackProposals = [];
  }

  metrics() {
    return {
      startedAtMs: this.startedAtMs,
      firstProposalAtMs: this.firstProposalAtMs,
      firstAppliedAtMs: this.firstAppliedAtMs,
      finalAppliedAtMs: this.finalAppliedAtMs,
      proposalsOffered: this.proposalsOffered,
      applyAttempts: this.applyAttempts,
      successfulApplies: this.successfulApplies,
      switchCount: this.switchCount,
      failedUpgrades: this.failedUpgrades,
      skippedUpgrades: this.skippedUpgrades
    };
  }

  async processCandidate(candidate) {
    if (!this.isOwnerValid()) return;
    const decision = decideAutoSyncUpgrade({
      candidate,
      applied: this.lastApplied,
      originalKey: this.originalKey,
      syncToleranceMs: this.syncToleranceMs,
      currentPositionMs: this.currentPlaybackPositionMs(),
      nowElapsedMs: this.clockMs(),
      lastSwitchElapsedMs: this.lastSwitchElapsedMs,
      appliedSignatures: this.appliedSignatures,
      failedSignatures: this.failedSignatures
    });
    if (decision.decision === AUTO_SYNC_UPGRADE_DECISION.SKIP) {
      this.skippedUpgrades += 1;
      return;
    }
    if (decision.decision === AUTO_SYNC_UPGRADE_DECISION.DEFER_COOLDOWN) {
      await this.delayFn(Math.max(1, Number(decision.remainingMs || 1)));
      if (!this.isOwnerValid()) return;
      if (this.pendingReplacement) return;
      const rechecked = decideAutoSyncUpgrade({
        candidate,
        applied: this.lastApplied,
        originalKey: this.originalKey,
        syncToleranceMs: this.syncToleranceMs,
        currentPositionMs: this.currentPlaybackPositionMs(),
        nowElapsedMs: this.clockMs(),
        lastSwitchElapsedMs: this.lastSwitchElapsedMs,
        appliedSignatures: this.appliedSignatures,
        failedSignatures: this.failedSignatures
      });
      if (
        rechecked.decision !== AUTO_SYNC_UPGRADE_DECISION.UPGRADE_COSMETIC &&
        rechecked.decision !== AUTO_SYNC_UPGRADE_DECISION.UPGRADE_DECISIVE
      ) {
        this.skippedUpgrades += 1;
        return;
      }
      return this.executeApply(candidate, rechecked.decision);
    }
    if (decision.decision === AUTO_SYNC_UPGRADE_DECISION.KEEP_ORIGINAL) {
      if (!this.isOwnerValid() || this.currentExpectedKey !== this.originalKey) return;
      const now = this.clockMs();
      this.lastApplied = candidate;
      this.lastAppliedKeptOriginal = true;
      this.lastSwitchElapsedMs = now;
      this.appliedSignatures.add(proposalSignature(candidate));
      this.successfulApplies += 1;
      if (this.firstAppliedAtMs == null) this.firstAppliedAtMs = now;
      this.finalAppliedAtMs = now;
      if (!candidate.partial) this.fallbackProposals = [];
      await this.onApplied(candidate, true);
      return;
    }
    return this.executeApply(candidate, decision.decision);
  }

  async executeApply(candidate, decision) {
    if (!this.isOwnerValid()) return;
    this.applyAttempts += 1;
    let prepared = null;
    try {
      prepared = await this.prepare(candidate);
    } catch (_) {
      prepared = null;
    }
    if (!this.isOwnerValid()) return;
    if (prepared == null) {
      this.failedSignatures.add(proposalSignature(candidate));
      this.failedUpgrades += 1;
      return;
    }
    if (
      this.lastApplied &&
      decision === AUTO_SYNC_UPGRADE_DECISION.UPGRADE_COSMETIC &&
      this.pendingReplacement
    ) {
      return;
    }
    if (this.allowSafeBoundaryWait && !this.isPlaybackPaused()) {
      const currentCues =
        this.lastApplied?.timeline?.cues || this.originalCuesProvider() || this.learnedOriginalCues;
      if (Array.isArray(currentCues)) {
        const safeReady = await this.awaitSafeSwitchBoundary(
          currentCues,
          candidate.timeline.cues || [],
          decision === AUTO_SYNC_UPGRADE_DECISION.UPGRADE_COSMETIC
        );
        if (!this.isOwnerValid()) return;
        if (!safeReady && decision === AUTO_SYNC_UPGRADE_DECISION.UPGRADE_COSMETIC) {
          this.skippedUpgrades += 1;
          return;
        }
      }
    }
    if (!this.isOwnerValid()) return;
    if (
      candidate.partial &&
      !coversAutoSyncPosition(candidate.timeline, this.currentPlaybackPositionMs())
    ) {
      this.skippedUpgrades += 1;
      return;
    }
    const expectedKey = this.currentExpectedKey;
    let committed = false;
    try {
      committed = await this.commit(candidate, prepared, expectedKey);
    } catch (_) {
      committed = false;
    }
    if (!committed) {
      if (this.isOwnerValid()) {
        this.failedSignatures.add(proposalSignature(candidate));
        this.failedUpgrades += 1;
      }
      return;
    }
    const hadPrevious = Boolean(this.lastApplied);
    const now = this.clockMs();
    this.lastApplied = candidate;
    this.lastAppliedKeptOriginal = false;
    this.currentExpectedKey = candidate.candidateKey;
    this.lastSwitchElapsedMs = now;
    this.appliedSignatures.add(proposalSignature(candidate));
    this.successfulApplies += 1;
    if (hadPrevious) this.switchCount += 1;
    if (this.firstAppliedAtMs == null) this.firstAppliedAtMs = now;
    this.finalAppliedAtMs = now;
    if (!candidate.partial) this.fallbackProposals = [];
    await this.onApplied(candidate, false);
  }

  async awaitSafeSwitchBoundary(currentCues, nextCues, isCosmetic) {
    const deadline = this.clockMs() + AUTO_SYNC_SAFE_BOUNDARY_WAIT_MS;
    while (true) {
      if (!this.isOwnerValid()) return false;
      if (this.isPlaybackPaused()) return true;
      const position = this.currentPlaybackPositionMs();
      if (isSafeAutoSyncSwitchInstant(currentCues, nextCues, position)) return true;
      if (isCosmetic && this.pendingReplacement) return false;
      const remaining = deadline - this.clockMs();
      if (remaining <= 0) return false;
      await this.delayFn(Math.min(AUTO_SYNC_SAFE_BOUNDARY_POLL_MS, remaining));
    }
  }
}

export const AUTO_SYNC_WEAK_CUT_REJECTION = "inconsistent local timing across sections";
const PEAK_RADIUS_MS = 90000;
const PEAK_BIN_MS = 100;
const MIN_STEP_MS = 1500;
const MIN_WEAK_RUN = 3;
const MAX_WEAK_SPREAD_MS = 2000;
const MIN_DISPLACEMENT_MS = 4500;

/**
 * Android AutoSyncLocalAlignment.tentativeShift for 13 windows across the subtitle: the delay most
 * cue starts of a window agree on, or null. It is too weak to move cues and only vetoes a fit.
 */
function tentativeShifts(refStarts, mapped) {
  const bins = new Int32Array((2 * PEAK_RADIUS_MS) / PEAK_BIN_MS + 1);
  const count = Math.min(80, Math.max(35, Math.floor(mapped.length / 14)));
  return Array.from({ length: 13 }, (_, probe) => {
    const from = Math.floor(((mapped.length - count) * probe) / 12);
    bins.fill(0);
    for (let index = from; index < from + count; index += 1) {
      const lower = mapped[index] - PEAK_RADIUS_MS;
      // A cue counts once per 500 ms window, even beside stacked captions.
      let previous = -1;
      for (
        let position = lowerBound(refStarts, lower);
        position < refStarts.length && refStarts[position] <= mapped[index] + PEAK_RADIUS_MS;
        position += 1
      ) {
        const bin = Math.floor((refStarts[position] - lower + PEAK_BIN_MS / 2) / PEAK_BIN_MS);
        const end = Math.min(bin + 2, bins.length - 1);
        for (let k = Math.max(bin - 2, previous + 1); k <= end; k += 1) bins[k] += 1;
        previous = end;
      }
    }
    let best = 0;
    for (let k = 1; k < bins.length; k += 1) if (bins[k] > bins[best]) best = k;
    const votes = bins[best];
    if (votes < count * 0.3) return null;
    if (bins.some((value, k) => Math.abs(k - best) >= 10 && value > votes - count * 0.05)) {
      return null;
    }
    let last = Math.min(best + 9, bins.length - 1);
    while (bins[last] !== votes) last -= 1;
    return ((best + last) * PEAK_BIN_MS) / 2 - PEAK_RADIUS_MS;
  });
}

/**
 * Android contradictsGlobalFit: three windows in a row agree with the fit and three beside them are
 * consistently far from it, so the subtitle belongs to a different cut. One window may be unclear.
 */
function contradictsGlobalFit(shifts) {
  for (let start = 0; start <= shifts.length - 2 * MIN_WEAK_RUN; start += 1) {
    if (shifts[start] == null) continue;
    const startsAligned = Math.abs(shifts[start]) < MIN_STEP_MS;
    let low = Infinity;
    let high = -Infinity;
    let seen = 0;
    let missed = false;
    for (let index = start; index < shifts.length; index += 1) {
      const shift = shifts[index];
      if (shift == null) {
        if (missed) break;
        missed = true;
        continue;
      }
      if (seen < MIN_WEAK_RUN ? startsAligned : !startsAligned) {
        if (Math.abs(shift) >= MIN_STEP_MS) break;
      } else {
        if (Math.abs(shift) < MIN_DISPLACEMENT_MS) break;
        low = Math.min(low, shift);
        high = Math.max(high, shift);
        if (high - low > MAX_WEAK_SPREAD_MS) break;
      }
      seen += 1;
      if (seen === 2 * MIN_WEAK_RUN) return true;
    }
  }
  return false;
}

function lowerBound(values, value) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (values[mid] < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Local cut alignment, ported from Android AutoSyncLocalAlignment. When a
 * well-supported local delay contradicts the global affine fit, the target
 * cues are corrected piecewise for the affected sections.
 */
export function validateAutoSyncLocalAlignment(
  referenceInput = [],
  targetInput = [],
  timeline = null,
  { cancellationCheck = null } = {}
) {
  let starts = null;
  const checked = alignLocalCuts(referenceInput, targetInput, timeline, {
    cancellationCheck,
    onStarts: (refStarts, mapped) => {
      starts = { refStarts, mapped };
    }
  });
  if (checked !== timeline || !timeline?.confident || !starts) return checked;
  if (!contradictsGlobalFit(tentativeShifts(starts.refStarts, starts.mapped))) return timeline;
  return { ...timeline, confident: false, rejectReason: AUTO_SYNC_WEAK_CUT_REJECTION };
}

function alignLocalCuts(referenceInput, targetInput, timeline, { cancellationCheck, onStarts }) {
  if (!timeline) return timeline;
  const cueTimes = (cue) => {
    const startTimeMs =
      cue?.startTimeMs != null
        ? Number(cue.startTimeMs)
        : cue?.startMs != null
          ? Number(cue.startMs)
          : Number(cue?.start) * 1000;
    const rawEnd =
      cue?.endTimeMs != null
        ? Number(cue.endTimeMs)
        : cue?.durationMs != null && cue?.startMs != null
          ? Number(cue.startMs) + Number(cue.durationMs)
          : Number(cue?.end) * 1000;
    return {
      startTimeMs,
      endTimeMs: Number.isFinite(rawEnd) ? Math.max(startTimeMs + 1, rawEnd) : startTimeMs + 2000
    };
  };
  const reference = referenceInput
    .map(cueTimes)
    .filter((cue) => Number.isFinite(cue.startTimeMs))
    .sort((a, b) => a.startTimeMs - b.startTimeMs);
  const target = targetInput
    .map(cueTimes)
    .filter((cue) => Number.isFinite(cue.startTimeMs))
    .sort((a, b) => a.startTimeMs - b.startTimeMs);
  if (target.length < 400 || reference.length < 400 || Number(timeline.activityScore || 0) < 0.55) {
    return timeline;
  }
  if (typeof cancellationCheck === "function") cancellationCheck();
  const scale = Number(timeline.scale ?? 1) || 1;
  const intercept = Number(timeline.interceptMs || 0) || 0;
  const refStarts = reference.map((cue) => cue.startTimeMs);
  const mapped = target.map((cue) => Math.round(cue.startTimeMs * scale + intercept));
  onStarts(refStarts, mapped);
  const probeShift = (startIndex, endIndex) => {
    const toleranceMs = 15000;
    const binMs = 250;
    const bins = new Map();
    for (let index = startIndex; index < endIndex; index += 1) {
      const predicted = mapped[index];
      const first = lowerBound(refStarts, predicted - toleranceMs);
      for (let referenceIndex = first; referenceIndex < refStarts.length; referenceIndex += 1) {
        const referenceStart = refStarts[referenceIndex];
        if (referenceStart > predicted + toleranceMs) break;
        const residual = referenceStart - predicted;
        const key = Math.round(residual / binMs);
        const current = bins.get(key);
        if (current) {
          current.count += 1;
          current.sum += residual;
        } else {
          bins.set(key, { count: 1, sum: residual });
        }
      }
    }
    let best = null;
    let bestCount = 0;
    for (const entry of bins.values()) {
      if (entry.count > bestCount) {
        bestCount = entry.count;
        best = entry;
      }
    }
    if (!best || bestCount < Math.max(4, Math.floor((endIndex - startIndex) * 0.35))) return null;
    return Math.round(best.sum / bestCount);
  };
  const median = (values) => {
    if (!values.length) return null;
    const sorted = values.slice().sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const windowCount = 13;
  const windowSize = Math.min(80, Math.max(35, Math.floor(target.length / 14)));
  const probes = [];
  for (let probe = 0; probe < windowCount; probe += 1) {
    const startIndex =
      probe === windowCount - 1
        ? target.length - windowSize
        : Math.floor(((target.length - windowSize) * probe) / (windowCount - 1));
    const endIndex = Math.min(target.length, startIndex + windowSize);
    const shiftMs = probeShift(startIndex, endIndex);
    if (shiftMs != null) {
      probes.push({ startIndex, endIndex, shiftMs });
    }
  }
  if (probes.length < 3) return timeline;
  const allShifts = probes.map((probe) => probe.shiftMs);
  const hasStep = allShifts.some((shift) => Math.abs(shift) >= 1500);
  const minShift = Math.min(...allShifts);
  const maxShift = Math.max(...allShifts);
  if (!hasStep && maxShift - minShift < 500) return timeline;

  // Build at most 4 constant-offset sections from the probes.
  const sections = [];
  for (const probe of probes) {
    const current = sections[sections.length - 1];
    if (current && Math.abs(probe.shiftMs - current.shiftMs) <= 650) {
      current.endIndex = Math.max(current.endIndex, probe.endIndex);
      current.shifts.push(probe.shiftMs);
      current.shiftMs = median(current.shifts);
    } else {
      sections.push({
        startIndex: probe.startIndex,
        endIndex: probe.endIndex,
        shifts: [probe.shiftMs],
        shiftMs: probe.shiftMs
      });
    }
  }
  const meaningfulSections = sections.filter(
    (section) => section.endIndex - section.startIndex >= 25 || Math.abs(section.shiftMs) >= 1500
  );
  if (!meaningfulSections.length || meaningfulSections.length > 4) return timeline;
  if (meaningfulSections.every((section) => Math.abs(section.shiftMs) < 300)) return timeline;

  const sectionForIndex = (index) => {
    for (const candidate of meaningfulSections) {
      if (index <= candidate.endIndex) return candidate;
    }
    return meaningfulSections[meaningfulSections.length - 1];
  };
  const retimedCues = timeline.cues.map((cue, index) => {
    const section = sectionForIndex(index);
    const shift = section.shiftMs;
    const originalStartTimeMs = Number(cue.originalStartTimeMs ?? target[index]?.startTimeMs ?? 0);
    const originalEndTimeMs = Number(cue.originalEndTimeMs ?? target[index]?.endTimeMs ?? 0);
    const predictedStart = Math.round(originalStartTimeMs * scale + intercept);
    const predictedEnd = Math.round(originalEndTimeMs * scale + intercept);
    const startTimeMs = Math.max(0, predictedStart + shift);
    const endTimeMs = Math.max(startTimeMs + 1, predictedEnd + shift);
    return {
      ...cue,
      originalStartTimeMs,
      originalEndTimeMs,
      startTimeMs,
      endTimeMs,
      localShiftMs: shift
    };
  });
  // Validate that alignment did not reduce matched starts at 500 ms.
  const coverageOf = (cues) => {
    let matched = 0;
    for (const cue of cues) {
      const index = lowerBound(refStarts, cue.startTimeMs);
      let best = Infinity;
      for (let offset = -2; offset <= 2; offset += 1) {
        const candidateIndex = index + offset;
        if (candidateIndex >= 0 && candidateIndex < refStarts.length) {
          best = Math.min(best, Math.abs(refStarts[candidateIndex] - cue.startTimeMs));
        }
      }
      if (best <= 500) matched += 1;
    }
    return matched / Math.max(1, cues.length);
  };
  const oldCoverage = coverageOf(timeline.cues);
  const newCoverage = coverageOf(retimedCues);
  if (newCoverage + 0.005 < oldCoverage) return timeline;
  if (!timeline.confident && newCoverage < 0.85) return timeline;
  const detailSegments = [{ fromMediaMs: 0, scale, shiftMs: intercept }];
  let previousEndIndex = -1;
  for (const section of meaningfulSections) {
    const firstIndex = Math.max(0, previousEndIndex + 1);
    previousEndIndex = Math.max(previousEndIndex, section.endIndex);
    const firstCue = timeline.cues[firstIndex] || timeline.cues[0] || {};
    const originalStartTimeMs = Number(
      firstCue.originalStartTimeMs ?? target[firstIndex]?.startTimeMs ?? firstCue.startTimeMs ?? 0
    );
    const totalShiftMs = intercept + section.shiftMs;
    detailSegments.push({
      fromMediaMs: Math.max(0, Math.round(originalStartTimeMs * scale + totalShiftMs)),
      scale,
      shiftMs: totalShiftMs,
      startIndex: firstIndex,
      endIndex: section.endIndex,
      localShiftMs: section.shiftMs
    });
  }
  let maxShiftMs = Number(timeline.maxShiftMs || 0);
  for (const cue of retimedCues) {
    const shift = Math.abs(Number(cue.startTimeMs || 0) - Number(cue.originalStartTimeMs || 0));
    if (shift > maxShiftMs) maxShiftMs = shift;
  }
  return {
    ...timeline,
    confident: Boolean(timeline.confident) || newCoverage >= 0.85,
    cues: retimedCues,
    alignmentSource: "local-cut",
    source: "local-cut",
    localAligned: true,
    maxShiftMs,
    segments: detailSegments,
    edits: meaningfulSections.map((section) => ({
      startIndex: section.startIndex,
      endIndex: section.endIndex,
      shiftMs: section.shiftMs
    })),
    confidence: Math.max(Number(timeline.confidence || 0), newCoverage)
  };
}
