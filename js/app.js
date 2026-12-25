import "./ui/components/serverWatchedNotice.js";
import { MediaServerSyncService } from "./core/profile/mediaServerSyncService.js";
import { installCustomPosterFallback } from "./core/poster/customPoster.js";
import { installWebOsImgurImageFallback } from "./core/media/imageProxy.js";
import { startTvArtworkLazyLoader } from "./ui/images/tvArtworkLazyLoader.js";
import { getHomeArtworkJobStats } from "./ui/images/tvPosterRescaler.js";
import { installFrameBudgetSampler } from "./core/diagnostics/frameBudget.js";
import { AmbientMode } from "./ui/ambient/ambientMode.js";
import { isAmbientTrailerPlaying } from "./ui/ambient/ambientPlaybackPolicy.js";
/* global __NUVIO_APP_VERSION__ */

import "./core/diagnostics/consoleDebugBuffer.js";
import { markBootTiming } from "./core/diagnostics/bootTiming.js";
import {
  buildHomeActivitySnapshot,
  readHomeActivitySnapshot,
  recordFramePaceDemotion,
  setFramePaceHomeActivityProvider
} from "./core/diagnostics/framePaceDiagnostics.js";
import { detailWatchedEnrichmentService } from "./data/repository/detailWatchedEnrichmentService.js";
import { HomeScreen, NON_BACKSTACK_ROUTES, Router } from "./ui/navigation/router.js";
import { FocusEngine } from "./ui/navigation/focusEngine.js";
import { PlayerController } from "./core/player/playerController.js";
import { requestWebOsCompanionService } from "./platform/webos/webosCompanionService.js";
import { installP2pTrace } from "./core/diagnostics/p2pMemoryTrace.js";
import { AuthManager } from "./core/auth/authManager.js";
import { AuthState } from "./core/auth/authState.js";
import { DeviceSessionRegistration } from "./core/auth/deviceSessionRegistration.js";
import { ProfileManager } from "./core/profile/profileManager.js";
import { MemberAccessRepository } from "./data/remote/supabase/memberAccessRepository.js";
import { ProfileSyncService } from "./core/profile/profileSyncService.js";
import { ProfileSettingsSyncService } from "./core/profile/profileSettingsSyncService.js";
import { StartupSyncService } from "./core/profile/startupSyncService.js";
import { ProviderCredentialSyncService } from "./core/profile/providerCredentialSyncService.js";
import { ThemeManager } from "./ui/theme/themeManager.js";
import { renderAppShell } from "./bootstrap/renderAppShell.js";
import { renderAddonRemotePage } from "./bootstrap/renderAddonRemotePage.js";
import { warmStreamingLibs } from "./runtime/loadStreamingLibs.js";
import { runAfterFirstHomePaint } from "./runtime/startupScheduler.js";
import { Platform } from "./platform/index.js";
import { TizenCapabilities } from "./platform/tizen/tizenCapabilities.js";
import { PluginServiceClient } from "./platform/pluginServiceClient.js";
import {
  getTvRuntimePerformanceProfile,
  setSessionTvTier
} from "./platform/tvRuntimePerformance.js";
import {
  createFramePaceMonitor,
  getRecoveryTrialDelayMs,
  shouldAttemptTvRecoveryTrial,
  storeMeasuredTvTier,
  clearMeasuredTvTier,
  readForcedTvTier,
  TV_FRAME_PACE_POLICY,
  TV_RECOVERY_TRIAL_POLICY
} from "./platform/tvAdaptiveTier.js";
import { getDeviceMemoryGb, isLowMemoryDevice } from "./platform/tvPerformancePolicy.js";
import { LocalStore } from "./core/storage/localStore.js";
import { LocalStoreBackup } from "./core/storage/localStoreBackup.js";
import { CollectionsStore } from "./data/local/collectionsStore.js";
import { I18n } from "./i18n/index.js";
import { setPhysicalArrowsProvider } from "./i18n/layoutDirection.js";
import { SubtitleFontStore } from "./core/player/subtitleFonts.js";
import { getLatestAppUpdateWithRetry } from "./core/update/appUpdateService.js";
import { shouldShowUpdate } from "./core/update/updateBannerPolicy.js";
import { showAppUpdatePrompt } from "./ui/components/appUpdatePrompt.js";
import { autoUpdate } from "./core/update/tizenSelfUpdate.js";
import { hasHomebrewChannel } from "./core/update/homebrewUpdateInstaller.js";
import { isWebOsDirectUpdaterSupported } from "./core/update/webosDirectInstaller.js";
import { initUpdateController } from "./core/update/updateController.js";
import { syncWebOsDevModeRenewal } from "./platform/webos/webosDevModeRenewal.js";
import { startLibraryStatusAutomation } from "./core/library/libraryStatusAutomation.js";
import { savedLibraryRepository } from "./data/repository/savedLibraryRepository.js";
import { resolveExperienceRoute } from "./core/profile/experienceModeRouting.js";
import { PluginRuntime } from "./core/player/pluginRuntime.js";
import { installPartyEffects } from "./ui/screens/party/partyEffects.js";
import {
  hasPendingLaunchDeepLink,
  openPendingLaunchDeepLink,
  takeTizenLaunchDeepLink,
  takeWebOsLaunchDeepLink
} from "./core/deeplink/launchDeepLink.js";

// These legacy Web-only overrides are no longer user settings. Navigation now
// uses the stable grid algorithm and simulator detection automatically.
LocalStore.remove("strictDpadGridNavigation");
LocalStore.remove("rotatedDpadMapping");
void SubtitleFontStore.get()
  .load()
  .catch(() => null);

(function applyLegacyPatches() {
  const originalGetElementById = document.getElementById;
  document.getElementById = function (id) {
    if (id === undefined || id === null || id === "") return null;
    return originalGetElementById.call(document, id);
  };

  if (typeof Node === "undefined") {
    globalThis.Node = { ELEMENT_NODE: 1 };
  }
})();

