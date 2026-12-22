# Nuvio for Vega OS

Fire TV ARMv7 and Apple Silicon simulator builds for the Vega 2.0 SDK. The package ID follows
the standard Android TV build (`com.nuvio.tv`).

From the repository root, with the Smart dependencies and local.properties
configured and the Vega CLI on PATH, run the following commands.

```sh
npm ci --prefix vega
npm run package:vega             # Fire TV Stick, 32-bit ARM
npm run package:vega:simulator   # Apple Silicon, 64-bit ARM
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
it for the selected target with `scripts/prepare-vega-engine.sh` (git, CMake, Ninja and Perl
are required). `engine/compat` adapts it to the SDK's older C++ library.
Usenet and the phone setup pages run in `engine/local`, a Go library built with
[Nuvio Usenet Engine](https://github.com/NuvioMedia/nuvio-usenet-engine), the
engine of the Android, iOS and desktop apps. `scripts/prepare-vega-local.sh`
compiles it with a pinned Go toolchain. It answers the `/nzb` routes of the other
TVs' media service on a loopback address that only the page knows, including the
provider test, the connection tuner and the provider statistics. It also applies
the Usenet performance settings, which the Samsung and LG runtime ignores.
The phone pages are the shared `services/*.cjs` files: `companion/httpServer.js`
gives them Node's http server on top of a native listener on the local network.
The library stays separate from the torrent engine and loads on first use: the Go
runtime needs static thread storage, which is too small for the torrent, TLS and
audio libraries linked into the main module.
The other Samsung and LG companion services are unavailable on this target.

Run the platform and translation checks with
`node --test vega/src/*.test.mjs vega/companion/*.test.mjs js/platform/*.test.mjs js/platform/adapters/*.test.mjs js/i18n/*.test.mjs`.
With FFmpeg development libraries, pkg-config and a C++17 compiler installed, also run `node --test scripts/test-vega-audio.mjs scripts/test-vega-video.mjs scripts/test-vega-video.mjs` from the repository root.
`bash scripts/prepare-vega-local.sh aarch64 test` runs the tests of the Usenet and phone services on this computer.

## Device and release builds

**Amazon Fire TV Stick with Vega OS 2.0** — Fire TV Stick 4K Select (2025), Fire TV Stick HD (2nd Gen, 2026) and Fire TV Stick 4K (3rd Gen, 2026). Check **Settings → My Fire TV → About** and [Amazon's device list](https://developer.amazon.com/docs/vega/2.0/vega-release-notes). For Fire OS devices, including earlier Android-based Sticks, use [Nuvio for Android TV](https://github.com/NuvioMedia/NuvioTV).

Use macOS on Apple Silicon with Node 22.22.3+ or 24.15+, the Vega 2.0 SDK, Java, Python 3, Git, CMake, Ninja and Perl. Install both sets of npm dependencies and configure Smart's local.properties. Build one architecture at a time. The release script derives the manifest version and build number from the root package version (major × 1,000,000 + minor × 1,000 + patch). It restores the template after packaging.

Publish both the ARMv7 package (`vega/build/NuvioTV-Vega-armv7-<version>.vpkg`) and the generated web-interface archive (`vega/build/NuvioTV-Vega-UI-<version>-<shell>.zip`) on the matching Smart release. For a v-prefixed tag include the v in the VPkg asset name (the UI archive keeps the bare version in its own name, as `scripts/vega-web-package.mjs` emits it). The release workflow installs the pinned SDK on a GitHub-hosted macOS ARM64 runner and uploads both assets. Branch builds omit release credentials. The simulator package cannot run on the Sticks.

For sideloaded installs, the app checks GitHub and the external Installer verifies the package SHA-256 before sending it over VDA. There is no silent on-device native package replacement. Web-interface updates install inside the WebView through IndexedDB with SHA-256 verification, a two-slot rollback and a 45-second first-launch watchdog; a new shell hash requires a new VPKG from the Installer. For store distribution follow [Amazon's VPKG submission rules](https://developer.amazon.com/docs/vega/2.0/app-submission) and increase the build number for each upload. See [Vega update notes](../docs/vega-updates.md).

## Device verification checklist

- Exercise installation, launch, in-place update with retained profiles, remote navigation, background/resume and network recovery on each physical model.
- Check 4K, HDR, audio passthrough, AC3/EAC3, seeking and long sessions under memory pressure. On the HD Stick, Amazon documents a missing HEVC decoder on OS 2.0. Prefer H.264 when unavailable.
- Repeat plugin, live HLS/DASH, subtitle, authorized ClearKey and authenticated Debrid tests on device. Check P2P consent, cache limits, torrent subtitles and repeated source changes with freely distributed media.
- Compare audio conversion, subtitle processing and other Samsung/LG service features individually. The Vega shell implements a subset. Physical-device validation is pending.

## Smart TV feature mapping

| Smart TV feature                                              | Vega OS implementation                                            | Scope                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service status, ping, keep-alive and EngineFS diagnostics     | Native session, engine events and torrent stats                   | No separate Node service or LG service heartbeat                                                                                                                                                                                                                                                                                                                                          |
| Video playback, redirects and request headers                 | Native player, Shaka, range reader and native HTTP bridge         | Some server-specific proxy and HTTP fallback rules remain specific to Tizen                                                                                                                                                                                                                                                                                                               |
| Audio track discovery and switching                           | Mediabunny file tracks and Shaka audio tracks                     | Passthrough depends on the device and audio receiver                                                                                                                                                                                                                                                                                                                                      |
| Audio conversion                                              | Native FFmpeg decoder, resampler and AAC-LC encoder               | File playback converts DTS and TrueHD, plus FLAC, AC3 and EAC3 when native support is missing. 5.1 AAC is kept when the device supports six-channel AAC; passthrough still depends on the device and connected receiver                                                                                                                                                                   |
| Subtitle tracks, text windows and timelines                   | Shared Matroska and MP4 tx3g readers                              | Torrent playback uses the engine's local range URL                                                                                                                                                                                                                                                                                                                                        |
| Bitmap preparation and windows                                | Shared PGS and VobSub handlers                                    | Decoding uses the packaged subtitle library                                                                                                                                                                                                                                                                                                                                               |
| External subtitles and AutoSync                               | Shared subtitle loader, alignment worker and retimer              | On Vega the audio meter decodes the selected track in the native engine and sends only RMS levels to the WebView (no Web Audio on the native surface). Local files read the selected track directly; HLS and DASH decode the audio SourceBuffer fMP4 fragments near the playback clock without touching Shaka variants or ABR                                                             |
| Plugin service and HTTP requests                              | QuickJS worker plus native fetch                                  | No Samsung or LG certificate service                                                                                                                                                                                                                                                                                                                                                      |
| Torrent create, stream, stop, cache and stats                 | Native Nuvio Engine                                               | Multiple files, peer stats, consent and settings use the shared Smart interface                                                                                                                                                                                                                                                                                                           |
| Usenet playback, provider test, tuner and statistics          | Nuvio Usenet Engine behind the shared `/nzb` routes               | Private network servers follow the Usenet setting, as on Android TV                                                                                                                                                                                                                                                                                                                       |
| Phone pages for Usenet, badges, Debrid format, posters, fonts | Shared service files over a native local network listener         | The phone and the Stick must be on the same network                                                                                                                                                                                                                                                                                                                                       |
| Video scaling                                                 | Native fit/fill/stretch, window viewport zoom and cropped headers | The 115% / 133% presets crop the video surface window viewport on Vega OS 2.0 for every codec the device decodes, including VP9 and AV1, and for HLS/DASH streams without reopening the source or changing adaptive quality. If the viewport API is unavailable, local H.264/HEVC files fall back to cropped decoder headers. While paused the surface updates on the next rendered frame |
| Suspend and return                                            | Release the decoder, preserve the current session, then reopen it | After process termination, reopening the same VOD URL on the same profile within 90 seconds recovers the saved time once. URLs and headers are excluded from the saved record                                                                                                                                                                                                             |
| Service updates and developer session renewal                 | GitHub version checks, web UI self-update and VDA Installer       | Web interface updates install in-app with rollback; native VPKG updates still use the Installer. Developer Mode is managed by Amazon                                                                                                                                                                                                                                                      |

### Surface and audio checks on the development branch

The Vega 2.0 simulator played VP9 in DASH and Matroska. For VP9 files the player uses WebM video segments
when the device supports them. Audio keeps its own buffer. Test seek and 100% → 115% → 133% → 100% without
reopening the video. AV1 still requires a device with a working decoder. The simulator did not play the AV1 samples.

Adaptive audio checks covered HLS with MPEG-TS and fMP4 segments and DASH with AVC or VP9 video and AAC audio.
The meter follows the audio buffer timestamp offset and clears queued samples when changing tracks.
The tests measure playback and audio levels, not the accuracy of automatic subtitle alignment for every stream.

### Release verification

Smart 1.8.0 pairs with Installer 2.1.1. Local testing covered installation, launch, log retrieval and version comparison on the aarch64 simulator. A simulated release exercised automatic interface installation and recovery from a corrupted archive. ARMv7 packaging and host codec checks do not verify HDMI output. Confirm the device checklist on physical hardware, including receiver capabilities and long suspend cycles.

The audio bridge uses [FFmpeg 7.1.3](https://ffmpeg.org/releases/ffmpeg-7.1.3.tar.xz).
See [the build script](../scripts/prepare-vega-audio.sh) for the source checksum,
configuration and link inputs. The package includes the LGPL 2.1 text. To test
the converter with synthetic input on the host, install FFmpeg development
libraries, pkg-config and a C++17 compiler and run
`node --test scripts/test-vega-audio.mjs scripts/test-vega-video.mjs` from the repository root.
