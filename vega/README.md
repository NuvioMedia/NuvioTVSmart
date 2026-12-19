# Nuvio for Vega OS

Local ARM64 simulator build for the Vega 2.0 SDK. The package ID follows
the standard Android TV build (`com.nuvio.tv`).

From the repository root, with the Smart dependencies and local.properties
configured and the Vega CLI on PATH, run the following commands.

```sh
npm ci --prefix vega
npm run package:vega
vega virtual-device start
vega run-app vega/build/aarch64-release/nuvio-vega_aarch64.vpkg com.nuvio.tv.main -d VirtualDevice
```

Skip the start command if the simulator is already running. The build replaces
the generated vega/assets directory. Edit the shared Smart sources instead.
The WebView loads the packaged page and uses HTML video. Plain HTTPS HLS live
channels open in the native Vega player with Amazon's Shaka port, which the
first build downloads and compiles (git, Python 3 and Java are required).
Plugins run in a WebView worker and their requests go through the native shell.
Samsung and LG companion services, including P2P, are unavailable on this target.

Run the platform and translation checks with
`node --test js/platform/*.test.mjs js/platform/adapters/*.test.mjs js/i18n/*.test.mjs`.