// All imported modules have been evaluated at this point: the gap from the
// boot-guard mark to this one is the bundle fetch + parse + compile cost.
markBootTiming("app-bundle-evaluated");

// Text web fonts used to be `@import`ed at the top of the stylesheet, which
// made first paint wait for fonts.googleapis.com (DNS + TLS, or a long failure
// on offline TVs). Load the same stylesheet from here instead so the CSSOM no
// longer blocks on it. Material Icons is bundled in css/base.css.
const REMOTE_FONT_STYLESHEETS = Object.freeze({
  text: "https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,100..1000;1,9..40,100..1000&family=Inter:ital,opsz,wght@0,14..32,100..900;1,14..32,100..900&family=Open+Sans:ital,wght@0,300..800;1,300..800&display=swap"
});

function loadRemoteStylesheet(href) {
  return new Promise((resolve) => {
    try {
      const head = document.head || document.documentElement;
      if (!head) {
        resolve(false);
        return;
      }
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.onload = () => resolve(true);
      link.onerror = () => resolve(false);
      // Before the local sheets, like the old @imports, so Google's text font
      // defaults never override the app stylesheet rules.
      head.insertBefore(link, head.querySelector('link[rel="stylesheet"]'));
    } catch (_) {
      resolve(false);
    }
  });
}

void loadRemoteStylesheet(REMOTE_FONT_STYLESHEETS.text);

const GUEST_QR_BYPASS_KEY = "skipAuthQrGate";
const SIGNED_OUT_ALLOWED_ROUTES = new Set([
  "trakt",
  "authQrSignIn",
  "authSignIn",
  "serverConnection"
]);
let hasSelectedProfileThisSession = false;
let appShellRendered = false;
let updateCheckStarted = false;

const APP_VERSION = typeof __NUVIO_APP_VERSION__ !== "undefined" ? __NUVIO_APP_VERSION__ : "0.0.0";
const UPDATE_DISMISSED_TAG_KEY = "app_update_dismissed_tag";
const UPDATE_ROUTE_WAIT_TIMEOUT_MS = 60_000;

// Icons are Material Icons ligatures from the bundled font (css/base.css).
// Keep ligature names hidden until the font is ready; after 3 s show them as
// before.
function preloadMaterialIconFont() {
  const root = document.documentElement;
  const markReady = () => root.classList.add("material-icons-ready");
  const timer = setTimeout(markReady, 3000);
  if (!document.fonts?.load) {
    clearTimeout(timer);
    markReady();
    return;
  }
  Promise.resolve(document.fonts.load('24px "Material Icons"', "home"))
    .then((faces) => {
      if (Array.isArray(faces) && faces.length) {
        clearTimeout(timer);
        markReady();
      }
    })
    .catch(() => {});
}

function markBootStage(stage) {
  markBootTiming(stage);
  const guard = globalThis.NuvioBootGuard;
  if (guard && typeof guard.stage === "function") {
    guard.stage(stage);
  }
}

function loginTrace(event, data) {
  try {
    globalThis.__NUVIO_TIZEN_LOGIN_TRACE__?.(event, data);
  } catch (_) {
    // Login diagnostics must never change the application flow.
  }
}

function shouldDisableTizenPluginSupport() {
  return Platform.isTizen() && !TizenCapabilities.canUsePlugins();
}

