# VIDAA updates

Nuvio TV for Hisense VIDAA checks GitHub Releases for updates. Nuvio TV Installer performs the first installation, repair and removal of the app and its local service. Once installed, a newer VIDAA package can also be downloaded and installed directly on the TV from the update notice or from `http://127.0.0.1:8810/update.html`. When the installed service supports the in-process reload, it reloads the new package in place after the switch; the first update to a release with that reload still needs a TV restart because the already-installed service has no reload code.

## What the app does

- On startup and from **Settings → About → Check for updates**, the app reads the latest stable release from GitHub.
- An update notice is offered only when the release contains the public `NuvioTV-VIDAA-<version>.zip` asset with a GitHub SHA-256 digest and the release is newer than the installed version.
- The notice shows the release notes. When the local service provides its updater (`GET /update/status` returning `ok: true`), the notice offers **Install**: it opens `/update.html` on the TV, which checks the package again, downloads it, verifies its SHA-256 and `vidaa.json` manifest (platform, application, format, entry, required files, per-file hashes, no unexpected files), stages it under `/APPS/nuvio-app/versions/`, backs up `active.json` and switches `active.json` and `current`. When the running service has the in-process reload, it then closes the old server, companion and updater, loads the new package in the same process and confirms it answers on `127.0.0.1:8810` before the page reports success, then reopens Nuvio on the new UI. The first update to a release with that reload still asks for a TV restart (the already-installed service has no reload code); later updates reload in place, and a failed reload falls back to asking for a TV restart. Without the updater the notice keeps the Installer instructions.
- Dismissing the notice remembers that release tag for the current installation until a newer release appears or the user checks again from Settings.
- The **Check for updates** row in Settings only checks GitHub. It does not download or replace anything, and an offline check simply reports a failure.

There are no update banner, automatic install or auto-update notification settings on VIDAA (the same is true on webOS 3/4 and browser builds without a self-updater).

## How the on-TV update works

The VIDAA package is a Web app paired with a local Node service. The Installer registers the service as `nuvio-tv` in `/APPS/pkgs/serviceinfo.json` with `autoStart`, points it at the small `/APPS/pkgs/nuvio-tv-service.js` launcher that loads the active package from `/APPS/nuvio-app/versions/<version>-<hash>/service.cjs`, and adds the Nuvio tile to `/APPS/websdk/Appinfo.json`. At boot the TV starts that service, which listens only on `127.0.0.1:8810` and serves the Web app and companion APIs from the same origin.

The packaged service includes the updater (`vidaa/update.cjs`, `vidaa/update-tool.cjs` and the `/update.html` page). `GET /update/status` reports the active version, `GET /update/check` reads the latest stable GitHub release, and `POST /update/install?c=nuvio&tag=<version>` runs the child tool: it refuses a version that is not newer than the active one, downloads the release asset over HTTPS, verifies its size and the GitHub SHA-256 digest, extracts it with bounded `zlib` inflation, validates `vidaa.json`, writes a backup of `active.json` under `/APPS/nuvio-app/backups/` and switches `active.json` and the `current` link only after every file is written. An existing version folder is reused when its files match the package and replaced otherwise; a lock left by a dead or timed-out update is cleared. `POST` routes require `c=nuvio`, the same origin and the per-start session token injected into `update.html` (`x-nuvio-session` header, the same token used by `/_vidaa/`). On any failure the previous state is restored and the partial directory is removed. App data and settings are kept because the origin stays `http://127.0.0.1:8810`.

After the switch, the running service reloads the new package in the same process instead of exiting: `process.exit(0)` would end a process shared with stock services and the service is not guaranteed to come back on every firmware. The reload only runs once `active.json` and `current` are fully updated. It closes the old HTTP server and all connections, the companion (workers, torrent and Usenet engines, log share, keep-alives), the updater child and timers, then loads `versions/<id>/service.cjs` and binds `127.0.0.1:8810` again without a second listener. It confirms the new service answers on 8810 before the page reports success, then the page reloads to the new UI. If loading or starting the new package fails, the service restores `active.json` and `current` and starts the previous version in the same process; if that also fails, the page keeps the TV restart message. The shared update lock is held across install and reload, a second update or reload is refused while one runs, and the reload path never calls `process.exit`. The first update to a release with this reload still asks for a TV restart because the already-installed service has no reload code. The previous version stays available under `versions/` for rollback.

The stock VIDAA APIs used here are undocumented and may change with a firmware update. A TV restart completes every on-TV update, and Nuvio TV Installer remains the way to repair or remove the package.

## Updating from the TV

1. When the app shows an update notice for a newer release, choose **Install**.
2. The TV opens `/update.html`. Keep the page open while the package downloads and installs.
3. When the page reports the update installed, it reloads the service in place and reopens Nuvio when the installed version supports the reload. The first update to a release with in-place reload, or an update whose reload fails, asks for a TV restart (power button, then Restart) to load the new version. Without the update notice, open `http://127.0.0.1:8810/update.html` in TV Browser.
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

- A TV restart is required after an Installer install, repair or removal, and after the first on-TV update to a release with in-place reload (or any update whose reload fails). Later on-TV updates reload the service in place. The update page keeps working until a restart.
- On-TV updates need the TV to reach `api.github.com` and the release zip; no update server other than GitHub Releases is used.
- The first installation, repair and removal still require a computer or phone with Nuvio TV Installer and the TV Browser page.
- The internal VIDAA service and launcher interfaces are undocumented and may change with a firmware update. Physical-device validation is tracked in issue #790.

See the [installation guide](installation.md#vidaa-updates) and the [Nuvio TV Installer VIDAA guide](https://github.com/NuvioMedia/NuvioTVSmart-Installer/blob/main/VIDAA.md) for the concrete steps.
