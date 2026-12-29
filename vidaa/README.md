# VIDAA local runtime

`NUVIO_LOCAL_PROPERTIES=/path/to/local.properties npm run package:vidaa` writes the application
and its service to `vidaa/runtime`. It contains the configured keys: keep it private.
`npm run package:vidaa:zip` also creates the `NuvioTV-VIDAA-<version>.zip` asset for Nuvio TV
Installer and GitHub releases.

`vidaa/runtime/service.cjs` is one self-contained entry used by both the local test and the TV
service manager. It includes the app under `web/`, the local companion, the EngineFS workers,
`vidaa.json` with SHA-256 for every file, and the configured app environment. Run it with Node 20
and open http://127.0.0.1:8810/. On a VIDAA TV, Nuvio TV Installer writes the extracted package
under `/APPS/nuvio-app/versions/<version>-<hash>/`, points `/APPS/nuvio-app/current` at it, and
registers the `nuvio-tv` ExtJSService (`autoStart`) and tile in the TV registries. The tile,
name, icon and web assets are the same Nuvio app used on the other TV targets. The TV runs the
service on its own Node runtime; no computer, phone, root, DNS or router change is needed after
installation. Only a one-time TV Browser page served by the Installer is required to transfer
the package.

One process listens on 127.0.0.1 and gives the page what the companion services give the other TVs.
Media range reads reuse keep-alive connections and forward the reader's User-Agent; failed requests return
the real error code and message (URLs removed) instead of a generic failure.

| Part                                                               | File                                |
| ------------------------------------------------------------------ | ----------------------------------- |
| Application files with byte ranges                                 | `service.cjs`                       |
| Private requests, embedded tracks and subtitles, phone setup pages | `companion.cjs`                     |
| Streams with headers, HLS, DASH and plugin requests                | `transport.cjs`                     |
| Torrents in a worker, 32 MB of pieces in memory                    | `torrents.cjs`, `engine-worker.cjs` |
| Usenet in a worker, started by the first NZB                       | `usenet.cjs`, `usenet-worker.cjs`   |

Private requests need the page origin and a token created at every start. The service never
connects to loopback or link-local addresses: a TV can run its own privileged services there.
Media can come from the home network, plugin requests cannot. Phone setup pages open a
temporary port on the home network while their dialog is on screen, as on the other TVs.

`node vidaa/verify-runtime.cjs` checks login, the plugin worker and the service in Chromium,
`--catalog` also loads the public catalog. Not available yet: TV hardware validation. The Installer flow, update,
rollback and removal are covered by local Node tests and Chromium simulation; they still need
validation on a physical TV and a second model/firmware. The VIDAA interfaces used for
registration and autoStart are undocumented and may change with a firmware update.

Not available yet: audio conversion for formats the TV cannot decode and in-app updates. VIDAA
updates are applied by Nuvio TV Installer; the TV reads the local service at boot, so a TV restart
is required. Remote launch and installed-app logs need VIDAA's proprietary RemoteNow MQTT
pairing (client certificate plus PIN/token on port 36669), which the Installer does not ask for;
after the restart the user opens the Nuvio tile on the TV. VIDAA Lab keeps the browser diagnostics.

The remote, keyboard, stalled playback and slow title fixes come from
[boulete31/nuvio-vidaa](https://github.com/boulete31/nuvio-vidaa) (GPL-3.0), measured on a
Hisense M2SE Pro.

# VIDAA local lab

Run `npm ci`, then `npm run package:vidaa:lab` from the Smart root with Node 22, a POSIX shell and FFmpeg with libx264, libx265 and libvpx-vp9.
The output in `vidaa/dist` contains an isolated test UI and a local HTTP service.
Run `node vidaa/dist/service.cjs` and open http://127.0.0.1:8810/ on the same machine.
Select guest mode with the arrow keys and Enter. Stop with Ctrl+C.

The build uses an offline account endpoint and excludes local.properties. Use a disposable
browser profile. The test page limits content to its own origin. Its in-memory add-on supplies six
synthetic titles and WebVTT subtitles. The MKV also includes two silent audio tracks
and SubRip. The isolated origin is intended for guest tests only.

For the automated check, install playwright-core 1.50.1 in a separate test directory,
install its matching Chromium build and include that directory's node_modules in NODE_PATH.
Run `node vidaa/simulate.cjs`. Each viewport gets a fresh profile. Requests outside the
local origin are blocked. The test drives onboarding with keyboard events, restarts
the loopback server and selects the stored guest profile.

The simulator runs desktop Chromium. It does not emulate a hardware decoder or a TV OS.
In the lab build the service only serves packaged files. Retail package support, runtime permissions and power
cycle tests are still open. The Installer can stage the web folder as a temporary LAN preview. Its diagnostic
page opens the guest demo with a separate on-screen remote in Installer. The test
browser can only poll for predefined keys. It has no access to the operating system.
All preview resources still depend on the active test session.

Use `node vidaa/simulate.cjs --interactive` for manual keyboard navigation. Close
the first page to open the next viewport. To use another compatible local Chromium
executable set `VIDAA_CHROMIUM_PATH`. The automated run saves screenshots and
per-viewport JSON reports under `vidaa/dist/reports`. Copy them before rebuilding.
The lifecycle entry records `synthetic: true` when the browser ignores a CDP freeze
and the test dispatches visibility, freeze and resume events itself. This checks app
handlers only. The server restart preserves the browser context and origin.
