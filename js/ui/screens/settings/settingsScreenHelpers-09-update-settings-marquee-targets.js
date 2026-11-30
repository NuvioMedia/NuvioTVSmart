import { Router } from "../../navigation/routerState.js";
import { focusWithoutScroll } from "../../navigation/focusWithoutScroll.js";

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

import {
  SETTINGS_MARQUEE_VELOCITY_PX_PER_SECOND,
  SETTINGS_RAIL_SCROLL_TARGET_RATIO,
  SETTINGS_RAIL_SCROLL_DAMPING_RATIO,
  SETTINGS_RAIL_SCROLL_STIFFNESS
} from "./settingsScreenHelpers-01-settings-ui-state-key.js";
import { clamp, t } from "./settingsScreenHelpers-04-row-icons.js";

const SETTINGS_RAIL_HORIZONTAL_EDGE_PADDING = 24;

export function updateSettingsMarqueeTargets(root) {
  root?.querySelectorAll?.(".settings-nav-label").forEach((label) => {
    const wasMarqueeActive = Boolean(label._settingsMarqueeAnimation || label.classList.contains("is-marquee-active"));
    if (wasMarqueeActive) {
      label._settingsMarqueeAnimation?.cancel?.();
      label._settingsMarqueeAnimation = null;
      label.classList.remove("is-marquee-active");
      label.style.transform = "";
      label.style.removeProperty("--settings-marquee-gap");
      if (label.dataset.marqueeText !== undefined) {
        label.textContent = label.dataset.marqueeText;
      }
    }

    const originalText = label.dataset.marqueeText || String(label.textContent || "");
    if (label.dataset.marqueeText !== originalText) {
      label.dataset.marqueeText = originalText;
    }
    const textIsRtl = isContentRtl(originalText);
    const nextDir = textIsRtl ? "rtl" : "ltr";
    if (label.getAttribute("dir") !== nextDir) {
      label.setAttribute("dir", nextDir);
    }

    const item = label.closest(".settings-nav-item");
    if (!item?.classList.contains("focused")) {
      return;
    }

    const textWidth = Number(label.scrollWidth || 0);
    const viewportWidth = Number(label.clientWidth || 0);
    if (textWidth <= viewportWidth + 1) {
      return;
    }

    const spacing = Math.max(24, viewportWidth / 3);
    const distance = textWidth + spacing;
    const travelMs = (distance / SETTINGS_MARQUEE_VELOCITY_PX_PER_SECOND) * 1000;

    label.style.setProperty("--settings-marquee-gap", `${spacing}px`);
    label.classList.add("is-marquee-active");
    if (typeof label.animate === "function") {
      label._settingsMarqueeAnimation = label.animate(
        [{ transform: "translateX(0)" }, { transform: `translateX(${textIsRtl ? distance : -distance}px)` }],
        {
          duration: travelMs,
          iterations: Infinity,
          easing: "linear"
        }
      );
    }
  });
}

export function scrollSettingsRailItem(node, options = {}) {
  const rail = node?.closest?.(".settings-sidebar");
  if (!rail || !node) {
    return;
  }

  // HORIZON lays the rail out as a row, so the same helper has to scroll on x.
  const horizontal = rail.scrollWidth > rail.clientWidth + 1;
  const clientSize = horizontal ? rail.clientWidth || 0 : rail.clientHeight || 0;
  const maxScroll = Math.max(0, horizontal ? rail.scrollWidth - clientSize : rail.scrollHeight - clientSize);
  if (!clientSize || maxScroll <= 0) {
    return;
  }

  const railRect = rail.getBoundingClientRect();
  const itemRect = node.getBoundingClientRect();
  const current = Number(horizontal ? rail.scrollLeft : rail.scrollTop) || 0;
  let next;
  if (horizontal) {
    // Android's LazyRow only moves when the focused tab is clipped by an edge.
    const itemStart = itemRect.left - railRect.left;
    const itemEnd = itemStart + (itemRect.width || node.offsetWidth || 0);
    if (itemEnd > clientSize) {
      next = current + itemEnd - clientSize + SETTINGS_RAIL_HORIZONTAL_EDGE_PADDING;
    } else if (itemStart < 0) {
      next = current + itemStart - SETTINGS_RAIL_HORIZONTAL_EDGE_PADDING;
    } else {
      next = current;
    }
  } else {
    const itemCenterInViewport = itemRect.top - railRect.top + (itemRect.height || node.offsetHeight || 0) / 2;
    const targetCenter = clientSize * SETTINGS_RAIL_SCROLL_TARGET_RATIO;
    next = current + itemCenterInViewport - targetCenter;
  }
  const nextPosition = Math.round(clamp(next, 0, maxScroll));

  const stateKey = horizontal ? "_settingsRailSpringStateX" : "_settingsRailSpringStateY";
  if (Math.abs(current - nextPosition) < 1 && !rail[stateKey]?.raf) {
    return;
  }
  if (options?.immediate) {
    const frameKey = horizontal ? "settingsScrollAnimationFrameX" : "settingsScrollAnimationFrame";
    const activeFlagKey = horizontal ? "_settingsRailSpringActiveX" : "_settingsRailSpringActiveY";
    if (rail[stateKey]?.raf) {
      cancelAnimationFrame(rail[stateKey].raf);
    }
    if (rail[frameKey]) {
      cancelAnimationFrame(rail[frameKey]);
    }
    rail[stateKey] = null;
    rail[frameKey] = null;
    rail[activeFlagKey] = false;
    if (horizontal) {
      rail.scrollLeft = nextPosition;
    } else {
      rail.scrollTop = nextPosition;
    }
    updateSettingsRailIndicators(rail, { position: nextPosition, maxScroll });
    return;
  }
  animateSettingsRailScroll(rail, nextPosition, horizontal ? "x" : "y", { maxScroll });
}

