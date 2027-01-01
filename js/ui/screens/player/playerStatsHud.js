// Android PlayerDebugStatsOverlay: the playback stats HUD in the top-left corner. Its rows and
// wording are Android's; rows a TV runtime cannot measure (cpu, paging, thermal, network) are left
// out, as Android leaves out every row its device cannot fill in.
import { PlayerController } from "../../../core/player/playerController.js";
import { UsenetResolver } from "../../../core/usenet/usenetResolver.js";
import { providerAccount } from "../../../core/usenet/usenetSourceStats.js";
import {
  UsenetSourcesStore,
  usenetProviderServerUrl
} from "../../../data/local/usenetSourcesStore.js";
import { DeviceLocalPlayerPreferences } from "../../../data/local/deviceLocalPlayerPreferences.js";
import { dtsProbeSummary } from "../../../platform/webos/webosAudioCapabilities.js";
import { WebOsPlaybackBuffer } from "../../../platform/webos/webosPlaybackBuffer.js";

const MB = 1024 * 1024;
const SLOW_TTFB_MS = 300;
const ACTIVE_PROVIDER_HOLD_MS = 3000;
const SEEK_SLACK_MS = 2000;
const SEEK_STALL_SECONDS = 15;
const READY_WAIT_MS = 30000;
const FIRST_SAMPLE_DELAY_MS = 2000;
const SAMPLE_INTERVAL_MS = 1000;

export const Severity = { NORMAL: "normal", WARNING: "warning", DANGER: "danger" };

function stat(label, value, severity = Severity.NORMAL, extra = {}) {
  return { label, value, severity, inSection: false, highlights: [], ...extra };
}

const fixed = (value, digits) => Number(value).toFixed(digits);

/** Android PlayerStreamType: the kind of source the player is reading. */
export function streamTypeLabel({ usenet, torrent, server, cloud, local, addonName }) {
  if (usenet) return "Usenet";
  if (torrent) return "P2P";
  if (server) return "Server";
  if (cloud) return "Cloud";
  if (local) return "Local";
  return addonName ? `Direct · ${addonName}` : "Direct";
}

function configuredProviderName(server) {
  const account = providerAccount(server);
  if (!account) return null;
  let providers = [];
  try {
    providers = UsenetSourcesStore.get()?.providers || [];
  } catch (_) {
    providers = [];
  }
  const match = providers.find(
    (provider) => providerAccount(usenetProviderServerUrl(provider)) === account
  );
  return match?.name || null;
}

export function usenetProviderName(server) {
  const configured = configuredProviderName(server);
  if (configured) return configured;
  try {
    return new URL(String(server || "")).hostname || "?";
  } catch (_) {
    return "?";
  }
}

export class PlayerStatsSampler {
  constructor({ providerName = usenetProviderName } = {}) {
    this.providerName = providerName;
    this.bufferTotal = 0;
    this.bufferSamples = 0;
    this.usenetUrl = null;
    this.providerBytes = new Map();
    this.providerActiveAt = new Map();
    this.lastProviderSampleAt = 0;
    this.lastMissing = -1;
    this.lastErrors = -1;
    this.lastPositionMs = -1;
    this.lastPositionAt = 0;
    this.stalledSince = 0;
    this.seeking = false;
  }

  /**
   * snapshot: { aheadMs, durationMs, droppedFrames, fileSizeBytes, playWhenReady, buffering, ready,
   * positionMs, memory: { usedBytes, limitBytes }, native: { usedBytes, targetBytes } or null } or
   * null; live: Usenet totals or null.
   */
  sample(snapshot, { typeLabel = "", live = null, usenetUrl = null, now = Date.now() } = {}) {
    if (usenetUrl !== this.usenetUrl) {
      this.usenetUrl = usenetUrl;
      this.lastMissing = -1;
      this.lastErrors = -1;
      this.providerBytes.clear();
      this.providerActiveAt.clear();
      this.lastProviderSampleAt = 0;
    }
    const usenet = usenetUrl ? live : null;
    const stats = [stat("type", typeLabel), this.memoryStat(snapshot), this.bufferStat(snapshot)];
    const stalled = this.stalledStat(snapshot, usenet, now);
    if (stalled) stats.push(stalled);
    stats.push(this.bitrateStat(snapshot));
    if (usenet) {
      stats.push(...this.usenetStats(usenet, now));
      this.lastMissing = totals(usenet).missing;
      this.lastErrors = totals(usenet).errors;
    }
    stats.push(this.droppedStat(snapshot));
    return stats.filter(Boolean);
  }

