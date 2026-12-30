<div align="center">

  <img src="assets/brand/app_logo_wordmark.png" alt="Nuvio" width="300" />

  <p>
    <strong>Port non ufficiale per Xbox Series X|S (Developer Mode)</strong> basato su <a href="https://github.com/NuvioMedia/NuvioTVSmart">NuvioMedia/NuvioTVSmart</a> (GPL-3.0).
    <br />
    A free, open-source media app for your phone, your desktop, and the TV you already own.
    <br />
    Bring your own sources. Nuvio turns them into a library with artwork, ratings, subtitles, and your place saved on every screen.
  </p>

[Website](https://nuvio.tv) · [GitHub releases](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) · [Support Nuvio](https://nuvio.tv/support)

</div>

## Get Nuvio TV

Nuvio TV supports **Samsung Tizen TVs from 2017 onward (Tizen 3+)**, **LG webOS TVs from 2016 onward (webOS 3+)**, **Vega OS 2.0** and **Hisense VIDAA TVs** through the guided Nuvio TV Installer flow.
The startup compatibility baseline is Samsung Tizen 3.0 / Chromium 47 and LG webOS 3.0 / Chromium 38 when the platform reports those versions.

The package ships two application bundles built from the same source: the current bundle for Chromium 56 and newer, and an ES5 bundle for older engines. The boot guard selects the correct one before the app starts, so the package, app id, data and UI are the same on every supported TV. Only the JavaScript engine target changes.

Platform capabilities are intentionally version-dependent:

- **Xbox Series X|S (Developer Mode — port non ufficiale)** — shell UWP C# (`xbox/NuvioXbox`) con WebView2 trasparente e player nativo **LibVLCSharp**, controller Xbox (D-pad/stick, A/B, dorsali/grilletti player, tastiera a schermo nativa), interfaccia 1920×1080 con margini sicuri TV e bridge HTTP senza blocchi CORS. In questa **v1** P2P/torrent diretto e plugin JS locali sono nascosti e disattivati (dipendono dai servizi locali delle Smart TV); sono supportati i link HTTP diretti, gli add-on Stremio HTTP e i servizi Debrid. Vedi [docs/INSTALLA_XBOX.md](docs/INSTALLA_XBOX.md) e [docs/PIANO.md](docs/PIANO.md).
- **Hisense VIDAA** — the app and its local service run on the TV's own Node runtime from `/APPS/nuvio-app/`; the local companion provides torrent/P2P through the bundled engine, Usenet, plugins, embedded subtitle extraction and the loopback media relay. Installation uses the TV Browser page served by Nuvio TV Installer; after that the TV needs no computer, phone, root, DNS or router change. The stock launcher still requires an active network link, and the internal VIDAA interfaces used for installation may change with a firmware update.
- **Amazon Fire TV Stick with Vega OS 2.0** — Fire TV Stick 4K Select (2025), Fire TV Stick HD (2nd Gen, 2026) and Fire TV Stick 4K (3rd Gen, 2026). Check **Settings → My Fire TV → About** and [Amazon's device list](https://developer.amazon.com/docs/vega/2.0/vega-release-notes). For Fire OS devices, including earlier Android-based Sticks, use [Nuvio for Android TV](https://github.com/NuvioMedia/NuvioTV).
- **LG webOS 3.x** — the app, direct playback and external subtitles are supported. The companion service (embedded track metadata and torrent/P2P) and plugins are unavailable because the runtime has neither Node 8 nor WebAssembly; trailers are unavailable because Chromium 38 cannot run the trailer embed.
- **LG webOS 4.x** — the app, direct playback and external subtitles are supported. The companion service (embedded track metadata and torrent/P2P) is unavailable because webOS 4 runs Node 0.12; plugin execution requires webOS 5.
- **Samsung Tizen 3.x** — the app and direct playback are supported, but torrent/P2P and plugins are unavailable by design.
- **Samsung Tizen 4.x** — the app and direct playback are supported, but torrent/P2P playback is unavailable by design. Some advanced audio and subtitle features may also be limited.
- **Samsung Tizen 5.x** — torrent/P2P playback is supported through the bundled local EngineFS service. The packaged PluginService, plugin execution and remote plugin synchronization also run on Tizen 5.x, including the Node 4.4.3 service runtime of Tizen 5.5.
- **Samsung Tizen 6+** — torrent/P2P and the packaged PluginService are supported. Plugin execution requires the packaged service plus the TV runtime's Worker and WebAssembly support. Tizen 6 and later use the same current Tizen service pipeline.
- **LG webOS 5.x** — torrent/P2P and the packaged plugin service are supported, with the limited plugin resource quotas used by the older webOS runtime.
- **LG webOS 6+** — torrent/P2P and the packaged plugin service are supported with the modern plugin resource quotas.

On Tizen 5+ and LG webOS, torrent/P2P uses only the bundled local companion service; no external torrent streaming server is configured or required.

- [Nuvio TV Installer](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) for Windows, macOS, and Linux
- [Nuvio TV Installer for iPhone and iPad](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) as an unsigned IPA, also available as an [AltStore/SideStore source](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest/download/NuvioTVSmart-Installer-AltStore.json)
- [Nuvio TV Installer for Android](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) as an APK for phones and tablets

Each release carries the latest [Nuvio TV Installer](https://github.com/NuvioMedia/NuvioTVSmart-Installer/releases/latest), which has its own versions and updates itself.

- [Nuvio TV VIDAA package](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) for Nuvio TV Installer (`NuvioTV-VIDAA-<version>.zip`)
- [Samsung Tizen WGT](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) for manual installation
- [LG webOS Homebrew repository](https://raw.githubusercontent.com/NuvioMedia/NuvioTVWebOS/main/webosbrew/apps.json)
- [LG webOS IPK](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) for manual installation: `NuvioTV-webOS-<version>.ipk` for 4K/8K TVs, `NuvioTV-webOS-FullHD-<version>.ipk` for Full HD and HD TVs, where the other one fills only part of the screen

Nuvio TV is not in the TV app stores. Install it from a computer or phone on the same network as the TV; on VIDAA the Installer opens one guided page in TV Browser to transfer the package.

### Samsung Tizen

1. On the TV, open **Apps** and press `12345` on the remote.
2. Turn on **Developer Mode** and enter the IP address of your computer or phone as **Host PC IP**.
3. Restart the TV.
4. Open Nuvio TV Installer, choose the Samsung TV, enter its IP address or find it with the magnifier, then press **Install / Update**.

### LG webOS

1. On the TV, install the **Developer Mode** app from the LG store and sign in with an LG developer account.
2. Turn on **Developer Mode** and **Key Server**, and note the passphrase.
3. Open Nuvio TV Installer, choose **LG TV**, enter the TV's IP address and the passphrase, then press **Install / Update**.

### Hisense VIDAA

1. Open Nuvio TV Installer 2.3.1 or later on Windows, macOS, Linux, Android, iPhone or iPad on the same trusted home network as the TV.
2. Choose **VIDAA**, pick this device's network address and a GitHub release (or a local `NuvioTV-VIDAA-<version>.zip`), then press **Install Nuvio TV**.
3. Open the displayed address in the TV's built-in browser and press the single **Install Nuvio TV** button. The Installer shows live progress while the TV verifies the package, writes `/APPS/nuvio-app/`, registers the local service and adds the **Nuvio** tile.
4. Restart the TV (power button → Restart, or unplug briefly) and open the **Nuvio** tile on the home screen. No root, DNS or router change is needed, and the computer or phone is only used for this one-time step. Updates and removal use the same Installer page; a TV restart applies them. See [VIDAA updates](docs/vidaa-updates.md) for the update flow, data preservation and rollback details.

The internal VIDAA service and launcher interfaces are undocumented and can change with a firmware update. The flow is tested locally and in the Android emulator/iOS simulator, and on physical Hisense M2SE Pro and U7Q TVs (reports in issue #790).

The [Installer guide](https://github.com/NuvioMedia/NuvioTVSmart-Installer#use-it) covers errors, certificates and updates.

### Amazon Fire TV Stick · Vega OS

1. Update to Vega OS 2.0. On the same trusted network, open Nuvio TV Installer 2.2.0 or later on Windows, macOS, Linux, Android, iPhone or iPad. Select **Vega OS** and choose a GitHub version or a local ARMv7 `.vpkg`. The IP address is optional.
2. Choose **Install**. If the Stick is ready, the installation starts at once. If Developer Mode is off, a guided setup turns it on during the installation, without the Vega SDK: sign in with a free [Amazon developer account](https://developer.amazon.com/dashboard), type the code shown by the TV and set Connection Mode to TCP/IP. The Installer finds the Stick, installs Nuvio TV and opens it. **Logs** exports the last 128 KiB of available Nuvio logs. Review the file before sharing it.
3. For updates, install the newer package over the existing app. Uninstalling first can erase local data. Disable network debugging after use. Never forward port 5555 to the internet.

The app checks for newer stable GitHub releases at startup and in **Settings → About**. It prompts only when the matching ARMv7 package is available. Sideloaded builds use the Installer for installation and for native package updates; web-interface updates install on the TV itself as described below. An external scheduler can run the [Installer CLI](https://github.com/NuvioMedia/NuvioTVSmart-Installer) while VDA is reachable. See [Vega build and test notes](vega/README.md) for limitations and [Vega update notes](docs/vega-updates.md) for the update design and sources.

### Tizen, webOS and Vega self-updates

Samsung Tizen, LG webOS and Vega OS builds include the in-app self-update flow. VIDAA does not: see [VIDAA updates](#vidaa-updates). The app checks GitHub Releases in the background and shows a banner when a newer version is available. `Settings > About` exposes the shared controls: **Automatic update banner** (on by default), **Install updates automatically** (off by default, so updates stay manual unless enabled), **Notify after automatic updates** (shown when automatic installs are on) and **Check for updates**. With automatic installs off, the banner offers manual **Download** and **Install** actions with the release size and notes. Vega uses the same flow for the web interface; its native package still uses Nuvio TV Installer (see below).

> **First manual update required:** builds up to 1.6.1 do not include the complete self-update flow, and Vega OS support starts with **Smart 1.7.0** and **Installer 2.1.0**. Universal Vega zoom and adaptive audio AutoSync arrive with **Smart 1.8.0** and **Installer 2.1.1**. LG TVs that are not 4K get their own package with **Smart 1.8.1** and **Installer 2.1.2**. Guided Developer Mode setup for Vega OS arrives with **Installer 2.2.0**. Install a build with the updater **once manually** with Nuvio TV Installer or the release package for your TV. After that, compatible interface updates install directly on the TV. Use the Installer for native package changes and downgrades.

### Vega updates

For the first installation, select **Vega OS** in Installer 2.2.0 or later. Choose the GitHub release or its ARMv7 `.vpkg`; the Installer guides you if Developer Mode is off. Leave the UI ZIP to the app. Installing a lower native version than the previous package or active interface pauses automatic updates. To resume, enable **Install updates automatically** in **Settings → About**.

On Vega OS 2.0 the native shell (`.vpkg`) cannot replace itself. Each release publishes the ARMv7 package together with a shell-matched web-interface archive (`NuvioTV-Vega-UI-<version>-<shell>.zip`) containing the app bundle, player chunk, CSS and translations. The in-app updater verifies the archive SHA-256 against the GitHub release digest, checks its manifest against the installed shell, stores it in IndexedDB and activates it on the next launch. A failed launch rolls back to the previous web interface or to the package's bundled UI. Updates that change native code, packaged assets or the loader get a new shell hash and are not offered as web updates: download and install those with Nuvio TV Installer (or from Amazon Appstore where available).

### Tizen updates

On Samsung Tizen, the updater reads the release WGT and its `update.json` manifest, downloads only changed files with SHA-256 verification into the app's `wgt-private` update directory, and applies the staged update automatically on the next app start. It pauses while video is playing, resumes interrupted downloads, verifies the packaged services, and falls back to the installed package if an update cannot be applied. The ordinary flow uses the shell 2 updater; TVs on an older build or without shell 2 need the one manual update to 1.6.2 described above. When installing an older version, turn off **Install updates automatically** first; the installer asks for confirmation and the new loader turns automatic installs off on the first start after a downgrade.

### webOS updates

On LG webOS 5+, the app checks GitHub Releases and updates itself without Homebrew Channel or any other third-party app. The packaged companion service downloads the release IPK into the developer staging area, verifies its SHA-256 against the GitHub release digest, and installs it through LG's own `com.webos.appInstallService/dev/install` service via `luna-send-pub`. The app closes during the install and the detached updater reopens it when the new version is ready. Full HD and HD TVs get the release's Full HD package. Automatic installs wait until the app is idle, and the next launch shows the release notes when **Notify after automatic updates** is enabled. A Developer Mode or rooted setup is still required to install the app in the first place. Builds up to 1.6.1 do not contain the direct updater, so the one-time manual update to 1.6.2 is required; after that, later releases update directly on the TV.

On webOS 3/4, where the companion service is unavailable, the app uses Homebrew Channel when it is present and otherwise keeps the manual installer prompt and the IPK from GitHub Releases. Updating once from an older build to a build with the direct updater still uses the previous Homebrew/manual route; later updates work directly on the TV.

See [`docs/webos-updates.md`](docs/webos-updates.md) for the API compatibility notes and sources checked on GitHub and LG documentation.

On webOS 5+, the Developer Mode session is renewed automatically, with no setting (Android TV has none). The packaged companion service schedules an hourly system activity and, through LG's official Developer Mode endpoint, renews the session when less than 40 days of its 1000 hours remain. Every app launch also checks it right away, without opening other apps; a session renewed in the last 12 hours is left alone. The session token is read locally from `/var/luna/preferences/devmode_enabled`, is only sent to `developer.lge.com`, and is never stored in app state, logs or third-party services. Rooted TVs without a Developer Mode session token are left untouched. Renewal cannot revive an already expired session or a TV that stays offline.

### VIDAA updates

Hisense VIDAA has no in-app self-update. The app and its local service are installed and updated together through Nuvio TV Installer, and the TV must be restarted because it starts the service from `/APPS/nuvio-app` at boot. The app still checks GitHub Releases on startup and in **Settings → About** and, when the release contains the VIDAA `.zip` with a GitHub SHA-256 digest, shows the release notes with instructions to update with the Installer. It offers no download or install action and no automatic updates.

To update, choose **VIDAA** in Nuvio TV Installer, install the newer release or a local `NuvioTV-VIDAA-<version>.zip` over the current version, then restart the TV. The local origin stays `http://127.0.0.1:8810`, so app data and settings are kept; the previous version is restored if the TV-side install fails and older versions stay under `/APPS/nuvio-app/versions/`. See [`docs/vidaa-updates.md`](docs/vidaa-updates.md) for the full flow, rollback and rationale.

## Build from source

```bash
git clone https://github.com/NuvioMedia/NuvioTVSmart.git NuvioTVSmart
cd NuvioTVSmart
npm install
npm run build
```

Before a pull request, run what CI runs:

```bash
npm ci --prefix vega --ignore-scripts
npm run lint
npm test
```

Build TV packages with:

```bash
npm run package:tizen
npm run package:tizen:store
npm run package:webos
npm run package:vidaa:zip
npm run package:xbox
# Vega SDK 2.0 on PATH
npm ci --prefix vega
npm run package:vega
```

`npm run build` emits the modern `app.bundle.js` and the ES5 `app.bundle.legacy.js`; the boot guard loads the matching bundle at runtime. Both are included in the same WGT/IPK.

`package:vidaa:zip` creates the `NuvioTV-VIDAA-<version>.zip` asset used by Nuvio TV Installer. `package:tizen` creates the unsigned WGT used by development and the Nuvio TV Installer. The installer signs it locally for the target TV before installation. `package:tizen:store` is a separate Seller Office build: it requires Tizen Studio/Web CLI and a configured security profile, and creates the signed Store package with the local EngineFS service included so Tizen 5+ retains torrent/P2P playback. Tizen 4 still reports P2P as unsupported at runtime. Nuvio TV is built with JavaScript, HTML, CSS, and platform TV APIs. Building requires Node.js and npm; package installation additionally requires the relevant Tizen or webOS tools.

## License & Credits

- Original project: [NuvioMedia/NuvioTVSmart](https://github.com/NuvioMedia/NuvioTVSmart) — [GNU General Public License v3.0](./LICENSE)
- Xbox UWP shell, WebView2 bridge, controller polling, and LibVLCSharp `HttpMediaInput`/`VlcPlayer` reference & adapted code: [sharktie/nuvio-uwp-vlc](https://github.com/sharktie/nuvio-uwp-vlc) (GPL-3.0)
- This repository branch (`xbox-port`) is an **unofficial community port** for Xbox Series X|S Developer Mode, released under [GNU General Public License v3.0](./LICENSE).