export function animateSettingsRailScroll(rail, nextPosition, axis = "y", options = {}) {
  if (!rail) {
    return;
  }

  const target = Math.round(Number(nextPosition) || 0);
  const frameKey = axis === "x" ? "settingsScrollAnimationFrameX" : "settingsScrollAnimationFrame";
  const stateKey = axis === "x" ? "_settingsRailSpringStateX" : "_settingsRailSpringStateY";
  const activeFlagKey = axis === "x" ? "_settingsRailSpringActiveX" : "_settingsRailSpringActiveY";

  const readPosition = () => Number(axis === "x" ? rail.scrollLeft : rail.scrollTop) || 0;
  const writePosition = (value) => {
    if (axis === "x") {
      rail.scrollLeft = value;
    } else {
      rail.scrollTop = value;
    }
  };

  // Constrained sets snap, like Home: on a 2019 Tizen set the spring cost a
  // 10 ms composite on each of its ~11 frames, for every key in Settings.
  const snap = Boolean(globalThis.document?.body?.classList?.contains("performance-constrained"));
  if (snap || typeof requestAnimationFrame !== "function") {
    const existing = rail[stateKey];
    if (existing?.raf && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(existing.raf);
    }
    if (rail[frameKey] && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rail[frameKey]);
    }
    rail[stateKey] = null;
    rail[frameKey] = null;
    rail[activeFlagKey] = false;
    writePosition(target);
    updateSettingsRailIndicators(rail, { position: target, maxScroll: options?.maxScroll });
    return;
  }

  const existing = rail[stateKey];
  if (existing?.raf) {
    existing.target = target;
    if (Number.isFinite(Number(options?.maxScroll))) {
      existing.maxScroll = Number(options.maxScroll);
    }
    return;
  }

  const startPosition = readPosition();
  if (Math.abs(target - startPosition) < 1) {
    writePosition(target);
    updateSettingsRailIndicators(rail, { position: target, maxScroll: options?.maxScroll });
    return;
  }

  const bodyClasses = globalThis.document?.body?.classList;
  const isTvRuntime = Boolean(
    bodyClasses?.contains?.("legacy-tizen") ||
    bodyClasses?.contains?.("legacy-webos") ||
    bodyClasses?.contains?.("tizen-tv") ||
    globalThis.tizen ||
    globalThis.webOS
  );
  const stiffness = isTvRuntime ? 1100 : SETTINGS_RAIL_SCROLL_STIFFNESS;
  const dampingRatio = isTvRuntime ? 1.0 : SETTINGS_RAIL_SCROLL_DAMPING_RATIO;
  const precision = isTvRuntime ? 2 : 1;
  const velocityEpsilon = isTvRuntime ? 55 : 12;
  const damping = 2 * dampingRatio * Math.sqrt(stiffness);
  const frame = rail.closest?.(".settings-sidebar-frame") || null;
  const maxScroll = Number.isFinite(Number(options?.maxScroll))
    ? Number(options.maxScroll)
    : Math.max(0, axis === "x" ? rail.scrollWidth - rail.clientWidth : rail.scrollHeight - rail.clientHeight);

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

  rail[stateKey] = state;
  rail[activeFlagKey] = true;

  const step = (now) => {
    if (rail.isConnected === false) {
      rail[stateKey] = null;
      rail[frameKey] = null;
      rail[activeFlagKey] = false;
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
        writePosition(nextRounded);
        updateSettingsRailIndicators(rail, {
          position: nextRounded,
          maxScroll: state.maxScroll,
          frame: state.frame
        });
      }
      state.raf = requestAnimationFrame(step);
      rail[frameKey] = state.raf;
    } else {
      if (state.lastWritten !== state.target) {
        writePosition(state.target);
      }
      rail[stateKey] = null;
      rail[frameKey] = null;
      rail[activeFlagKey] = false;
      updateSettingsRailIndicators(rail, {
        position: state.target,
        maxScroll: state.maxScroll,
        frame: state.frame
      });
    }
  };

  state.raf = requestAnimationFrame(step);
  rail[frameKey] = state.raf;
}