async function waitForInitialRoute(timeoutMs = UPDATE_ROUTE_WAIT_TIMEOUT_MS) {
  const startedAt = Date.now();
  while (!Router.getCurrent() && Date.now() - startedAt < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return Boolean(Router.getCurrent());
}

async function checkForAppUpdateOnStartup() {
  if (updateCheckStarted) {
    return;
  }
  updateCheckStarted = true;

  try {
    // Tizen can spend longer restoring the authenticated route because the
    // WebView and profile-sync requests start cold. Do not let a fast GitHub
    // response get discarded while Router is still waiting for that route.
    if (!(await waitForInitialRoute())) {
      return;
    }

    if (Platform.isTizen() || Platform.getName() === "vega") {
      initUpdateController({
        currentVersion: APP_VERSION,
        isBusy: () => Router.getCurrent() === "player",
        isPlayerRoute: () => Router.getCurrent() === "player"
      });
      return;
    }
    if (Platform.isWebOS() && (isWebOsDirectUpdaterSupported() || (await hasHomebrewChannel()))) {
      initUpdateController({
        currentVersion: APP_VERSION,
        isBusy: () => Router.getCurrent() === "player",
        isPlayerRoute: () => Router.getCurrent() === "player"
      });
      return;
    }
    await checkRelease();
  } catch (error) {
    console.warn("App update check failed", error);
  }
}

async function checkRelease() {
  const update = await getLatestAppUpdateWithRetry({ currentVersion: APP_VERSION });
  if (!update) {
    return;
  }
  if (
    Platform.isTizen() &&
    (await autoUpdate(update, { isBusy: () => Router.getCurrent() === "player" }))
  ) {
    return;
  }
  const dismissedTag = LocalStore.get(UPDATE_DISMISSED_TAG_KEY, null);
  if (!shouldShowUpdate({ isRemoteNewer: true, dismissedTag, updateTag: update.tag })) {
    return;
  }
  showAppUpdatePrompt(update, {
    onClose: () => LocalStore.set(UPDATE_DISMISSED_TAG_KEY, update.tag)
  });
}

function isSignedOutRouteAllowed() {
  return SIGNED_OUT_ALLOWED_ROUTES.has(Router.getCurrent());
}

function formatErrorMessage(error) {
  if (!error) {
    return "Unknown error";
  }
  if (typeof error === "string") {
    return error;
  }
  return String(error?.stack || error?.message || error);
}

function renderFatalError(error) {
  const message = formatErrorMessage(error);
  const safeMessage = String(message || "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );
  const guard = globalThis.NuvioBootGuard;
  if (guard && typeof guard.fail === "function" && guard.isActive?.()) {
    guard.fail(
      "Something went wrong while the application was starting.",
      message,
      "BOOT-APPLICATION"
    );
    return;
  }
  document.body.innerHTML = `
    <div style="min-height:100vh;background:#0f1115;color:#f4f7fb;padding:48px;font-family:Arial,sans-serif;">
      <div style="max-width:960px;margin:0 auto;">
        <h1 style="margin:0 0 16px;font-size:42px;">Nuvio TV failed to start</h1>
        <p style="margin:0 0 20px;font-size:20px;color:#c7d0dd;">Startup hit an error before the app UI rendered.</p>
        <pre style="white-space:pre-wrap;word-break:break-word;background:#171b22;border:1px solid #2b3340;border-radius:12px;padding:20px;font-size:18px;line-height:1.5;">${safeMessage}</pre>
      </div>
    </div>
  `;
}

function isLowEndDevice() {
  // TV runtimes use the year/Chromium profile, which also applies the narrow
  // 1 GB RAM check. Their exposed hardwareConcurrency is often coarse and
  // would mark otherwise modern TV generations as low-end by accident.
  if (getTvRuntimePerformanceProfile().isTvRuntime) {
    return false;
  }
  const hardware = Number(globalThis.navigator?.hardwareConcurrency || 0);
  const memory = Number(globalThis.navigator?.deviceMemory || 0);
  const lowCpu = Number.isFinite(hardware) && hardware > 0 && hardware <= 4;
  const lowMem = Number.isFinite(memory) && memory > 0 && memory <= 2;
  return lowCpu || lowMem;
}

function applyPerformanceMode() {
  const tvRuntime = getTvRuntimePerformanceProfile();
  const constrained = tvRuntime.isPerformanceConstrained || isLowEndDevice();
  const webOsMajorVersion = Platform.isWebOS() ? Number(Platform.getWebOsMajorVersion() || 0) : 0;
  const legacyWebOs = Platform.isWebOS() && tvRuntime.isLegacyTvRuntime;
  // Chromium 87 webOS also stalls when every Modern Home track is promoted
  // to a compositor layer. Keep this separate from API and motion policies.
  const unpromotedHomeTracks =
    Platform.isWebOS() &&
    tvRuntime.chromiumMajorVersion > 0 &&
    tvRuntime.chromiumMajorVersion <= 87;
  const legacyWebOs38 = Platform.isWebOS() && webOsMajorVersion > 0 && webOsMajorVersion <= 3;
  // Keep the Tizen class as a platform-layout fallback; performance gating is
  // handled exclusively by the runtime profile above.
  const legacyTizen = Platform.isTizen();
  const rootClasses = document.documentElement.classList;
  const modernSidebarBlurCapable = !rootClasses.contains("no-backdrop-filter") && !constrained;
  document.documentElement.classList.toggle("performance-constrained", constrained);
  document.body.classList.toggle("performance-constrained", constrained);
  document.documentElement.classList.toggle(
    "modern-sidebar-blur-capable",
    modernSidebarBlurCapable
  );
  document.body.classList.toggle("modern-sidebar-blur-capable", modernSidebarBlurCapable);
  document.documentElement.classList.toggle("legacy-webos", legacyWebOs);
  document.body.classList.toggle("legacy-webos", legacyWebOs);
  document.documentElement.classList.toggle("webos-unpromoted-home-tracks", unpromotedHomeTracks);
  document.body.classList.toggle("webos-unpromoted-home-tracks", unpromotedHomeTracks);
  document.documentElement.classList.toggle("legacy-webos38", legacyWebOs38);
  document.body.classList.toggle("legacy-webos38", legacyWebOs38);
  document.documentElement.classList.toggle("legacy-tizen", legacyTizen);
  document.body.classList.toggle("legacy-tizen", legacyTizen);
  ["no-flex-gap", "no-css-grid", "no-aspect-ratio", "no-css-math", "no-backdrop-filter"].forEach(
    (className) => {
      document.body.classList.toggle(className, rootClasses.contains(className));
    }
  );
}

// Every TV of a modern generation is watched after Home key presses, at the
// cost of one 350 ms frame count per key. A TV that falls behind for two
// windows of twelve keys loses the effect set; once the same windows, measured
// without it, stay calm it gets it back. Each fall back in a session doubles
// the calm stretch needed before the next try, so a TV that cannot hold the
// effects does not flip between the two. A demoted session also retries the
// full profile after Home input stops, because fast browsing never produces
// the calm key windows the recovery monitor needs. Launches start from the
// stored measurement (tvAdaptiveTier.js), which a steady session clears.
function watchTvFramePace() {
  const profile = getTvRuntimePerformanceProfile();
  if (!profile.isTvRuntime || profile.isLegacyTvRuntime || readForcedTvTier() === "constrained") {
    return;
  }
  setFramePaceHomeActivityProvider(() =>
    buildHomeActivitySnapshot(HomeScreen, getHomeArtworkJobStats())
  );
  const FAST_BURST_KEY_GAP_MS = 380;
  const FAST_BURST_SUPPRESS_MS = 450;
  let lastHomeKeyAt = 0;
  let burstSuppressUntil = 0;
  const nowMs = () =>
    typeof globalThis.performance?.now === "function" ? globalThis.performance.now() : Date.now();
  const shouldSampleHomeRoute = () => Router.getCurrent() === "home";
  const shouldSampleFramePace = () => shouldSampleHomeRoute() && nowMs() >= burstSuppressUntil;
  const isModernTizen = profile.platform === "tizen" && !profile.isLegacyTvRuntime;
  const pacePolicy = {
    ...TV_FRAME_PACE_POLICY,
    slowLostMs: isModernTizen ? 90 : TV_FRAME_PACE_POLICY.slowLostMs,
    consecutiveSlowWindows: 2
  };
  let monitor = null;
  const lowMemoryTv = isLowMemoryDevice(getDeviceMemoryGb());
  // Only a demotion observed in this session opens an idle trial. A TV stored
  // as measured slow across launches keeps the two-session rule (and its
  // startup warm-up) instead of trialling the effects on every launch.
  let demotions = 0;
  let storedSlowSession = false;
  let recoveryTrialTimer = null;

  const clearRecoveryTrial = () => {
    if (recoveryTrialTimer !== null) {
      clearTimeout(recoveryTrialTimer);
      recoveryTrialTimer = null;
    }
  };
  const setTier = (tier) => {
    setSessionTvTier(tier);
    applyPerformanceMode();
  };
  const attemptRecoveryTrial = () => {
    recoveryTrialTimer = null;
    const screen = Router.getCurrentScreen?.() || null;
    const retryAfterMs = Math.max(1000, Number(TV_RECOVERY_TRIAL_POLICY.retryWhenBusyMs) || 5000);
    const canTrial =
      !lowMemoryTv &&
      shouldAttemptTvRecoveryTrial({
        route: Router.getCurrent?.(),
        hidden: Boolean(document.hidden || document.webkitHidden),
        ambientShowing: Boolean(AmbientMode.showing),
        trailerPlaying: isAmbientTrailerPlaying(screen),
        loading: Boolean(screen?.isInitialHomeLoading),
        nowMs: Date.now(),
        lastInputAt: Number(screen?.lastHomeInputAt || 0)
      });
    if (!canTrial) {
      recoveryTrialTimer = setTimeout(attemptRecoveryTrial, retryAfterMs);
      return;
    }
    monitor?.stop?.();
    setTier("full");
    console.warn("TV retrying the full profile after idle");
    watchFull(0);
  };
  const scheduleRecoveryTrial = () => {
    clearRecoveryTrial();
    if (lowMemoryTv || demotions <= 0) {
      return;
    }
    recoveryTrialTimer = setTimeout(attemptRecoveryTrial, getRecoveryTrialDelayMs(demotions));
  };
  const watchFull = (warmupMs) => {
    clearRecoveryTrial();
    monitor = createFramePaceMonitor({
      shouldSample: shouldSampleFramePace,
      policy: { ...pacePolicy, warmupMs },
      onSlow: (lostMs) => {
        const context = recordFramePaceDemotion({
          lostMs,
          stats: monitor?.getStats?.(),
          homeActivity: readHomeActivitySnapshot()
        });
        demotions += 1;
        if (!storedSlowSession) {
          storedSlowSession = true;
          storeMeasuredTvTier({ tier: "constrained", appVersion: APP_VERSION, lostMs });
        }
        setTier("constrained");
        console.warn(
          `TV moved to the constrained profile (${Math.round(lostMs)} ms lost per key)\n${context}`
        );
        watchRecovery();
      },
      onSteady: () => clearMeasuredTvTier()
    });
    globalThis.__NUVIO_FRAME_PACE__ = monitor;
  };
  const watchRecovery = () => {
    const recovery = createFramePaceMonitor({
      shouldSample: shouldSampleFramePace,
      policy: {
        ...pacePolicy,
        // After an in-session demotion, recovery must be able to sample the
        // first calm presses. Startup keeps the warm-up through pacePolicy.
        warmupMs: demotions > 0 ? 0 : pacePolicy.warmupMs,
        slowLostMs: Infinity,
        steadyLostMs: TV_FRAME_PACE_POLICY.recoverLostMs,
        steadyWindows: Math.min(8, 2 * 2 ** Math.max(0, demotions - 1))
      },
      onSteady: () => {
        recovery.stop();
        clearRecoveryTrial();
        setTier("full");
        console.warn("TV moved back to the full profile");
        watchFull(0);
      }
    });
    monitor = recovery;
    globalThis.__NUVIO_FRAME_PACE__ = monitor;
    scheduleRecoveryTrial();
  };
  if (profile.isPerformanceConstrained) {
    watchRecovery();
  } else {
    watchFull(TV_FRAME_PACE_POLICY.warmupMs);
  }
  document.addEventListener(
    "keydown",
    (event) => {
      if (!shouldSampleHomeRoute()) {
        return;
      }
      const now = nowMs();
      const isFastRepeatOrBurst =
        Boolean(event?.repeat) ||
        (lastHomeKeyAt > 0 && now - lastHomeKeyAt < FAST_BURST_KEY_GAP_MS);
      lastHomeKeyAt = now;
      if (isFastRepeatOrBurst) {
        burstSuppressUntil = now + FAST_BURST_SUPPRESS_MS;
        return;
      }
      monitor.noteKey();
    },
    true
  );
}

function isAddonRemoteMode() {
  try {
    return new URLSearchParams(window.location.search).get("addonsRemote") === "1";
  } catch {
    return false;
  }
}

// How long startup routing waits for the profile-lock RPC when the cached
// lock state says the active profile has no PIN. The RPC otherwise runs with
// the 60 s default request timeout, so a slow TV network held the whole start
// on it even for a single PIN-less profile.
const PROFILE_LOCK_STATE_WAIT_MS = 2500;

function hasProfilePin(pinStates, profileId) {
  return Boolean(pinStates?.[String(profileId)] || pinStates?.[Number(profileId)]);
}

function raceWithTimeout(promise, timeoutMs) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(undefined), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// The bounded wait above may route into the app before the server answers.
// If the answer then reports a PIN on the active profile, open the picker so
// the PIN is still required, exactly as an immediate answer would have.
function enforceLateProfileLock(lockStatePull, profileId) {
  void lockStatePull
    .then((pinStates) => {
      if (!hasProfilePin(pinStates, profileId)) return;
      if (String(ProfileManager.getActiveProfileId()) !== String(profileId)) return;
      if (Router.getCurrent() === "profileSelection") return;
      console.warn("Profile lock state arrived after routing; opening the profile picker");
      void Router.navigate(
        "profileSelection",
        { skipInitialProfileSync: true, profilePinEnabled: pinStates },
        { replaceHistory: true, skipStackPush: true }
      );
    })
    .catch(() => {});
}

async function shouldShowProfileSelection() {
  const profiles = await ProfileManager.getProfiles();
  const activeProfileId = ProfileManager.getActiveProfileId();
  const cachedPinStates = ProfileSyncService.getCachedProfileLockStates();
  const lockStatePull = ProfileSyncService.pullProfileLockStates();
  // A profile the cache knows to be PIN-protected, or a TV the server has
  // never answered, waits for the live state as before. Otherwise the pull is
  // bounded so the network cannot delay Home; a late PIN answer is enforced by
  // enforceLateProfileLock.
  const waitForLiveState =
    cachedPinStates === null || hasProfilePin(cachedPinStates, activeProfileId);
  let pinStates;
  let liveStateKnown = true;
  if (waitForLiveState) {
    pinStates = await lockStatePull;
  } else {
    pinStates = await raceWithTimeout(lockStatePull, PROFILE_LOCK_STATE_WAIT_MS);
    if (pinStates === undefined) {
      liveStateKnown = false;
      pinStates = cachedPinStates;
      enforceLateProfileLock(lockStatePull, activeProfileId);
    }
  }
  const activeProfileHasPin = hasProfilePin(pinStates, activeProfileId);

  if (hasSelectedProfileThisSession) {
    return { show: false, pinStates, liveStateKnown };
  }

  // Remember last profile: when enabled and the last used profile has no PIN,
  // skip the picker and go straight in, matching the Android TV app. A profile
  // with a PIN always shows the picker so the PIN can be entered.
  if (
    ProfileManager.isRememberLastProfileEnabled() &&
    ProfileManager.hasEverSelectedProfile() &&
    !activeProfileHasPin
  ) {
    return { show: false, pinStates, liveStateKnown };
  }

  return { show: profiles.length > 1 || activeProfileHasPin, pinStates, liveStateKnown };
}

async function enterWithLastProfile({ restoreWebOsRoute = false } = {}) {
  hasSelectedProfileThisSession = true;
  const profiles = await ProfileManager.getProfiles();
  const activeProfileId = ProfileManager.getActiveProfileId();
  const activeProfile =
    profiles.find((profile) => String(profile.id) === String(activeProfileId)) ||
    profiles[0] ||
    null;
  if (activeProfile) {
    await ProfileManager.setActiveProfile(activeProfile.id);
    // The account wins at sign-in. Start the settings pull before Home without
    // delaying its first paint; an edit made meanwhile aborts it and is pushed.
    void ProfileSettingsSyncService.pull(activeProfile.id).catch(() => false);
    StartupSyncService.enableProfileScopedSync();
    detailWatchedEnrichmentService.invalidateAllCache();
    await I18n.init();
    const memberAccess = MemberAccessRepository.getCachedAccess();
    ThemeManager.apply({ enforceAccess: true, access: memberAccess });
    I18n.apply();
    // Member access refresh is not needed for the first Home paint; on a
    // single-core TV it competed with the catalog rows for the main thread and
    // the network.
    runAfterFirstHomePaint(() => {
      void MemberAccessRepository.getAccess().catch((error) => {
        console.warn("Profile member access refresh failed", error);
      });
    });
  }
  const experienceRoute = activeProfile ? await resolveExperienceRoute(activeProfile.id) : "home";
  // The startup sync fans out to about ten remote surfaces. Home paints from
  // its local cache first and refreshes when the pull completes, so starting
  // the pull after that paint keeps the first screen responsive.
  runAfterFirstHomePaint(() => {
    void StartupSyncService.requestSyncNow({
      notifyPullCompleted: ["home", "plugins"].includes(experienceRoute)
    }).catch((error) => {
      console.warn("Profile background sync failed", error);
    });
  });
  const storedResumeRoute =
    restoreWebOsRoute && typeof Router.consumeWebOsResumeRoute === "function"
      ? Router.consumeWebOsResumeRoute()
      : null;
  // A launch with a title deep link opens that title from Home, not the screen left last time.
  const resumeRoute = hasPendingLaunchDeepLink() ? null : storedResumeRoute;
  const isHomeResumeRoute = resumeRoute?.route === "home";

  if (experienceRoute !== "home") {
    await Router.navigate(experienceRoute, {}, { replaceHistory: true, skipStackPush: true });
  } else if (resumeRoute?.route && !isHomeResumeRoute) {
    // Keep Home under the restored screen so Back returns into the app.
    Router.seedWebOsResumeBackStack?.();
    await Router.navigate(resumeRoute.route, resumeRoute.params || {}, {
      replaceHistory: true,
      skipStackPush: true
    });
  } else {
    await Router.navigate("home", {
      ...(isHomeResumeRoute ? resumeRoute.params || {} : {}),
      ...(StartupSyncService.started ? { forceReload: true } : {})
    });
  }
}

async function routeAfterAuthentication() {
  loginTrace("authenticated route begin", { currentRoute: Router.getCurrent() || "" });
  const profileRoute = await shouldShowProfileSelection();
  loginTrace("authenticated route profile decision", { show: profileRoute.show === true });
  if (profileRoute.show) {
    // Without a live answer the picker runs its own profile/lock refresh so
    // PIN badges and PIN prompts never rely on the cached state.
    await Router.navigate(
      "profileSelection",
      profileRoute.liveStateKnown
        ? { skipInitialProfileSync: true, profilePinEnabled: profileRoute.pinStates }
        : {}
    );
    return;
  }

  await enterWithLastProfile({ restoreWebOsRoute: true });
}

function setupWebOsAppLifecycle() {
  if (!Platform.isWebOS()) {
    return;
  }

  const appSystems = Array.from(
    new Set([globalThis.webOSSystem || null, globalThis.PalmSystem || null].filter(Boolean))
  );

  function activateWebOsApp() {
    const system = appSystems.find((entry) => typeof entry?.activate === "function") || null;
    if (!system) {
      return;
    }
    try {
      system.activate();
    } catch (error) {
      console.warn("webOS activate failed", error);
    }
  }

  function installNativeCallback(system, systemName, callbackName, { recoverOnCall = false } = {}) {
    if (!system) {
      return;
    }
    const previous =
      typeof system[callbackName] === "function" ? system[callbackName].bind(system) : null;
    try {
      system[callbackName] = (...args) => {
        if (previous) {
          try {
            previous(...args);
          } catch (error) {
            console.warn(`webOS callback ${systemName}.${callbackName} failed`, error);
          }
        }
        if (recoverOnCall) {
          void recover(`${systemName}.${callbackName}`);
        }
      };
    } catch (error) {
      console.warn(`webOS callback hook ${systemName}.${callbackName} failed`, error);
    }
  }

  // webOS keeps the app resident when it is backgrounded. Re-opening can fire
  // a launch event on the existing JS context instead of reloading the page.
  let recovering = false;
  const recover = async ({ titleLaunch = false } = {}) => {
    if (recovering || !appShellRendered) {
      return;
    }
    void DeviceSessionRegistration.requestForegroundRegistration();
    ProviderCredentialSyncService.requestForegroundPull();
    MediaServerSyncService.requestForegroundPull();
    StartupSyncService.requestForegroundSync();
    const current = Router.getCurrent();
    if (!current) {
      return;
    }
    recovering = true;
    try {
      if (document.body) {
        document.body.style.removeProperty("display");
      }
      const shouldReturnHome = !Router.isWebOsResumeRouteRestorable(current);
      if (await openPendingLaunchDeepLink(Router, NON_BACKSTACK_ROUTES)) {
        // Relaunched with a title deep link: its detail screen, not the resumed route.
      } else if (shouldReturnHome && !titleLaunch && !NON_BACKSTACK_ROUTES.has(current)) {
        await Router.navigate(
          "home",
          {},
          {
            replaceHistory: true,
            skipStackPush: true
          }
        );
      } else if (typeof Router.persistWebOsResumeRoute === "function") {
        Router.persistWebOsResumeRoute(current, Router.currentParams || {});
      }
      // With handlesRelaunch=true, webOS expects the app to explicitly request
      // foreground activation after processing the relaunch callback.
      activateWebOsApp();
    } catch (error) {
      console.warn("webOS relaunch recovery failed", error);
    } finally {
      recovering = false;
    }
  };

  takeWebOsLaunchDeepLink();

  document.addEventListener(
    "webOSRelaunch",
    (event) => {
      const link = takeWebOsLaunchDeepLink({ params: event.detail });
      void recover({ titleLaunch: Boolean(link) });
    },
    true
  );

  // webOS 4.x may fire webOSLaunch instead of webOSRelaunch when resuming.
  document.addEventListener(
    "webOSLaunch",
    (event) => {
      const link = takeWebOsLaunchDeepLink({ params: event.detail });
      void recover({ titleLaunch: Boolean(link) });
    },
    true
  );

  // Some builds only expose visibilitychange when the WebView is resumed.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void recover();
    }
  });

  // Older webOS WebKit builds may emit only the prefixed visibility signal.
  document.addEventListener("webkitvisibilitychange", () => {
    if (document.webkitHidden !== true) {
      void recover();
    }
  });

  installNativeCallback(globalThis.webOSSystem, "webOSSystem", "onshow", { recoverOnCall: true });
  installNativeCallback(globalThis.webOSSystem, "webOSSystem", "onhide");
  installNativeCallback(globalThis.webOSSystem, "webOSSystem", "onfocus", { recoverOnCall: true });
  installNativeCallback(globalThis.webOSSystem, "webOSSystem", "onblur");
  installNativeCallback(globalThis.webOSSystem, "webOSSystem", "onactivate", {
    recoverOnCall: true
  });
  installNativeCallback(globalThis.webOSSystem, "webOSSystem", "ondeactivate");
  installNativeCallback(globalThis.PalmSystem, "PalmSystem", "onshow", { recoverOnCall: true });
  installNativeCallback(globalThis.PalmSystem, "PalmSystem", "onhide");
  installNativeCallback(globalThis.PalmSystem, "PalmSystem", "onfocus", { recoverOnCall: true });
  installNativeCallback(globalThis.PalmSystem, "PalmSystem", "onblur");
  installNativeCallback(globalThis.PalmSystem, "PalmSystem", "onactivate", { recoverOnCall: true });
  installNativeCallback(globalThis.PalmSystem, "PalmSystem", "ondeactivate");
}

