# VIDAA updates

Nuvio TV for Hisense VIDAA checks GitHub Releases for updates. Nuvio TV Installer performs the first installation, repair and removal of the app and its local service. Once installed, a newer VIDAA package can also be downloaded and installed directly on the TV from the update notice or from `http://127.0.0.1:8810/maj.html`; the local service then restarts on the new package.

## What the app does

- On startup and from **Settings → About → Check for updates**, the app reads the latest stable release from GitHub.
- An update notice is offered only when the release contains the public `NuvioTV-VIDAA-<version>.zip` asset with a GitHub SHA-256 digest and the release is newer than the installed version.
- The notice shows the release notes. When the local service provides its updater (`GET /maj/etat`), the notice offers **Install**: it opens `/maj.html` on the TV, which checks the package again, downloads it, verifies its SHA-256, stages it under `/APPS/nuvio-app/versions/`, backs up `active.json`, switches `active.json` and `current`, and restarts the service. Without the updater the notice keeps the Installer instructions.
- Dismissing the notice remembers that release tag for the current installation until a newer release appears or the user checks again from Settings.
- The **Check for updates** row in Settings only checks GitHub. It does not download or replace anything, and an offline check simply reports a failure.

There are no update banner, automatic install or auto-update notification settings on VIDAA (the same is true on webOS 3/4 and browser builds without a self-updater).

## How the on-TV update works

The VIDAA package is a Web app paired with a local Node service. The Installer registers the service as `nuvio-tv` in `/APPS/pkgs/serviceinfo.json` with `autoStart`, points it at the small `/APPS/pkgs/nuvio-tv-service.js` launcher that loads the active package from `/APPS/nuvio-app/versions/<version>-<hash>/service.cjs`, and adds the Nuvio tile to `/APPS/websdk/Appinfo.json`. At boot the TV starts that service, which listens only on `127.0.0.1:8810` and serves the Web app and companion APIs from the same origin.

The packaged service includes the updater (`vidaa/maj.cjs`, `vidaa/maj-outil.cjs` and the `/maj.html` page). `GET /maj/etat` reports the active version, `GET /maj/verifier` reads the latest stable GitHub release, and `POST /maj/installer?c=nuvio` runs the child tool: it downloads the release asset over HTTPS, verifies its size and the GitHub SHA-256 digest, extracts it with `zlib` into a new version directory, writes a backup of `active.json` under `/APPS/nuvio-app/backups/` and switches `active.json` and the `current` link only after every file is written. On any failure the previous state is restored and the partial directory is removed. `POST /maj/redemarrer?c=nuvio` then exits the service; VIDAA's `autoStart` launches it again on the new package. App data and settings are kept because the origin stays `http://127.0.0.1:8810`.

The stock VIDAA APIs used here are undocumented and may change with a firmware update. A TV restart is still the fallback if the service does not come back, and Nuvio TV Installer remains the way to repair or remove the package.

## Updating from the TV

1. When the app shows an update notice for a newer release, choose **Install**.
2. The TV opens `/maj.html`. Keep the page open while the package downloads and installs.
3. The service restarts on the new version and the page returns to Nuvio. Without the update notice, open `http://127.0.0.1:8810/maj.html` in TV Browser.
4. The previous version stays under `/APPS/nuvio-app/versions/`; `active.json` is backed up in `/APPS/nuvio-app/backups/` before each switch.

## Updating with Nuvio TV Installer

1. Put the TV and the phone or computer running Nuvio TV Installer on the same trusted home network.
2. Open **Nuvio TV Installer** and choose **VIDAA**.
3. Use **Simple Installation** to select the latest stable GitHub release automatically, or **Custom Installation** to choose a local `NuvioTV-VIDAA-<version>.zip`.
4. Pick this device's network address, press **Install Nuvio TV**, open the displayed address in the TV's built-in browser and press the single **Install Nuvio TV** button. The Installer verifies the package manifest and SHA-256 before serving it, and the TV verifies every file again before writing it.
5. Wait for the Installer to report completion, then restart the TV (power button → Restart, or unplug briefly). Open the **Nuvio** tile and confirm the version in **Settings → About**.

The Installer keeps the existing app data and settings: the Web origin stays `http://127.0.0.1:8810` and the new package is staged under `/APPS/nuvio-app/versions/<version>-<hash>/` while `current` is switched to it. `Appinfo.json` and `serviceinfo.json` are updated in place, preserving their owner and group and restoring the stock `0664` mode (also repairing files left at `0640` by Installer 2.3.0/2.3.1), and the previous `active.json`/`current` link is restored if an install fails before completion. Older version directories are kept on the TV.

Windows, macOS, Linux, Android and iOS Installers use the same VIDAA flow. The Installer itself has its own version and update mechanism, independent of Nuvio TV.

## Troubleshooting

- **Nuvio shows error 102, or `http://127.0.0.1:8810/` is refused after a restart:** this is Chromium's connection-refused error, so the local service did not start. Install the latest package with Nuvio TV Installer 2.3.5 or newer (the service entry now points at the installed version through the `/APPS/pkgs` launcher), restart the TV, and check the Installer log for the real package-preparation error. If it still persists, open the TV page and press **Run TV diagnostics** with Installer 2.3.8 or newer, then report the TV model, firmware and Installer log in issue #790.
- **The Nuvio tile does not appear after a cold reboot:** install again with Nuvio TV Installer 2.3.7 or newer, which restores `Appinfo.json` and `serviceinfo.json` to mode `0664` (early 2.3.0/2.3.1 installs replaced them with `0640`, unreadable to the launcher). If another sideloaded test tile (for example Sidee) also never appears on that firmware, the launcher is likely ignoring manually added tiles rather than rejecting Nuvio specifically.

## Limits

- A TV restart is required after an Installer install, repair or removal. An on-TV update restarts only the local service; until it exits, the old service process keeps serving the old version.
- On-TV updates need the TV to reach `api.github.com` and the release zip; no update server other than GitHub Releases is used.
- The first installation, repair and removal still require a computer or phone with Nuvio TV Installer and the TV Browser page.
- The internal VIDAA service and launcher interfaces are undocumented and may change with a firmware update. Physical-device validation is tracked in issue #790.

See [`README.md`](../README.md#vidaa-updates) and the [Nuvio TV Installer VIDAA guide](https://github.com/NuvioMedia/NuvioTVSmart-Installer/blob/main/VIDAA.md) for the concrete steps.