  memoryStat(snapshot) {
    const used = Number(snapshot?.memory?.usedBytes);
    const limit = Number(snapshot?.memory?.limitBytes);
    if (!Number.isFinite(used) || used <= 0) return null;
    const usedMb = Math.round(used / MB);
    const limitMb = Number.isFinite(limit) && limit > 0 ? Math.round(limit / MB) : 0;
    const ratio = limitMb > 0 ? usedMb / limitMb : 0;
    const severity =
      ratio >= 0.9 ? Severity.DANGER : ratio >= 0.8 ? Severity.WARNING : Severity.NORMAL;
    const native = snapshot.native;
    // The webOS RAM buffer lives in the companion service, so the page heap alone hides it.
    const nativeText =
      native?.targetBytes > 0
        ? `   native ${Math.floor(native.usedBytes / MB)} / ${Math.floor(native.targetBytes / MB)} MB`
        : "";
    return stat(
      "memory",
      (limitMb > 0 ? `${usedMb} / ${limitMb} MB` : `${usedMb} MB`) + nativeText,
      severity
    );
  }

  bufferStat(snapshot) {
    if (!snapshot || !Number.isFinite(snapshot.aheadMs)) return null;
    const ahead = Math.max(0, snapshot.aheadMs) / 1000;
    this.bufferTotal += ahead;
    this.bufferSamples += 1;
    return stat(
      "buffer",
      `${fixed(ahead, 1)}s   avg ${fixed(this.bufferTotal / this.bufferSamples, 1)}s`,
      ahead < 5 ? Severity.WARNING : Severity.NORMAL
    );
  }

  // The file rate covers every track plus container overhead, as on Android.
  bitrateStat(snapshot) {
    const size = Number(snapshot?.fileSizeBytes);
    const duration = Number(snapshot?.durationMs);
    if (!(size > 0) || !(duration > 0)) return null;
    const bps = (size * 8) / (duration / 1000);
    return stat(
      "bitrate",
      `${fixed(bps / 1e6, 1)} Mbps file   ${fixed(size / (1024 * 1024 * 1024), 1)} GB`
    );
  }

  droppedStat(snapshot) {
    const dropped = Number(snapshot?.droppedFrames);
    if (!Number.isFinite(dropped)) return null;
    return stat("dropped", `${dropped} frames`, dropped > 0 ? Severity.WARNING : Severity.NORMAL);
  }

  usenetStats(live, now) {
    const sum = totals(live);
    const requested = sum.articles + sum.missing;
    const completion = requested > 0 ? (sum.articles * 100) / requested : null;
    const articles =
      completion == null ? "..." : `${fixed(completion, 1)}%  (${sum.missing} missing)`;
    const ttfb = averageTtfb(live);
    return [
      this.providerStat(live, now),
      live.rssBytes > 0
        ? stat(
            "u.memory",
            `${Math.floor(live.rssBytes / MB)} MB` +
              (live.memoryTarget
                ? `   target ${live.memoryTarget.mib} MB (${live.memoryTarget.profile})`
                : ""),
            Severity.NORMAL,
            { inSection: true }
          )
        : null,
      stat("articles", articles, sum.missing > 0 ? Severity.WARNING : Severity.NORMAL, {
        inSection: true
      }),
      ttfb != null
        ? stat(
            "ttfb",
            `${fixed(ttfb, 0)} ms`,
            ttfb >= SLOW_TTFB_MS ? Severity.WARNING : Severity.NORMAL,
            {
              inSection: true
            }
          )
        : null,
      this.errorStat(live)
    ].filter(Boolean);
  }

