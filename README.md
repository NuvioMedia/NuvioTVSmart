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

Nuvio TV Smart runs on Samsung Tizen 3+, LG webOS 3+, Amazon Fire TV Stick with Vega OS 2.0, and Hisense VIDAA. It is not in the TV app stores: install it with Nuvio TV Installer from a computer or phone on the same network as the TV. See the [installation guide](docs/installation.md) for steps, updates, and what each TV version supports.

For Android TV, use [Nuvio TV](https://github.com/NuvioMedia/NuvioTV).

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

# Requires Vega SDK 2.0 on PATH
npm ci --prefix vega
npm run package:vega
```

### Checks

Run these before opening a pull request:

```bash
npm ci --prefix vega --ignore-scripts
npm run lint
npm test
```

## License

[GNU General Public License v3.0](./LICENSE)
