# VIDAA local lab

Run `npm ci`, then `npm run package:vidaa` from the Smart root with Node 22.
The output in `vidaa/dist` contains an isolated test UI and a local HTTP service.
Run `node vidaa/dist/service.cjs` and open http://127.0.0.1:8810/ on the same machine.
Select guest mode with the arrow keys and Enter. Stop with Ctrl+C.

The build uses an offline account endpoint and excludes local.properties. Use a disposable
browser profile. External content can still require network access during manual testing.

For the automated check, install playwright-core 1.50.1 in a separate test directory,
install its matching Chromium build and include that directory's node_modules in NODE_PATH.
Run `node vidaa/simulate.cjs`. Each viewport gets a fresh profile. Requests outside the
local origin are blocked. The test drives onboarding with keyboard events, restarts
the loopback server and selects the stored guest profile.

The simulator runs desktop Chromium. It does not emulate a hardware decoder or a TV OS.
The service only serves packaged files. It does not install itself, manage startup,
provide P2P or execute plugins. Retail package support, runtime permissions and power
cycle tests are still open. The Installer's VIDAA Lab serves separate browser fixtures
temporarily on the selected LAN interface. It never transfers the Smart build.
