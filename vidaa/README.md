# VIDAA local lab

Run `npm ci`, then `npm run package:vidaa` from the Smart root with Node 22, a POSIX shell and FFmpeg with libx264, libx265 and libvpx-vp9.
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
The service only serves packaged files. It does not install itself, manage startup,
provide P2P or execute plugins. Retail package support, runtime permissions and power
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