  providerStat(live, now) {
    const elapsedMs = this.lastProviderSampleAt > 0 ? now - this.lastProviderSampleAt : 0;
    this.lastProviderSampleAt = now;
    const asked = live.providers
      .filter((provider) => provider.articles + provider.missing > 0)
      .sort((left, right) => right.bytes - left.bytes);
    const showCompletion = asked.length > 1 && asked.some((provider) => provider.missing > 0);
    let parts = asked.map((provider) => {
      const previous = this.providerBytes.has(provider.server)
        ? this.providerBytes.get(provider.server)
        : provider.bytes;
      this.providerBytes.set(provider.server, provider.bytes);
      const received = provider.bytes - previous;
      if (received > 0) this.providerActiveAt.set(provider.server, now);
      const activeAt = this.providerActiveAt.get(provider.server);
      const active = activeAt != null && now - activeAt <= ACTIVE_PROVIDER_HOLD_MS;
      const requested = provider.articles + provider.missing;
      const completion =
        !showCompletion || requested <= 0
          ? ""
          : ` (${provider.missing === 0 ? 100 : Math.floor((provider.articles * 100) / requested)}%)`;
      const rate =
        received > 0 && elapsedMs > 0
          ? ` ${fixed((received * 1000) / elapsedMs / MB, 1)} MB/s`
          : "";
      return { name: this.providerName(provider.server) + rate, completion, active };
    });
    if (!parts.length) {
      const names = [
        ...new Set(live.providers.map((provider) => this.providerName(provider.server)))
      ];
      parts = names.map((name) => ({ name, completion: "", active: false }));
    }
    if (!parts.length) return null;
    let text = "";
    const highlights = [];
    parts.forEach(({ name, completion, active }, index) => {
      if (index > 0) text += "  •  ";
      if (active) highlights.push([text.length, text.length + name.length]);
      text += name + completion;
    });
    return stat("provider", text, Severity.NORMAL, { inSection: true, highlights });
  }

  errorStat(live) {
    const sum = totals(live);
    if (sum.errors <= 0) return null;
    const failing = live.providers.filter((provider) => provider.errors > 0);
    let who = null;
    if (live.providers.length > 1) {
      who =
        failing.length === 1
          ? this.providerName(failing[0].server)
          : failing
              .map((provider) => `${this.providerName(provider.server)} ${provider.errors}`)
              .join(", ") || null;
    }
    return stat(
      "nntp err",
      [String(sum.errors), who].filter(Boolean).join("  ·  "),
      Severity.WARNING,
      {
        inSection: true
      }
    );
  }

  stalledStat(snapshot, live, now) {
    const previousPosition = this.lastPositionMs;
    const elapsedMs = now - this.lastPositionAt;
    this.lastPositionMs = snapshot ? Number(snapshot.positionMs) : -1;
    this.lastPositionAt = now;
    if (!snapshot) {
      this.stalledSince = 0;
      this.seeking = false;
      return null;
    }
    if (previousPosition >= 0) {
      const moved = snapshot.positionMs - previousPosition;
      if (moved < -SEEK_SLACK_MS || moved > elapsedMs + SEEK_SLACK_MS) this.seeking = true;
    }
    const frozen =
      snapshot.ready && previousPosition >= 0 && snapshot.positionMs === previousPosition;
    const stuck = snapshot.playWhenReady && (snapshot.buffering || frozen);
    if (!stuck) {
      this.stalledSince = 0;
      if (snapshot.ready && snapshot.playWhenReady) this.seeking = false;
      return null;
    }
    if (!this.stalledSince) this.stalledSince = now;
    const seconds = (now - this.stalledSince) / 1000;
    const sum = live ? totals(live) : null;
    let reason;
    if (sum && this.lastMissing >= 0 && sum.missing > this.lastMissing) reason = "missing articles";
    else if (sum && this.lastErrors >= 0 && sum.errors > this.lastErrors)
      reason = "provider errors";
    else if (frozen) reason = "picture frozen, position not moving";
    else if (this.seeking && live) reason = "loading the new position from the provider";
    else if (this.seeking) reason = "loading the new position";
    else if (live) reason = "waiting on the Usenet provider";
    else reason = "waiting for data";
    const value = `${fixed(seconds, 0)}s  ·  ${reason}`;
    if (this.seeking && seconds < SEEK_STALL_SECONDS)
      return stat("seeking", value, Severity.WARNING);
    return stat("stalled", value, Severity.DANGER);
  }
}

function totals(live) {
  return (live?.providers || []).reduce(
    (sum, provider) => ({
      articles: sum.articles + provider.articles,
      missing: sum.missing + provider.missing,
      errors: sum.errors + provider.errors
    }),
    { articles: 0, missing: 0, errors: 0 }
  );
}

