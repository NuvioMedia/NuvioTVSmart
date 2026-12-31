import * as internals from "./settingsScreenContext.js";
import { renderPlaybackGroups } from "./settingsScreenPlaybackMarkup-01-general.js";
import { renderPlaybackInterfaceBody } from "./settingsScreenPlaybackMarkup-03-interface.js";
import { renderPlaybackAudioBody } from "./settingsScreenPlaybackMarkup-02-audio.js";
import { renderPlaybackSubtitleBody } from "./settingsScreenPlaybackMarkup-04-subtitles.js";
import { renderPlaybackP2pBody } from "./settingsScreenPlaybackMarkup-05-p2p.js";

export function renderPlaybackSectionMarkup(model) {
  const { TorrentSettingsStore, P2pCacheService, TizenCapabilities, DeviceLocalPlayerPreferences, WebOsPlaybackBuffer, SECTION_META, t } =
    internals;
  const expanded = this.expandedSections.playback;
  const torrentSettings = model.torrent || TorrentSettingsStore.get();
  const tizenP2pUnsupported = TizenCapabilities.isP2pUnsupported();
  const p2pUnavailableSubtitle = tizenP2pUnsupported
    ? t("settings_p2p_unsupported_subtitle", {}, "Not supported on this TV.")
    : t("settings_p2p_subtitle");
  const groups = renderPlaybackGroups.call(this, model);
  const interfaceBody = renderPlaybackInterfaceBody.call(this, model);
  const audioBody = renderPlaybackAudioBody.call(this, model);
  const subtitleBody = renderPlaybackSubtitleBody.call(this, model);
  const p2pBody = renderPlaybackP2pBody.call(this, model, {
    torrentSettings,
    tizenP2pUnsupported,
    p2pUnavailableSubtitle,
    p2pCacheSupported: P2pCacheService.supportsCacheControls(),
    p2pCacheClearing: Boolean(this.p2pCacheClearing),
    p2pCacheClearedBytes: this.p2pCacheClearedBytes ?? null,
    p2pCacheState: this.p2pCacheState || null
  });
  const bufferSupported = Boolean(WebOsPlaybackBuffer?.isSupported?.());
  const bufferMb = bufferSupported ? Number(DeviceLocalPlayerPreferences?.getWebOsPlaybackBufferMb?.() || 0) : 0;
  const initialBufferSeconds = bufferSupported ? DeviceLocalPlayerPreferences.getWebOsInitialBufferSeconds() : 0;
  const parallelConnections = bufferSupported && DeviceLocalPlayerPreferences.isWebOsParallelConnectionsEnabled();
  const bufferBody = bufferSupported
    ? `
          <div class="settings-stack">
            ${this.renderActionRow({
              focusKey: "playback:bufferSize",
              title: t("playback_buffer_target", {}, "Target Buffer Size"),
              subtitle: t(
                "playback_webos_buffer_sub",
                {},
                "RAM read-ahead buffer for direct MKV/MP4 playback on webOS 5 and newer. Pick 64, 128 or 256 MB for high-bitrate files; Auto keeps the TV's default. Memory is checked on the TV and lowered when little is free. Applies from the next video."
              ),
              value: bufferMb ? `${bufferMb} MB` : t("playback_buffer_auto", {}, "Auto")
            })}
            ${this.renderActionRow({
              focusKey: "playback:initialBuffer",
              title: t("playback_buffer_initial", {}, "Initial Buffer"),
              subtitle: t("playback_buffer_initial_sub"),
              value: initialBufferSeconds ? `${initialBufferSeconds}s` : t("playback_buffer_auto", {}, "Auto")
            })}
            ${this.renderToggleRow({
              focusKey: "playback:parallelConnections",
              title: t("playback_net_parallel", {}, "Parallel Connections"),
              subtitle: t(
                "playback_net_parallel_sub",
                {},
                "Use multiple connections in parallel for fetching streams. Activate when you experience buffering although your download speed is definitely more than sufficient."
              ),
              checked: parallelConnections
            })}
            ${
              parallelConnections
                ? this.renderActionRow({
                    focusKey: "playback:connectionCount",
                    title: t("playback_net_connection_count", {}, "Connection Count"),
                    subtitle: t(
                      "playback_net_connection_count_sub",
                      {},
                      "Number of parallel TCP connections. Higher values increase memory usage and throughput but with diminishing returns."
                    ),
                    value: String(DeviceLocalPlayerPreferences.getWebOsParallelConnectionCount())
                  })
                : ""
            }
          </div>
        `
    : "";
  return `
          ${this.renderSectionHeader(SECTION_META.find((item) => item.id === "playback"))}
          <div class="settings-group-card settings-group-card-fill">
            <div class="settings-stack">
              ${this.renderCollapsibleRow({
                focusKey: "playback:toggle:stream",
                leadingIcon: "playlist_play",
                title: t("playback_section_stream_selection"),
                subtitle: t("playback_section_stream_selection_desc"),
                expanded: Boolean(expanded.stream),
                bodyHtml: groups.stream
              })}
              ${this.renderCollapsibleRow({
                focusKey: "playback:toggle:upNext",
                leadingIcon: "skip_next",
                title: t("playback_section_up_next"),
                subtitle: t("playback_section_up_next_desc"),
                expanded: Boolean(expanded.upNext),
                bodyHtml: groups.upNext
              })}
              ${this.renderCollapsibleRow({
                focusKey: "playback:toggle:skip",
                leadingIcon: "fast_forward",
                title: t("playback_section_skip"),
                subtitle: t("playback_section_skip_desc"),
                expanded: Boolean(expanded.skip),
                bodyHtml: groups.skip
              })}
              ${this.renderCollapsibleRow({
                focusKey: "playback:toggle:interface",
                leadingIcon: "tune",
                title: t("settings.playback.groups.interface.title"),
                subtitle: t("settings.playback.groups.interface.subtitle"),
                expanded: Boolean(expanded.interface),
                bodyHtml: interfaceBody
              })}
              ${this.renderCollapsibleRow({
                focusKey: "playback:toggle:audio",
                leadingIcon: "volume_up",
                title: t("settings.playback.groups.audio.title"),
                subtitle: t("settings.playback.groups.audio.subtitle"),
                expanded: Boolean(expanded.audio),
                bodyHtml: audioBody
              })}
              ${this.renderCollapsibleRow({
                focusKey: "playback:toggle:subtitles",
                leadingIcon: "subtitles",
                title: t("settings.playback.groups.subtitles.title"),
                subtitle: t("settings.playback.groups.subtitles.subtitle"),
                expanded: Boolean(expanded.subtitles),
                bodyHtml: subtitleBody
              })}
              ${
                bufferSupported
                  ? this.renderCollapsibleRow({
                      focusKey: "playback:toggle:buffer",
                      leadingIcon: "memory",
                      title: t("playback_section_buffer_network", {}, "Buffer & Network"),
                      subtitle: t(
                        "playback_section_buffer_network_desc",
                        {},
                        "How much content to keep in memory and how to fetch streams."
                      ),
                      expanded: Boolean(expanded.buffer),
                      bodyHtml: bufferBody
                    })
                  : ""
              }
              ${this.renderCollapsibleRow({
                focusKey: "playback:toggle:p2p",
                leadingIcon: "share",
                title: t("settings_p2p_title"),
                subtitle: t("settings_p2p_subtitle"),
                expanded: Boolean(expanded.p2p),
                bodyHtml: p2pBody
              })}
            </div>
          </div>
        `;
}
