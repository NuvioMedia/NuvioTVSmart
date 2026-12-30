# VIDAA updates

Nuvio TV for Hisense VIDAA does not update itself in the app. The app and its local service are installed and updated together with Nuvio TV Installer, and the TV must be restarted for the new version to take effect. The app still checks GitHub Releases and tells the user when a newer VIDAA package is available, but it never downloads or installs that package itself.

## What the app does

- On startup and from **Settings → About → Check for updates**, the app reads the latest stable release from GitHub.
- An update notice is offered only when the release contains the public `NuvioTV-VIDAA-<version>.zip` asset with a GitHub SHA-256 digest and the release is newer than the installed version.
- The notice shows the release notes and a clear instruction: update with Nuvio TV Installer on the same network, install the new package over the current version, then restart the TV.
- It has no **Download** or **Install** action and no automatic update option. Dismissing the notice remembers that release tag for the current installation until a newer release appears or the user checks again from Settings.
- The **Check for updates** row in Settings only checks GitHub. It does not download or replace anything, and an offline check simply reports a failure.

There are no update banner, automatic install or auto-update notification settings on VIDAA (the same is true on webOS 3/4 and browser builds without a self-updater).

## Why self-update is not available

The VIDAA package is a Web app paired with a local Node service. The Installer registers the service as `nuvio-tv` in `/APPS/pkgs/serviceinfo.json` with `autoStart`, points it at the small `/APPS/pkgs/nuvio-tv-service.js` launcher that loads the active package from `/APPS/nuvio-app/versions/<version>-<hash>/service.cjs`, and adds the Nuvio tile to `/APPS/websdk/Appinfo.json`. At boot the TV starts that service, which listens only on `127.0.0.1:8810` and serves the Web app and companion APIs from the same origin.

Stock VIDAA provides no supported API for a sideloaded app or its service to replace its own package, switch its service entry and restart the TV. Replacing the running service files in place would leave the already-loaded Node process on the old code while the page could load new files, mixing versions. Root, a custom DNS/router or developer partner access is not required for installation and is not used for updates. The Installer therefore performs the package handoff through the TV Browser page, where the stock Web APIs can write `/APPS/nuvio-app`, and the TV restart loads the new package and service cleanly.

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

- A TV restart is always required after installing, updating or removing the VIDAA package; until the restart the old service process remains loaded.
- Updates require a computer or phone with Nuvio TV Installer and the TV Browser page; there is no unattended or scheduled VIDAA update path on the TV.
- The internal VIDAA service and launcher interfaces are undocumented and may change with a firmware update. Physical-device validation is tracked in issue #790.
- GitHub release checks require the TV to reach `api.github.com`; no update server other than GitHub Releases is used.

See [`README.md`](../README.md#vidaa-updates) and the [Nuvio TV Installer VIDAA guide](https://github.com/NuvioMedia/NuvioTVSmart-Installer/blob/main/VIDAA.md) for the concrete steps.
