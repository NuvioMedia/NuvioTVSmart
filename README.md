<div align="center">

  <img src="assets/brand/app_logo_wordmark.png" alt="Nuvio" width="300" />

  <p>
    A free, open-source media app for your phone, your desktop, and the TV you already own.
    <br />
    Bring your own sources. Nuvio turns them into a library with artwork, ratings, subtitles, and your place saved on every screen.
  </p>

[Website](https://nuvio.tv) · [GitHub releases](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) · [Support Nuvio](https://nuvio.tv/support)

</div>

## Get Nuvio TV Smart

- [Nuvio TV Installer](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) for Windows, macOS, Linux, and Android
- Nuvio TV Installer for iPhone and iPad: [unsigned IPA](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) or [AltStore/SideStore source](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest/download/NuvioTVSmart-Installer-AltStore.json)
- [Samsung Tizen WGT](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest)
- [LG webOS IPK](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest): `NuvioTV-webOS-<version>.ipk` for 4K/8K TVs, `NuvioTV-webOS-FullHD-<version>.ipk` for Full HD and HD TVs
- [LG webOS Homebrew repository](https://raw.githubusercontent.com/NuvioMedia/NuvioTVWebOS/main/webosbrew/apps.json)
- [Amazon Vega OS VPKG](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest)
- [Hisense VIDAA package](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest)

Nuvio TV Smart is not in the TV app stores. Install it with Nuvio TV Installer from a computer or phone on the same network as the TV.

For Android TV, use [Nuvio TV](https://github.com/NuvioMedia/NuvioTV).

## Supported TVs

| TV                                | Torrent/P2P | Plugins | Notes                                                    |
| --------------------------------- | ----------- | ------- | -------------------------------------------------------- |
| Samsung Tizen 5 and later         | Yes         | Yes     |                                                          |
| Samsung Tizen 3 and 4 (2017–2018) | No          | No      | Some audio and subtitle features are limited             |
| LG webOS 5 and later              | Yes         | Yes     |                                                          |
| LG webOS 3 and 4 (2016–2019)      | No          | No      | No embedded track details; no trailers on webOS 3        |
| Amazon Fire TV Stick, Vega OS 2.0 | Yes         | Yes     | 4K Select (2025), HD (2nd Gen, 2026), 4K (3rd Gen, 2026) |
| Hisense VIDAA                     | Yes         | Yes     | No audio conversion for formats the TV cannot decode     |

Torrents and plugins run on the TV itself, without an external server. Fire TV Sticks with Fire OS use the Android TV app.

## Install

**Samsung Tizen**

1. On the TV, open **Apps** and press `12345` on the remote.
2. Turn on **Developer Mode**, enter the IP address of your computer or phone as **Host PC IP**, and restart the TV.
3. In Nuvio TV Installer, choose the Samsung TV, enter or search for its IP address, and press **Install / Update**.

**LG webOS**

1. On the TV, install the **Developer Mode** app from the LG store and sign in with an LG developer account.
2. Turn on **Developer Mode** and **Key Server**, and note the passphrase.
3. In Nuvio TV Installer, choose **LG TV**, enter the IP address and passphrase, and press **Install / Update**.

**Amazon Vega OS**

1. In Nuvio TV Installer, choose **Vega OS** and press **Install**. If Developer Mode is off, a guided setup turns it on with a free [Amazon developer account](https://developer.amazon.com/dashboard).
2. Turn off network debugging after use, and never forward port 5555 to the internet.

**Hisense VIDAA**

1. In Nuvio TV Installer, choose **VIDAA** and press **Install Nuvio TV**.
2. Open the address it shows in the TV's browser and press **Install Nuvio TV** there.
3. Restart the TV and open the **Nuvio** tile.

The [Installer README](https://github.com/NuvioMedia/NuvioTVSmart-Installer#use-it) covers certificates, logs, and errors.

## Updates

The app checks GitHub releases at startup and in **Settings → About**. Automatic installs can be turned on there for Samsung Tizen, LG webOS 5 and later, and Vega OS. Every download is verified with SHA-256 before it is used, and data and settings are kept.

- **Samsung Tizen:** downloads only the changed files and applies them at the next start.
- **LG webOS 5 and later:** installs the new package and reopens the app. webOS 3 and 4 use Homebrew Channel or Nuvio TV Installer.
- **Amazon Vega OS:** updates the interface in the app. Changes to the native package need Nuvio TV Installer.
- **Hisense VIDAA:** releases after 1.10.1 install updates from the notice on the TV. Earlier ones use Nuvio TV Installer. Restart the TV if asked.

Builds up to 1.6.1 need one manual update with Nuvio TV Installer. Before you go back to an older version, turn off **Install updates automatically**.

LG removes sideloaded apps when the Developer Mode session expires. On webOS 5 and later the app renews the session by itself while the TV is online.

## Build from source

```bash
git clone https://github.com/NuvioMedia/NuvioTVSmart.git
cd NuvioTVSmart
npm install
npm run build
```

Nuvio TV Smart is built with JavaScript, HTML, CSS, and platform TV APIs. Development requires Node.js and npm. The build emits a modern bundle and an ES5 one for older TVs, and the app loads the right one at startup.

### TV packages

```bash
npm run package:tizen        # unsigned WGT, signed by Nuvio TV Installer
npm run package:tizen:store  # signed Seller Office WGT, requires Tizen Studio and a security profile
npm run package:webos        # requires the webOS tools
npm run package:vidaa:zip

npm ci --prefix vega
npm run package:vega            # Fire TV Stick, ARMv7
npm run package:vega:simulator  # Apple silicon simulator
```

Packages contain the keys from your `local.properties`, so keep local builds private.

Vega packages require macOS on Apple silicon, Node.js 22.22.3+ or 24.15+, the Vega 2.0 SDK on `PATH`, Java, Python 3, Git, CMake, Ninja, and Perl. The first build downloads and compiles the native libraries.

To run the VIDAA build on a computer, start `services/vidaa/runtime/service.cjs` with Node.js 20 and open `http://127.0.0.1:8810/`.

### Checks

Run these before opening a pull request:

```bash
npm ci --prefix vega --ignore-scripts
npm run lint
npm test
```

## Credits

The VIDAA remote, keyboard, and playback fixes come from [boulete31/nuvio-vidaa](https://github.com/boulete31/nuvio-vidaa) (GPL-3.0).

## License

[GNU General Public License v3.0](./LICENSE)
