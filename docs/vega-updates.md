# Vega OS updates

Nuvio TV for Vega OS 2.0 checks GitHub Releases for newer stable versions, like the Tizen and webOS builds.
The difference is that a Vega app runs from an installed `.vpkg` package, and Amazon gives sideloaded apps no supported
API to replace that package while they are running.

## What can be updated on the TV

Each release contains two files:

- `NuvioTV-Vega-armv7-<version>.vpkg` — the native shell, WebView page, loader and packaged assets.
- `NuvioTV-Vega-UI-<version>-<shell>.zip` — the shared Smart interface: `app.bundle.js`, the route chunks under `chunks/`,
  `css/bundle.css` and the packaged translations under `res/i18n/`.

`scripts/vega-web-package.mjs` computes `<shell>` as a SHA-256 fingerprint of the native and packaging inputs
(React Native sources, Nuvio Engine sources and CMake files, `manifest.toml`, `app.json`, packaged resources,
the generated loader, etc.). Generated web bundles and translations are outside that fingerprint, so a release that
only changes the interface keeps the same shell and can be installed without touching the `.vpkg`. Any change to the
native shell produces a new fingerprint; the `.vpkg` must then be installed with Nuvio TV Installer (or delivered
through Amazon Appstore where the app is distributed there).

The loader lives in `vega/update/bootstrap.js` and `vega/update/store.js`. `scripts/stage-vega.mjs` replaces the app
bundle entry in `index.html` with `vega-update.js`, which runs before the application bundle. It:

1. Verifies the selected package against the manifest and digest recorded in `localStorage`.
2. Restores the archive from IndexedDB, validates its SHA-256 and required files, and loads the bundle, route chunks
   and translations from Blob URLs (the Vega WebView blocks `file://` XHR, and its CSP/Chromium build supports blob URLs).
3. Keeps two IndexedDB slots so the last working package stays readable while a replacement is written.
4. Trials a new package with a 45-second watchdog and commits it only when `NuvioBootGuard.ready()` succeeds.
   A failed launch rolls back to the previous package (or to the UI bundled in the `.vpkg`) and remembers the rejected digest.

## Player artwork

Edit the shared player SVGs under `assets/icons/`. Vega embeds the current artwork directly in the player chunk.
For the 14 controls shipped in 1.7.0, `vega/shell-icons/` preserves the exact packaged fallback files, including
line endings. Keep this snapshot unchanged. A replacement used exclusively by the player can then travel in the
verified UI archive without changing the installed shell. New files, deleted files and icons referenced by other
modern scripts or styles still use normal package compatibility checks. A missing referenced icon fails the build.

## In-app flow

- Startup and **Settings → About** perform the same GitHub latest-release check used on Tizen and webOS.
- On Vega the update is offered only when the release has both the official ARMv7 `.vpkg` (with a GitHub SHA-256 digest)
  and a UI archive for the installed shell (also with a SHA-256 digest).
- With **Install updates automatically** on, the new UI is downloaded while the player is idle and applied on the next
  launch, with the optional "updated automatically" banner. With it off, the banner offers **Download** and **Install**.
- Downloads re-resolve the asset from the public stable release metadata rather than trusting a caller-supplied URL,
  and verify SHA-256 before storing anything in IndexedDB.
- The sources are only the public GitHub release assets; no third-party update server or Amazon private API is used.

Installing a different native build clears the active and pending UI references. If the installed version is older
than the previous native version or active UI, automatic updates pause until enabled again in **Settings → About**.

Published builds up to 1.6.5 do not include this loader. The first release that includes the Vega updater must be installed once
with Nuvio TV Installer; after that, web-interface updates install on the TV. Native updates still use the Installer.

## Why not silent `.vpkg` replacement

The Vega SDK documentation covers WebView, Web Apps, the SDK manager and Appstore submission; the WebView is a
Chromium engine inside a native app and an installed `.vpkg` is managed by the platform. The community note
[ScreenTinker's Vega player](https://github.com/screentinker/screentinker/blob/main/docs/vega-player.md) reaches the same
conclusion: a locally packaged page updates only when the package is reinstalled, while a page served from a server
updates with the server. Running arbitrary downloaded native code would also conflict with Appstore review and is not
provided for sideloaded apps. The official way to update the native package is reinstalling it (Nuvio TV Installer over
VDA here) or publishing a new version through Amazon Appstore, whose
[Update a Published App](https://developer.amazon.com/docs/app-submission/update-published-app) flow manages store installs.

## Sources checked

- [Amazon Vega WebView overview](https://developer.amazon.com/docs/vega/2.0/overview-of-webview)
- [Build Web Apps with WebView](https://developer.amazon.com/docs/vega/2.0/develop-your-app-with-webview)
- [Vega SDK manager / CI use](https://developer.amazon.com/docs/vega/2.0/sdk-manager)
- [Vega OS release notes and device list](https://developer.amazon.com/docs/vega/2.0/vega-release-notes)
- [Amazon Appstore submission rules](https://developer.amazon.com/docs/vega/2.0/app-submission)
- [Amazon Appstore update flow](https://developer.amazon.com/docs/app-submission/update-published-app)
- [Amazon Appstore content policy](https://developer.amazon.com/docs/policy-center/understanding-content-policy)
- [VDA over TCP/IP](https://developer.amazon.com/docs/vega/0.22/vda-over-tcpip)
- [ScreenTinker Vega player notes](https://github.com/screentinker/screentinker/blob/main/docs/vega-player.md)
- [AmazonAppDev/vega-video-sample](https://github.com/AmazonAppDev/vega-video-sample)

Physical-device verification of Store updates remains required before relying on Appstore distribution; the simulator
tests used simulated release metadata and archives. A public release upgrade still needs device verification.
