import { Router } from "../../navigation/routerState.js";

import { ScreenUtils } from "../../navigation/screen.js";

import { addonRepository } from "../../../data/repository/addonRepository.js";

import { LocalStore } from "../../../core/storage/localStore.js";

import { SessionStore } from "../../../core/storage/sessionStore.js";

import { TmdbSettingsStore } from "../../../data/local/tmdbSettingsStore.js";

import { HomeCatalogStore } from "../../../data/local/homeCatalogStore.js";

import { accentColorForTheme, ThemeStore } from "../../../data/local/themeStore.js";

import { MemberAccessRepository } from "../../../data/remote/supabase/memberAccessRepository.js";

import { ThemeManager } from "../../theme/themeManager.js";

import { ThemeColors } from "../../theme/themeColors.js";

import { availableThemeIds, resolveThemeName } from "../../theme/themeAccess.js";

import { renderMemberBrandWordmark } from "../../components/memberBrandWordmark.js";

import { PlayerSettingsStore } from "../../../data/local/playerSettingsStore.js";

import {
  SUBTITLE_VERTICAL_OFFSET_DEFAULT,
  SUBTITLE_VERTICAL_OFFSET_MAX,
  SUBTITLE_VERTICAL_OFFSET_MIN,
  normalizeSubtitleVerticalOffset
} from "../../../core/player/subtitleVerticalOffset.js";

import {
  SUBTITLE_TEXT_OPACITY_MAX,
  SUBTITLE_TEXT_OPACITY_MIN,
  SUBTITLE_TEXT_OPACITY_STEP,
  normalizeSubtitleTextOpacity
} from "../../../core/player/subtitleTextOpacity.js";

import { TorrentSettingsStore } from "../../../data/local/torrentSettingsStore.js";

import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";

import { ExperienceModeStore } from "../../../data/local/experienceModeStore.js";

import { MdbListSettingsStore } from "../../../data/local/mdbListSettingsStore.js";

import { AnimeSkipSettingsStore } from "../../../data/local/animeSkipSettingsStore.js";

import {
  DEBRID_SETTINGS_DEFAULTS,
  DEBRID_SORT_PROFILES,
  DEBRID_STREAM_AUDIO_CHANNELS,
  DEBRID_STREAM_AUDIO_TAGS,
  DEBRID_STREAM_ENCODES,
  DEBRID_STREAM_LANGUAGES,
  DEBRID_STREAM_QUALITIES,
  DEBRID_STREAM_RESOLUTIONS,
  DEBRID_STREAM_VISUAL_TAGS,
  DEFAULT_STREAM_PREFERENCES,
  normalizeDebridStreamPreferences,
  DebridSettingsStore
} from "../../../data/local/debridSettingsStore.js";

import { StreamBadgeSettingsStore } from "../../../data/local/streamBadgeSettingsStore.js";

import { DebridApi } from "../../../data/remote/api/debridApi.js";

import { DEBRID_AUTH_METHODS, DebridProviders } from "../../../core/debrid/debridProviders.js";

import { DEBRID_DEVICE_AUTH_STATUS, DebridDeviceAuthService } from "../../../core/debrid/debridDeviceAuthService.js";

import { ProfileManager } from "../../../core/profile/profileManager.js";

import { AuthManager } from "../../../core/auth/authManager.js";

import { SupabaseApi } from "../../../data/remote/supabase/supabaseApi.js";

import { Platform } from "../../../platform/index.js";

import { TizenCapabilities } from "../../../platform/tizen/tizenCapabilities.js";

import { isFastHorizontalNavigationEnabled } from "../../../platform/sharedKeys.js";

import { CW_DISPLAY_SNAPSHOT_KEY, CW_ENRICHMENT_CACHE_KEY } from "../home/homeConstants.js";

import { I18n } from "../../../i18n/index.js";

import { isContentRtl } from "../../../core/util/contentTextDirection.js";

import { PluginManager } from "../../../core/player/pluginManager.js";

import { QrCodeGenerator } from "../../../core/qr/qrCodeGenerator.js";

