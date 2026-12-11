export const compatibilityPolicy = Object.freeze({
  tizenSupportYear: 2017,
  webOsSupportYear: 2016,
  webOsRequiredVersion: "3.0.0",
  tizenInstallMinimumVersion: "3.0",
  tizenRequiredVersion: "3.0",
  // Modern bundle target. Engines below this get the legacy bundle.
  chromiumVersion: 56,
  // ES5 bundle target for webOS 3.x (Chromium 38) and Tizen 3 (Chromium 47).
  legacyChromiumVersion: 38,
  webOsServiceNodeVersion: 8
});