function setupProviderCredentialForegroundLifecycle() {
  let wasBackgrounded = document.visibilityState === "hidden" || document.webkitHidden === true;
  const requestAfterBackground = () => {
    if (!wasBackgrounded) return;
    wasBackgrounded = false;
    ProviderCredentialSyncService.requestForegroundPull();
    MediaServerSyncService.requestForegroundPull();
    StartupSyncService.requestForegroundSync();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      wasBackgrounded = true;
    } else if (document.visibilityState === "visible") {
      requestAfterBackground();
    }
  });
  document.addEventListener("webkitvisibilitychange", () => {
    if (document.webkitHidden === true) {
      wasBackgrounded = true;
    } else {
      requestAfterBackground();
    }
  });
  window.addEventListener("pagehide", () => {
    wasBackgrounded = true;
  });
  window.addEventListener("pageshow", (event) => {
    if (event?.persisted) requestAfterBackground();
  });
  window.addEventListener("blur", () => {
    wasBackgrounded = true;
  });
  window.addEventListener("focus", requestAfterBackground);
}

/**
 * Samsung Tizen title deep links: the link a launch carries waits through startup, as on webOS. An app opened again
 * while it runs gets an appcontrol event on the same page, with the new request.
 */
function setupTizenAppControlLifecycle() {
  if (!Platform.isTizen()) return;

  takeTizenLaunchDeepLink();
  window.addEventListener("appcontrol", () => {
    if (takeTizenLaunchDeepLink() && appShellRendered) {
      void openPendingLaunchDeepLink(Router, NON_BACKSTACK_ROUTES);
    }
  });
}