function averageTtfb(live) {
  const timed = (live?.providers || []).filter((provider) => provider.ttfbMs > 0);
  if (!timed.length) return null;
  return timed.reduce((sum, provider) => sum + provider.ttfbMs, 0) / timed.length;
}

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function renderValue(item) {
  if (!item.highlights.length) return escapeHtml(item.value);
  let html = "";
  let cursor = 0;
  item.highlights.forEach(([start, end]) => {
    html += escapeHtml(item.value.slice(cursor, start));
    html += `<span class="player-stats-hud-active">${escapeHtml(item.value.slice(start, end))}</span>`;
    cursor = end;
  });
  return html + escapeHtml(item.value.slice(cursor));
}

function renderRow(item) {
  return `<div class="player-stats-hud-row is-${item.severity}"><span class="player-stats-hud-label">${escapeHtml(
    item.label
  )}</span><span class="player-stats-hud-value">${renderValue(item)}</span></div>`;
}

export function renderPlayerStatsHud(stats = []) {
  let html = "";
  for (let index = 0; index < stats.length;) {
    if (stats[index].inSection) {
      let end = index;
      while (end < stats.length && stats[end].inSection) end += 1;
      html += `<div class="player-stats-hud-section">${stats.slice(index, end).map(renderRow).join("")}</div>`;
      index = end;
    } else {
      html += renderRow(stats[index]);
      index += 1;
    }
  }
  return html;
}

