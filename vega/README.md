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
The page runs in a WebView inside a transparent modal window, because the native
video surface covers everything in its own window. That window gets no remote
focus, so the shell forwards the remote keys to the page and opens the system
keyboard for its text fields.

The shared video element drives one native player. MP4 and Matroska files are
read by range and passed to it through Media Source Extensions, which is what
makes seeking and audio track selection work. HLS and DASH use Amazon's Shaka
port, which the first build downloads and compiles (git, Python 3 and Java are
required). Any other file is opened directly by URL.
Plugins run in a WebView worker and their requests go through the native shell.
ClearKey MP4 fragments are decrypted in the shell (`src/cenc.ts`), because Vega
cannot create MediaKeys for that key system.
Subtitles embedded in Matroska and MP4 files are read by `companion/`, which
bundles the webOS and Tizen readers for the shell and answers the same requests.
Page requests that CORS blocks, such as Real-Debrid and TorBox, are repeated by
the shell (`js/platform/vega/vegaFetch.js`).
Torrents use [Nuvio Engine](https://github.com/NuvioMedia/nuvio-engine), the
library of the mobile and desktop apps. `engine/` wraps it in a native module and
`src/torrentEngine.ts` answers the page. The first build downloads and compiles
it for aarch64 with `scripts/prepare-vega-engine.sh` (git, CMake, Ninja and Perl
are required). `engine/compat` adapts it to the SDK's older C++ library.
The other Samsung and LG companion services are unavailable on this target.

Run the platform and translation checks with
`node --test vega/src/*.test.mjs vega/companion/*.test.mjs js/platform/*.test.mjs js/platform/adapters/*.test.mjs js/i18n/*.test.mjs`.