export function updateSettingsRailIndicators(rail, metrics = null) {
  if (!rail) {
    return;
  }

  const frame = metrics?.frame || rail.closest?.(".settings-sidebar-frame");
  if (!frame) {
    return;
  }

  if (metrics && Number.isFinite(metrics.position) && Number.isFinite(metrics.maxScroll)) {
    frame.classList.toggle("can-scroll-backward", metrics.position > 1);
    frame.classList.toggle("can-scroll-forward", metrics.maxScroll > 1 && metrics.position < metrics.maxScroll - 1);
    return;
  }

  const horizontal = rail.scrollWidth > rail.clientWidth + 1;
  const maxScroll = Math.max(0, horizontal ? rail.scrollWidth - rail.clientWidth : rail.scrollHeight - rail.clientHeight);
  const position = Number(horizontal ? rail.scrollLeft : rail.scrollTop) || 0;
  frame.classList.toggle("can-scroll-backward", position > 1);
  frame.classList.toggle("can-scroll-forward", maxScroll > 1 && position < maxScroll - 1);
}

export function updateSettingsRailIndicatorsSoon(rail) {
  if (!rail) {
    return;
  }
  requestAnimationFrame(() => updateSettingsRailIndicators(rail));
}

export function focusSettingsNode(node) {
  focusWithoutScroll(node);
}

export function isScrollContainerAtBoundary(node, direction) {
  if (!node) {
    return true;
  }

  const maxScrollTop = Math.max(0, node.scrollHeight - node.clientHeight);
  if (maxScrollTop <= 0) {
    return true;
  }

  const scrollTop = Number(node.scrollTop || 0);
  if (direction === "up") {
    return scrollTop <= 1;
  }
  if (direction === "down") {
    return scrollTop >= maxScrollTop - 1;
  }
  return false;
}

export function captureSettingsScrollState(contentNode) {
  if (!contentNode) {
    return null;
  }

  const fillScrollers = Array.from(contentNode.querySelectorAll(".settings-group-card-fill, .settings-trakt-scroll-area"));
  const horizontalScrollers = Array.from(contentNode.querySelectorAll(".settings-theme-row"));
  return {
    contentScrollTop: Number(contentNode.scrollTop || 0),
    fillScrollTops: fillScrollers.map((node) => Number(node.scrollTop || 0)),
    horizontalScrollLefts: horizontalScrollers.map((node) => Number(node.scrollLeft || 0))
  };
}

export function restoreSettingsScrollState(contentNode, scrollState) {
  if (!contentNode || !scrollState) {
    return;
  }

  contentNode.scrollTop = Number(scrollState.contentScrollTop || 0);
  Array.from(contentNode.querySelectorAll(".settings-group-card-fill, .settings-trakt-scroll-area")).forEach((node, index) => {
    node.scrollTop = Number(scrollState.fillScrollTops?.[index] || 0);
  });
  Array.from(contentNode.querySelectorAll(".settings-theme-row")).forEach((node, index) => {
    node.scrollLeft = Number(scrollState.horizontalScrollLefts?.[index] || 0);
  });
}

export function addonKindsLabel(addon) {
  const kinds = Array.isArray(addon?.types) ? addon.types.filter(Boolean) : [];
  if (!kinds.length) {
    return t("common.repository");
  }
  return kinds.map((entry) => String(entry)).join(", ");
}