function setupTizenPlaybackLifecycle() {
  if (!Platform.isTizen()) return;

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      // Finish a player exit that the TV suspended before its history traversal committed.
      void Promise.resolve(Router.resumePendingHistoryReturn()).then((resumed) => {
        if (resumed || Router.getCurrent() !== "player") {
          return;
        }
        const screen = Router.getCurrentScreen();
        if (screen?.playerHiddenExitPending) {
          screen.playerHiddenExitPending = false;
          screen.clearPlayerBackNavigationGuard?.();
          screen.navigateBackToStreamScreen?.();
          return;
        }
        screen?.clearPlayerBackNavigationGuard?.();
      });
      return;
    }
    if (document.visibilityState !== "hidden" || Router.getCurrent() !== "player") return;

    // Samsung requires hidden playback to follow the player exit path.
    // Do not consume a regular Back: it can merely dismiss an overlay and
    // leave playback running. Reuse the existing stop/progress/return path.
    const screen = Router.getCurrentScreen();
    if (screen) {
      screen.playerHiddenExitPending = true;
    }
    screen?.cancelSourceLoad?.();
    screen?.navigateBackToStreamScreen?.();
  });
}

function setupPluginRuntimeLifecycle() {
  const cancel = () => PluginRuntime.cancelAll();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") cancel();
  });
  document.addEventListener("webkitvisibilitychange", () => {
    if (document.webkitHidden === true) cancel();
  });
  window.addEventListener("pagehide", cancel);
  window.addEventListener("beforeunload", cancel);
  document.addEventListener("nuvio:beforeExitApp", cancel);
}