async function probeContentLength(url) {
  if (!/^https?:\/\//i.test(String(url || "")) || typeof fetch !== "function") return null;
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
  try {
    const response = await fetch(url, {
      method: "HEAD",
      cache: "no-store",
      signal: controller?.signal
    });
    const length = Number(response.headers?.get?.("content-length"));
    return Number.isFinite(length) && length > 0 ? length : null;
  } catch (_) {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function performanceMemory() {
  const memory = typeof performance !== "undefined" ? performance.memory : null;
  return memory
    ? { usedBytes: Number(memory.usedJSHeapSize), limitBytes: Number(memory.jsHeapSizeLimit) }
    : null;
}

/** #2291 test build: the saved buffer settings and what happened when the video started. */
export function bufferSetupStat({ requestedMb, connections, attempt, sample }) {
  const service = sample ? `service ${sample.flow.uptime}s` : "service no answer";
  return stat(
    "setup",
    `${requestedMb ? `${requestedMb} MB` : "auto"} x${connections}   ${attempt || "not tried"}   ${service}`
  );
}

/** #2291 test build: seconds of each step between pressing play and having the buffer. */
export function bufferTraceStat(trace) {
  if (!trace) return stat("steps", "none");
  const s = (ms) => (ms / 1000).toFixed(1);
  const { sentAt, warm, service } = trace;
  const list = warm
    ? `list ${s(sentAt - warm.at)} before, ready ${warm.ms < 0 ? "no" : s(warm.ms)}`
    : "list no";
  if (!service) return stat("steps", `${list}   service no answer`);
  return stat(
    "steps",
    `${list}   up ${s(sentAt - service.processAt)}   load ${s(service.bootMs)}   call ${s(service.receivedAt - sentAt)} + ${s(service.bootedAt - service.receivedAt)} + ${s(service.probedAt - service.bootedAt)} + ${s(service.createdAt - service.probedAt)}`
  );
}

/** #2291 test build: where the data stops between the source, the buffer, the conversion and the TV. */
export function flowStats(samples, sample) {
  if (!sample) return [];
  samples.push(sample);
  while (samples.length > 11) samples.shift();
  const first = samples[0];
  const seconds = (sample.at - first.at) / 1000;
  const rate = (read) =>
    seconds > 0 ? Math.max(0, Math.round(((read(sample) - read(first)) * 8) / 1e6 / seconds)) : 0;
  const { flow, audio } = sample;
  const source = rate((item) => item.flow.received);
  const served = rate((item) => item.flow.served);
  const converted = rate((item) => item.audio.sent);
  // Part of the sampled time spent at each step of the conversion.
  const share = (step) => {
    const ms = audio.spent[step] - (first.audio.spent ? first.audio.spent[step] : 0);
    return `${seconds > 0 ? Math.max(0, Math.round(ms / 10 / seconds)) : 0}%`;
  };
  // cpuMs over the sampled time: 100% is one full core, all the service can use for this.
  const cpu = seconds > 0 ? Math.round((sample.flow.cpuMs - first.flow.cpuMs) / 10 / seconds) : 0;
  return [
    stat("cpu 10s", `service ${cpu}%   ${flow.rssMb} MB   ahead ${flow.aheadMb} MB`),
    stat(
      "ram",
      (flow.bufferMb && !flow.reason
        ? `${flow.bufferMb} MB   x${flow.connections}`
        : `off   ${flow.reason || "not used"}`) +
        (flow.freeMb >= 0 ? `   ${flow.freeMb} MB free at start` : "") +
        (flow.answeredMs >= 0 ? `   link ${(flow.answeredMs / 1000).toFixed(1)}s` : "")
    ),
    stat("flow 10s", `source ${source}   ram out ${served}   converted ${converted} Mbps`),
    ...(audio.format && audio.spent
      ? [
          stat("encoder", `busy ${share("busy")}   waits ${share("idle")}`),
          stat(
            "waits",
            `source ${share("source")}   pace ${share("pace")}   output ${share("output")}   frames ${share("frames")}   tv ${share("player")}   lag ${share("lag")}`
          )
        ]
      : []),
    stat("dts", dtsProbeSummary()),
    stat("audio", `${audio.format ? `converting ${audio.format}` : "original"}   ${audio.error}`)
  ];
}

/** Player screen methods: the HUD's button state, lifecycle and sampling loop. */
export const PlayerStatsHudMethods = {
  isPlayerStatsHudButtonAvailable() {
    return DeviceLocalPlayerPreferences.isPlayerStatsHudButtonEnabled();
  },
  isPlayerStatsHudEnabled() {
    return (
      this.isPlayerStatsHudButtonAvailable() &&
      DeviceLocalPlayerPreferences.isPlayerStatsHudActive()
    );
  },
  togglePlayerStatsHud() {
    if (!this.isPlayerStatsHudButtonAvailable()) return;
    DeviceLocalPlayerPreferences.setPlayerStatsHudActive(
      !DeviceLocalPlayerPreferences.isPlayerStatsHudActive()
    );
    this.syncPlayerStatsHud();
  },
  playerStatsSnapshot() {
    const positionSeconds = Number(this.getPlaybackCurrentSeconds?.() || 0);
    const durationSeconds = Number(this.getPlaybackDurationSeconds?.() || 0);
    const bufferedSeconds = this.getPlaybackBufferedSeconds?.();
    const video = PlayerController.video;
    const usingAvPlay = PlayerController.isUsingAvPlay?.() === true;
    const quality = !usingAvPlay ? video?.getVideoPlaybackQuality?.() : null;
    const buffering = Boolean(this.isBufferingForPauseOverlay?.());
    const stream = this.getCurrentStreamCandidate?.() || {};
    const hintedSize = Number(
      stream.behaviorHints?.videoSize ||
        stream.raw?.behaviorHints?.videoSize ||
        stream.videoSize ||
        stream.raw?.videoSize
    );
    return {
      aheadMs:
        bufferedSeconds == null || !Number.isFinite(Number(bufferedSeconds))
          ? NaN
          : Math.max(0, (Number(bufferedSeconds) - positionSeconds) * 1000),
      durationMs: durationSeconds > 0 ? durationSeconds * 1000 : -1,
      droppedFrames: quality ? Number(quality.droppedVideoFrames || 0) : NaN,
      fileSizeBytes: hintedSize > 0 ? hintedSize : this.playerStatsProbedSize || null,
      playWhenReady: !this.paused,
      buffering,
      ready: Boolean(this.hasPresentedPlaybackFrame) && !buffering,
      positionMs: Math.round(positionSeconds * 1000),
      memory: performanceMemory()
    };
  },
  playerStatsTypeLabel() {
    const stream = this.getCurrentStreamCandidate?.() || {};
    const url = String(this.activePlaybackUrl || stream.url || "");
    return streamTypeLabel({
      usenet: UsenetResolver.isUsenetStream(stream),
      torrent: Boolean(this.currentEngineFsStream),
      server: Boolean(stream.serverPlayback || stream.raw?.serverPlayback),
      cloud: String(this.params?.itemType || "").toLowerCase() === "cloud",
      local: /^(file:|content:|\/)/i.test(url),
      addonName: stream.addonName || stream.raw?.addonName || ""
    });
  },
  syncPlayerStatsHud() {
    const shouldShow =
      Boolean(this.container) && this.isPlayerStatsHudEnabled() && !this.isStartupErrorVisible?.();
    if (!shouldShow) {
      this.stopPlayerStatsHud();
      return;
    }
    if (this.playerStatsHudTimer || this.playerStatsHudStarting) return;
    this.startPlayerStatsHud();
  },
  startPlayerStatsHud() {
    const token = (this.playerStatsHudToken || 0) + 1;
    this.playerStatsHudToken = token;
    this.playerStatsHudStarting = true;
    this.playerStatsSampler = new PlayerStatsSampler();
    this.playerStatsProbedSize = null;
    const flowSamples = [];
    const alive = () => this.playerStatsHudToken === token;
    const startedAt = Date.now();
    // Hold off until playback runs so the first samples are not startup noise (Android parity).
    const waitForPlayback = () => {
      if (!alive()) return;
      if (!this.hasPresentedPlaybackFrame && Date.now() - startedAt < READY_WAIT_MS) {
        this.playerStatsHudTimer = setTimeout(waitForPlayback, 250);
        return;
      }
      this.playerStatsHudTimer = setTimeout(async () => {
        if (!alive()) return;
        const snapshot = this.playerStatsSnapshot();
        if (!(snapshot.fileSizeBytes > 0)) {
          // Only some addons send videoSize, so ask the server once when nothing upstream knew it.
          this.playerStatsProbedSize = await probeContentLength(this.activePlaybackUrl);
        }
        this.playerStatsHudStarting = false;
        tick();
      }, FIRST_SAMPLE_DELAY_MS);
    };
    const tick = async () => {
      if (!alive()) return;
      const stream = this.getCurrentStreamCandidate?.() || {};
      const usenetUrl = UsenetResolver.isUsenetStream(stream)
        ? String(this.activePlaybackUrl || "")
        : null;
      const live = usenetUrl ? await UsenetResolver.liveStats(usenetUrl) : null;
      const native = await WebOsPlaybackBuffer.status(
        PlayerController.webOsPlaybackBufferSessionId
      );
      const diagnostics = await WebOsPlaybackBuffer.diagnostics();
      if (!alive()) return;
      const stats = this.playerStatsSampler.sample(
        { ...this.playerStatsSnapshot(), native },
        {
          typeLabel: this.playerStatsTypeLabel(),
          live,
          usenetUrl
        }
      );
      stats.push(
        bufferSetupStat({
          requestedMb: WebOsPlaybackBuffer.isAuto() ? 0 : WebOsPlaybackBuffer.getRequestedMb(),
          connections: WebOsPlaybackBuffer.getConnections(),
          attempt: WebOsPlaybackBuffer.lastAttempt,
          sample: diagnostics
        })
      );
      stats.push(bufferTraceStat(WebOsPlaybackBuffer.lastTrace));
      stats.push(...flowStats(flowSamples, diagnostics && { ...diagnostics, at: Date.now() }));
      this.renderPlayerStatsHud(stats);
      this.playerStatsHudTimer = setTimeout(tick, SAMPLE_INTERVAL_MS);
    };
    waitForPlayback();
  },
  renderPlayerStatsHud(stats) {
    if (!this.container) return;
    let node = this.playerStatsHudNode;
    if (!node || !node.isConnected) {
      node = document.createElement("div");
      node.className = "player-stats-hud";
      node.setAttribute("aria-hidden", "true");
      this.container.appendChild(node);
      this.playerStatsHudNode = node;
    }
    // Android shows the HUD only while the player has no error.
    node.hidden = Boolean(this.isStartupErrorVisible?.());
    node.innerHTML = renderPlayerStatsHud(stats);
  },
  stopPlayerStatsHud() {
    this.playerStatsHudToken = (this.playerStatsHudToken || 0) + 1;
    this.playerStatsHudStarting = false;
    if (this.playerStatsHudTimer) clearTimeout(this.playerStatsHudTimer);
    this.playerStatsHudTimer = null;
    this.playerStatsHudNode?.remove();
    this.playerStatsHudNode = null;
  }
};