import { TraktAuthService } from "../../../data/repository/traktAuthService.js";

import { mdbListRepository } from "../../../data/repository/mdbListRepository.js";

import {
  getStreamBadgePreviewSections,
  normalizeStreamBadgeChipColor,
  STREAM_BADGE_IMPORT_LIMIT
} from "../../../core/streams/streamBadgeRules.js";

import {
  TRAKT_CONTINUE_WATCHING_DAYS_CAP_ALL,
  TraktLibrarySourceMode,
  TraktSettingsStore,
  WatchProgressSource
} from "../../../data/local/traktSettingsStore.js";

import {
  activateLegacySidebarAction,
  bindRootSidebarEvents,
  getRootSidebarNodes,
  getRootSidebarSelectedNode,
  getSidebarProfileState,
  isModernSidebarBlurAvailable,
  isSelectedSidebarAction,
  isRootSidebarNode,
  renderRootSidebar,
  setModernSidebarExpanded,
  setLegacySidebarExpanded
} from "../../components/sidebarNavigation.js";

import { renderLoadingIndicator } from "../../components/loadingIndicator.js";

import { getLatestAppUpdate } from "../../../core/update/appUpdateService.js";

import { showAppUpdatePrompt } from "../../components/appUpdatePrompt.js";

import { normalizeSelectableSubtitleLanguageCode } from "./settingsScreenHelpers-06-debrid-rule-rows.js";
import { translateOptionLabel, t, clamp } from "./settingsScreenHelpers-04-row-icons.js";
import { PREFERRED_SUBTITLE_LANGUAGE_OPTIONS } from "./settingsScreenHelpers-02-available-languages.js";
import { updateSettingsScrollIndicators } from "./settingsScreenHelpers-08-update-settings-scroll-indicators.js";
import {
  SETTINGS_RAIL_SCROLL_DAMPING_RATIO,
  SETTINGS_RAIL_SCROLL_STIFFNESS,
  SETTINGS_RAIL_SCROLL_TARGET_RATIO
} from "./settingsScreenHelpers-01-settings-ui-state-key.js";

export function normalizeTmdbLanguageCode(language) {
  const code = String(language ?? "")
    .trim()
    .replace(/_/g, "-");
  if (!code) {
    return "en";
  }

  switch (code.toLowerCase()) {
    case "en":
    case "en-us":
      return "en";
    case "en-au":
      return "en-AU";
    case "en-ca":
      return "en-CA";
    case "en-gb":
      return "en-GB";
    case "it-it":
      return "it";
    case "es-es":
      return "es";
    case "pt-pt":
      return "pt";
    default:
      return code.toLowerCase();
  }
}

export function labelForSubtitlePlaybackLanguage(language) {
  const normalized = normalizeSelectableSubtitleLanguageCode(language);
  return translateOptionLabel(
    PREFERRED_SUBTITLE_LANGUAGE_OPTIONS.find((item) => String(item.id) === normalized),
    normalized === "off"
      ? "Off"
      : normalized === "forced"
        ? t("settings.playback.useForcedSubtitles.title", {}, "Use forced subtitles")
        : normalized === "system"
          ? t("common.system")
          : String(language || "system")
  );
}

export function subtitleLanguageOptionCode(option) {
  const normalized = normalizeSelectableSubtitleLanguageCode(option?.id);
  if (!normalized || normalized === "off") {
    return "";
  }
  return normalized.toUpperCase();
}

export function renderModeLabel(value) {
  return String(value || "native").toLowerCase() === "html" ? t("common.htmlOverlay") : t("common.native");
}