function setupPluginServiceLifecycle() {
  if (!Platform.isTizen() || shouldDisableTizenPluginSupport()) {
    return;
  }

  // The service only serves plugins, so its watchdog probe is skipped while
  // the player route owns the single TV core.
  PluginServiceClient.configureLifecycleMonitor({
    pauseProbeWhen: () => Router.getCurrent() === "player"
  });

  const checkWhenForegrounded = () => {
    if (document.visibilityState === "hidden" || document.webkitHidden === true) {
      return;
    }
    void PluginServiceClient.checkLifecycleNow({ force: true }).catch(() => {
      // The lifecycle client emits one deduplicated warning for a failed
      // recovery round; foreground transitions must not duplicate it.
    });
  };

  // A foreground transition should recover a service that was killed while
  // the TV suspended the UI, without waiting for the next watchdog tick.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      checkWhenForegrounded();
    }
  });
  document.addEventListener("webkitvisibilitychange", () => {
    if (document.webkitHidden !== true) {
      checkWhenForegrounded();
    }
  });
  window.addEventListener("pageshow", checkWhenForegrounded);
  window.addEventListener("focus", checkWhenForegrounded);

  // Do not stop the service on app-specific navigation/visibility events. The
  // monitor belongs to the whole UI lifecycle and is stopped only on unload.
  window.addEventListener("beforeunload", () => {
    PluginServiceClient.stopLifecycleMonitor();
  });
}

