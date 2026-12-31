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
registers the `nuvio-tv` ExtJSService (`autoStart`, through the `/APPS/pkgs/nuvio-tv-service.js`
launcher) and tile in the TV registries. The tile,
name, icon and web assets are the same Nuvio app used on the other TV targets. The TV runs the
service on its own Node runtime; no computer, phone, root, DNS or router change is needed after
installation. Only a one-time TV Browser page served by the Installer is required to transfer
the package.

One process listens on 127.0.0.1 and gives the page what the companion services give the other TVs.
Media range reads reuse keep-alive connections and forward the reader's User-Agent; failed requests return
the real error code and message (URLs removed) instead of a generic failure.

| Part                                                               | File                                                              |
| ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Application files with byte ranges                                 | `service.cjs`                                                     |
| Private requests, embedded tracks and subtitles, phone setup pages | `companion.cjs`                                                   |
| Streams with headers, HLS, DASH and plugin requests                | `transport.cjs`                                                   |
| Torrents in a worker, 32 MB of pieces in memory                    | `torrents.cjs`, `engine-worker.cjs`                               |
| Usenet in a worker, started by the first NZB                       | `usenet.cjs`, `usenet-worker.cjs`                                 |
| Redacted service log ring and previous-session log file            | `log-buffer.cjs`                                                  |
| Short-lived LAN log share started from the app console             | `log-share.cjs`                                                   |
| Embedded subtitle parser isolated in a child Node process          | `subtitle-worker.cjs`                                             |
| On-TV package update, SHA-256 check, backup, switch and reload     | `update.cjs`, `update-tool.cjs`, `update-lock.cjs`, `update.html` |

Private requests need the page origin and a token created at every start. The service never
connects to loopback or link-local addresses: a TV can run its own privileged services there.
Media can come from the home network, plugin requests cannot. Phone setup pages open a
temporary port on the home network while their dialog is on screen, as on the other TVs.

`node vidaa/verify-runtime.cjs` checks login, the plugin worker and the service in Chromium,
`--catalog` also loads the public catalog. Not available yet: TV hardware validation. The Installer flow, update,
rollback and removal are covered by local Node tests and browser checks; they still need
validation on a physical TV and a second model/firmware. The VIDAA interfaces used for
registration and autoStart are undocumented and may change with a firmware update.

Not available yet: audio conversion for formats the TV cannot decode.
The packaged service includes an in-app updater: the update notice opens `/update.html`, which downloads the latest GitHub
release, verifies its SHA-256 and `vidaa.json` manifest, stages it under `/APPS/nuvio-app/versions/`, backs up `active.json`
and switches `active.json` and `current`. The running service then closes its old server, companion and updater and loads the
new package in the same process; the page reports success only after the new service answers on 8810, then reloads to the new
UI. If loading or starting the new package fails, the service restores `active.json` and `current` and starts the previous
version in the same process; if that also fails, the page asks for a TV restart. The first update to a release with this
reload still asks for a TV restart because the already-installed service has no reload code. Nuvio TV Installer is still
used for the first installation, repair and removal. See
[`../docs/vidaa-updates.md`](../docs/vidaa-updates.md) for the update flow and rollback. Remote launch needs VIDAA's proprietary RemoteNow MQTT pairing
(client certificate plus PIN/token on port 36669), which the Installer does not ask for; after
the restart the user opens the Nuvio tile on the TV.

App and service warnings/errors are available in **Settings → About → Console debug**: the app
keeps a bounded current-session buffer with the previous session, and the service keeps a
redacted ring persisted across restarts. On VIDAA the screen also offers **Share logs with
Installer**, which starts a short-lived authenticated LAN stream (ports 8812-8815, 6-digit code,
five-minute expiry) shown in Nuvio TV Installer's VIDAA Logs panel. The TV never exposes a
permanent diagnostic port and does not require DevKit or MQTT pairing.

The remote, keyboard, stalled playback and slow title fixes come from
[boulete31/nuvio-vidaa](https://github.com/boulete31/nuvio-vidaa) (GPL-3.0), measured on a
Hisense M2SE Pro.