export function escapeSelector(value) {
  return String(value ?? "").replace(/["\\]/g, "\\$&");
}

export function plannedSubtitle(subtitle) {
  return subtitle ? t("common.comingSoonWithContext", { subject: subtitle }) : t("common.comingSoon");
}

export function focusKeySelector(selector, key) {
  return `${selector}[data-focus-key="${escapeSelector(String(key))}"]`;
}

export function isSettingsActivateEvent(event) {
  const code = Number(event?.keyCode || event?.which || 0);
  const key = String(event?.key || "");
  return code === 13 || code === 23 || key === "Enter" || key === "NumpadEnter" || key === "OK" || key === "Select";
}

export function scrollIntoNearestView(node) {
  if (!node || typeof node.scrollIntoView !== "function") {
    return;
  }
  try {
    node.scrollIntoView({
      block: "nearest",
      inline: "nearest"
    });
  } catch (_) {
    node.scrollIntoView();
  }
}

export function getScrollMax(node, axis = "y") {
  if (!node) {
    return 0;
  }
  return Math.max(0, axis === "x" ? node.scrollWidth - node.clientWidth : node.scrollHeight - node.clientHeight);
}

export function getScrollPosition(node, axis = "y") {
  return Number(axis === "x" ? node?.scrollLeft || 0 : node?.scrollTop || 0);
}

export function setScrollPosition(node, value, axis = "y") {
  if (!node) {
    return;
  }
  if (axis === "x") {
    node.scrollLeft = value;
    return;
  }
  node.scrollTop = value;
}

export function animateSettingsScroll(container, nextPosition, axis = "y", options = {}) {
  if (!container) {
    return;
  }

  const target = Math.round(Number(nextPosition) || 0);
  const stateKey = axis === "x" ? "_settingsSpringStateX" : "_settingsSpringStateY";
  const activeFlagKey = axis === "x" ? "_settingsSpringActiveX" : "_settingsSpringActiveY";
  const frameKey = axis === "x" ? "settingsScrollAnimationFrameX" : "settingsScrollAnimationFrameY";

  // Constrained sets snap, like Home: on a 2019 Tizen set the spring cost a
  // 10 ms composite on each of its ~11 frames, for every key in Settings.
  const snap = Boolean(globalThis.document?.body?.classList?.contains("performance-constrained"));
  if (snap || typeof requestAnimationFrame !== "function") {
    const existing = container[stateKey];
    if (existing?.raf && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(existing.raf);
    }
    if (container[frameKey] && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(container[frameKey]);
    }
    container[stateKey] = null;
    container[frameKey] = null;
    container[activeFlagKey] = false;
    const maxScroll = Number.isFinite(Number(options?.maxScroll)) ? Number(options.maxScroll) : getScrollMax(container, axis);
    setScrollPosition(container, target, axis);
    updateSettingsScrollIndicators(container, { position: target, maxScroll, axis });
    return;
  }

  const maxScroll = Number.isFinite(Number(options?.maxScroll)) ? Number(options.maxScroll) : getScrollMax(container, axis);
  const existing = container[stateKey];
  if (existing?.raf) {
    existing.target = target;
    existing.maxScroll = maxScroll;
    return;
  }

  const startPosition = getScrollPosition(container, axis);
  if (Math.abs(target - startPosition) < 1) {
    setScrollPosition(container, target, axis);
    updateSettingsScrollIndicators(container, { position: target, maxScroll, axis });
    return;
  }

  const isTvRuntime = Boolean(Platform?.isTizen?.() || Platform?.isWebOS?.());
  const stiffness = isTvRuntime ? 1100 : SETTINGS_RAIL_SCROLL_STIFFNESS;
  const dampingRatio = isTvRuntime ? 1.0 : SETTINGS_RAIL_SCROLL_DAMPING_RATIO;
  const precision = isTvRuntime ? 2 : 1;
  const velocityEpsilon = isTvRuntime ? 55 : 12;
  const damping = 2 * dampingRatio * Math.sqrt(stiffness);
  const frame =
    (container._settingsIndicatorFrame?.isConnected !== false ? container._settingsIndicatorFrame : null) ||
    container.closest?.(".settings-content-frame, .settings-trakt-scroll-frame, .settings-horizontal-scroll-frame") ||
    null;

  const state = {
    raf: null,
    position: startPosition,
    velocity: 0,
    target,
    lastTime: performance.now(),
    lastWritten: Math.round(startPosition),
    maxScroll,
    frame,
    stiffness,
    damping,
    precision,
    velocityEpsilon
  };

  container[stateKey] = state;
  container[activeFlagKey] = true;

  const step = (now) => {
    if (container.isConnected === false) {
      container[stateKey] = null;
      container[frameKey] = null;
      container[activeFlagKey] = false;
      return;
    }

    const deltaSeconds = Math.min(0.034, Math.max(0.001, (now - state.lastTime) / 1000));
    state.lastTime = now;

    const subSteps = Math.max(1, Math.ceil(deltaSeconds / 0.004));
    const stepSeconds = deltaSeconds / subSteps;
    for (let i = 0; i < subSteps; i += 1) {
      const displacement = state.position - state.target;
      const acceleration = -state.stiffness * displacement - state.damping * state.velocity;
      state.velocity += acceleration * stepSeconds;
      state.position += state.velocity * stepSeconds;
    }

    const settled = Math.abs(state.position - state.target) <= state.precision && Math.abs(state.velocity) <= state.velocityEpsilon;

    if (!settled) {
      const nextRounded = Math.round(state.position);
      if (nextRounded !== state.lastWritten) {
        state.lastWritten = nextRounded;
        setScrollPosition(container, nextRounded, axis);
        updateSettingsScrollIndicators(container, {
          position: nextRounded,
          maxScroll: state.maxScroll,
          axis,
          frame: state.frame
        });
      }
      state.raf = requestAnimationFrame(step);
      container[frameKey] = state.raf;
    } else {
      if (state.lastWritten !== state.target) {
        setScrollPosition(container, state.target, axis);
      }
      container[stateKey] = null;
      container[frameKey] = null;
      container[activeFlagKey] = false;
      updateSettingsScrollIndicators(container, {
        position: state.target,
        maxScroll: state.maxScroll,
        axis,
        frame: state.frame
      });
    }
  };

  state.raf = requestAnimationFrame(step);
  container[frameKey] = state.raf;
}

export function scrollSettingsNodeIntoContainer(node, container, axis = "y") {
  if (!node || !container) {
    return;
  }

  const maxScroll = getScrollMax(container, axis);
  if (maxScroll <= 0) {
    updateSettingsScrollIndicators(container, { position: 0, maxScroll: 0, axis });
    return;
  }

  const containerRect = container.getBoundingClientRect();
  const nodeRect = node.getBoundingClientRect();
  const containerSize = axis === "x" ? container.clientWidth : container.clientHeight;
  const nodeStart = axis === "x" ? nodeRect.left - containerRect.left : nodeRect.top - containerRect.top;
  const nodeSize = axis === "x" ? nodeRect.width || node.offsetWidth || 0 : nodeRect.height || node.offsetHeight || 0;
  const itemCenterInViewport = nodeStart + nodeSize / 2;
  const targetCenter = containerSize * SETTINGS_RAIL_SCROLL_TARGET_RATIO;
  const currentPosition = getScrollPosition(container, axis);
  const nextPosition = Math.round(clamp(currentPosition + itemCenterInViewport - targetCenter, 0, maxScroll));

  const stateKey = axis === "x" ? "_settingsSpringStateX" : "_settingsSpringStateY";
  if (Math.abs(currentPosition - nextPosition) < 1 && !container[stateKey]?.raf) {
    updateSettingsScrollIndicators(container, { position: currentPosition, maxScroll, axis });
    return;
  }
  animateSettingsScroll(container, nextPosition, axis, { maxScroll });
}

export function scrollSettingsContentItem(node) {
  if (!node) {
    return;
  }

  const dialogContainer = node.closest?.(".settings-dialog-list");
  if (dialogContainer) {
    scrollSettingsNodeIntoContainer(node, dialogContainer, "y");
    return;
  }

  const horizontalContainer = node.closest?.(".settings-theme-row");
  if (horizontalContainer) {
    scrollSettingsNodeIntoContainer(node, horizontalContainer, "x");
  }

  const verticalContainer = node.closest?.(".settings-content, .settings-group-card-fill, .settings-trakt-scroll-area, .supporters-list");
  if (verticalContainer) {
    scrollSettingsNodeIntoContainer(node, verticalContainer, "y");
    return;
  }

  scrollIntoNearestView(node);
}