async function bootstrapApp() {
  markBootStage("Rendering application shell");
  renderAppShell();
  appShellRendered = true;
  markBootStage("Initializing TV platform");
  Platform.init();
  // On legacy/1 GB webOS the TV treats the app as idle during the first Home
  // bootstrap and freezes the renderer. Start the existing 1 s Ambient Mode
  // tick before the heavy work on those sets; the later call is idempotent.
  const coldStartRuntimeProfile = getTvRuntimePerformanceProfile();
  if (
    Platform.isWebOS() &&
    (coldStartRuntimeProfile.isLegacyTvRuntime || isLowMemoryDevice(getDeviceMemoryGb()))
  ) {
    AmbientMode.start();
  }
  setupPluginServiceLifecycle();
  if (shouldDisableTizenPluginSupport()) {
    markBootStage("PluginService disabled on Tizen below 6.0");
  } else {
    // PluginService is optional and only serves installed plugins. It used to
    // be launched here, which spawned the Node process during Home render on
    // every Tizen 6+ TV and probed it every 10 s for the whole session.
    // PluginServiceClient now starts it, and its watchdog, the first time
    // plugin code needs the service.
    markBootStage("PluginService starts on first plugin use");
  }
  applyPerformanceMode();
  watchTvFramePace();
  startTvArtworkLazyLoader();
  installFrameBudgetSampler();
  markBootStage("Restoring local settings");
  await LocalStoreBackup.hydrateMissingFromBackup();
  await CollectionsStore.hydrate();
  // Capturing pre-existing keys is only needed once per install; keep the
  // synchronous localStorage walk off the first-paint path.
  runAfterFirstHomePaint(() => {
    void LocalStoreBackup.seedFromLocalStorage();
  });
  markBootStage("Loading language resources");
  await I18n.init();

  markBootStage("Initializing navigation");
  Router.init();
  PlayerController.init();
  installP2pTrace(APP_VERSION, {
    getRoute: () => Router.current,
    getPlugins: () => PluginRuntime.resourceSnapshot(),
    requestMemory: () =>
      requestWebOsCompanionService({ method: "memoryTrace", timeoutMs: 1800 }).then(
        (result) => result?.payload?.memoryTrace || {}
      )
  });

  installCustomPosterFallback();
  preloadMaterialIconFont();
  installWebOsImgurImageFallback();
  MediaServerSyncService.start();
  AmbientMode.start();
  setPhysicalArrowsProvider(() => Boolean(Router.getCurrentScreen?.()?.usesPhysicalArrows?.()));
  FocusEngine.init();
  setupProviderCredentialForegroundLifecycle();
  setupTizenPlaybackLifecycle();
  setupTizenAppControlLifecycle();
  setupPluginRuntimeLifecycle();
  setupWebOsAppLifecycle();

  ThemeManager.apply();
  I18n.apply();
  // Tizen fast path: Chromium 56 has no requestIdleCallback, so the warmup
  // timer fires mid Home-catalog paint and parses ~1-2MB of HLS+DASH on the
  // sole main thread. Constrained runtimes load libs lazily on first
  // playback intent instead (see loadStreamingLibs callers).
  if (!getTvRuntimePerformanceProfile().isPerformanceConstrained) {
    // Avoid parsing optional HLS/DASH scripts during the launch animation.
    // Playback can still load either library on demand.
    if (globalThis.NuvioBootGuard?.isSplashVisible?.()) {
      runAfterFirstHomePaint(() => warmStreamingLibs({ delayMs: 2000 }));
    } else {
      warmStreamingLibs({ delayMs: 1400 });
    }
  }
  runAfterFirstHomePaint(() => {
    startLibraryStatusAutomation(savedLibraryRepository);
    void checkForAppUpdateOnStartup();
    if (Platform.isWebOS()) {
      void syncWebOsDevModeRenewal(APP_VERSION);
    }
  });

  markBootStage("Restoring session");
  DeviceSessionRegistration.start();
  AuthManager.subscribe((state) => {
    if (state === AuthState.LOADING) {
      StartupSyncService.stop();
      ProviderCredentialSyncService.cancelForegroundPull();
      void MediaServerSyncService.stop();
      return;
    }

    if (state === AuthState.SIGNED_OUT) {
      StartupSyncService.stop();
      ProviderCredentialSyncService.cancelForegroundPull();
      void MediaServerSyncService.stop();
      ProfileSyncService.clearCachedProfileLockStates();
      Router.routes?.home?.resetForSignOut?.();
      hasSelectedProfileThisSession = false;
      const shouldBypassQr = Boolean(LocalStore.get(GUEST_QR_BYPASS_KEY, false));
      if (isSignedOutRouteAllowed()) {
        return;
      }
      if (shouldBypassQr) {
        // Honor "remember last profile" for guests too: skip the picker and go
        // straight in with the last profile (guests have no PIN).
        if (
          ProfileManager.isRememberLastProfileEnabled() &&
          ProfileManager.hasEverSelectedProfile()
        ) {
          enterWithLastProfile({ restoreWebOsRoute: true }).catch((error) => {
            console.warn("Failed to enter with last profile", error);
            ProfileManager.clearActiveProfile();
            if (Router.getCurrent() !== "profileSelection") {
              Router.navigate(
                "profileSelection",
                {},
                { replaceHistory: true, skipStackPush: true }
              );
            }
          });
          return;
        }
        ProfileManager.clearActiveProfile();
        if (Router.getCurrent() !== "profileSelection") {
          Router.navigate(
            "profileSelection",
            {},
            {
              replaceHistory: true,
              skipStackPush: true
            }
          );
        }
        return;
      }
      const hasSeenQr = LocalStore.get("hasSeenAuthQrOnFirstLaunch");
      Router.navigate("authQrSignIn", {
        onboardingMode: !hasSeenQr
      });
    }

    if (state === AuthState.AUTHENTICATED) {
      loginTrace("authenticated subscriber begin", { currentRoute: Router.getCurrent() || "" });
      markBootStage("Loading profiles");
      // Android marks the first-launch auth surface as completed as soon as
      // an already-restored full account is available, so a later sign-out
      // does not incorrectly reopen onboarding on the next screen.
      if (!LocalStore.get("hasSeenAuthQrOnFirstLaunch")) {
        LocalStore.set("hasSeenAuthQrOnFirstLaunch", true);
      }
      LocalStore.remove(GUEST_QR_BYPASS_KEY);
      StartupSyncService.start({ runInitialPull: false });
      loginTrace("authenticated subscriber sync scheduled");
      routeAfterAuthentication().catch((error) => {
        console.warn("Failed to resolve authenticated route", error);
        Router.navigate("profileSelection");
      });
    }
  });

  markBootStage("Checking authentication");
  await AuthManager.bootstrap();
  // Party toasts and the party availability request can wait for Home.
  runAfterFirstHomePaint(() => installPartyEffects());
}

async function bootstrapAddonRemoteMode() {
  await renderAddonRemotePage();
  globalThis.NuvioBootGuard?.ready();
  appShellRendered = true;
}

if (document.readyState === "loading") {
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      const bootstrap = isAddonRemoteMode() ? bootstrapAddonRemoteMode : bootstrapApp;
      bootstrap().catch((error) => {
        console.error("App bootstrap failed", error);
        renderFatalError(error);
      });
    },
    { once: true }
  );
} else {
  const bootstrap = isAddonRemoteMode() ? bootstrapAddonRemoteMode : bootstrapApp;
  bootstrap().catch((error) => {
    console.error("App bootstrap failed", error);
    renderFatalError(error);
  });
}

window.addEventListener("error", (event) => {
  if (!event?.error) {
    return;
  }
  if (!appShellRendered) {
    renderFatalError(event.error);
    return;
  }
  console.warn("Unhandled runtime error", event.error);
});

window.addEventListener("unhandledrejection", (event) => {
  if (!appShellRendered) {
    renderFatalError(event?.reason);
    return;
  }
  console.warn("Unhandled promise rejection", event?.reason);
});
