# webOS updates and Developer Mode renewal

This note records how Nuvio TV updates itself on LG webOS without requiring Homebrew Channel or any other third-party app, and which alternatives were checked.

## Self-update path used by Nuvio TV

`space.nuvio.webos.service` exposes two private-app commands:

- `appUpdateStatus` — returns the in-memory state (`idle`, `downloading`, `verifying`, `installing`, `installed`, `failed`), progress 0–100 and an optional error.
- `startAppUpdate` — accepts `{ url, sha256 }` only from the app itself (`space.nuvio.webos`).

The service then:

1. accepts only `https://github.com/NuvioMedia/NuvioTVSmart/releases/download/<tag>/<name>.ipk` URLs without query or credentials;
2. follows HTTPS redirects only to `github.com` and `*.githubusercontent.com`, with the bundled Mozilla CA roots (`services/plugin-ca.pem`);
3. downloads into `/media/developer/temp` (falling back to `/tmp`), creates the file with mode `0644`, and enforces a 64 MiB cap;
4. computes SHA-256 while streaming and refuses a mismatch;
5. starts a detached `/bin/sh` helper that runs:
   `luna-send-pub -i -w 300000 luna://com.webos.appInstallService/dev/install` with `{"id":"space.nuvio.webos","ipkUrl":"<staged file>","subscribe":true}`;
6. watches for `"state":"installed"` or a failure, removes the staged file, and reopens `space.nuvio.webos` through `luna://com.webos.applicationManager/launch` when installation succeeded.

The helper is detached because webOS kills the running app and its services while replacing the package (webOS 4+). Staging in `/media/developer/temp` avoids newer firmware where `appinstalld` cannot read `/tmp`; older firmware also accepts `/tmp`.

## Why this works without Homebrew Channel

- LG's public API `luna://com.webos.appInstallService/dev/install` installs an IPK already present on the TV. It is available in Developer Mode and uses the ACG group `applicationinstall.devmode`.
- `luna-send-pub` is the public-bus CLI available to Developer Mode apps/users. It can call the public `dev/install` method without root.
- The app's own companion service can download and verify the package, then invoke `luna-send-pub`; it does not need privileges beyond the Developer Mode jail.
- `appinfo.json` and `services/webos/services.json` declare `applicationinstall.devmode` (and `activity.operation` for the renewal activity) so newer ACG-enforcing webOS versions know the permissions are intentionally used.

Homebrew Channel is still supported as a fallback path on webOS 3/4 (no Node 8 companion service) and remains useful to bootstrap the first build that contains the direct updater. It is no longer required for updates on webOS 5+.

## Alternatives checked

| Approach                                                                                      | Result                                                                                                                                                                         | Sources checked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Direct `com.webos.appInstallService/dev/install` through `luna-send-pub` from the app service | **Used.** Public LG API for Developer Mode apps; no third-party component.                                                                                                     | [LG webOS OSE appInstallService API](https://www.webosose.org/docs/reference/ls2-api/com-webos-appinstallservice/), [webOS CLI install config](https://github.com/webos-tools/cli/blob/main/files/conf/config.json), [LG webOS CLI install.js](https://github.com/webos-tools/cli/blob/main/lib/install.js), [throwaway96 crashd notes](https://gist.github.com/throwaway96/e811b0f7cc2a705a5a476a8dfa45e09f), [Free My TV webOS installer](https://github.com/simbasjungles/free-my-tv/blob/main/webos/install.py) |
| Same call from a no-root app service / app-owned staging folder                               | **Confirmed viable and tested by other no-root projects.**                                                                                                                     | [WebOS-ATL no-root manager](https://github.com/sarahahzub/WebOS-ATL/blob/main/manager/README.md) and its [nrmgr.py](https://github.com/sarahahzub/WebOS-ATL/blob/main/manager/build/manager/nrmgr.py) (stages in its app folder, uses `luna-send-pub`), [lg-webos1-hub capabilities](https://github.com/0xbyt4/lg-webos1-hub/blob/main/docs/features.md) (Node service writes `/media/developer/temp` and installs/removes its own developer apps without root)                                                     |
| Staging in `/tmp` only                                                                        | **Avoided as sole choice.** Works on many older TVs but newer firmware (webOS 26/11.x) keeps `appinstalld` out of `/tmp`; existing examples use `/media/developer/temp`.       | [Dev Manager 1.99.20 release notes](https://github.com/webosbrew/dev-manager-desktop/releases/tag/v1.99.20), [Dev Manager staging code](https://github.com/webosbrew/dev-manager-desktop/blob/main/src/app/core/services/app-manager.service.ts), [webOS temp folder guide](https://tellyport.dev/guides/webos-dev-manager-failed-to-open-remote-file)                                                                                                                                                              |
| Homebrew Channel `org.webosbrew.hbchannel.service/install`                                    | **Kept as fallback only.** Proven path used by Homebrew Channel and Dev Manager; itself calls the same LG `dev/install` API and proxies through `luna-send-pub` when non-root. | [Homebrew Channel service](https://github.com/webosbrew/webos-homebrew-channel/blob/main/services/service.ts), [ServiceRemote](https://github.com/webosbrew/webos-homebrew-channel/tree/main/services/webos-service-remote), [Dev Manager app-manager](https://github.com/webosbrew/dev-manager-desktop/blob/main/src/app/core/services/app-manager.service.ts)                                                                                                                                                     |
| LG store / app self-update API                                                                | **Not usable for sideloaded apps.** No public store update endpoint exists for third-party developers; the store update service is private/system-only.                        | [Luna Atlas categories](https://github.com/ohmybahgosh/WEBOS-LUNA-SEND-ATLAS/blob/main/docs/categories/update.md)                                                                                                                                                                                                                                                                                                                                                                                                   |
| Root-only `systemd-run`/elevated helper (as in some Luma/Entware approaches)                  | **Not used.** Requires root and Homebrew `exec`, defeating the no-third-party/no-root goal.                                                                                    | [Luma self-update issue](https://github.com/ecklf/lg-luma/issues/86), [Entware installer](https://github.com/ohmybahgosh/WEBOS-ENTWARE-INSTALLER)                                                                                                                                                                                                                                                                                                                                                                   |

## Limits and safety

- The TV must already be in Developer Mode (or rooted) and have a Developer Mode app installed; LG does not let standard user apps silently install IPKs.
- The direct updater needs the packaged Node 8 companion service, which runs on webOS 5+. On webOS 3/4 the app falls back to Homebrew Channel when available, or the manual IPK/installer flow.
- If the TV has never installed a build containing this updater, update once through Homebrew Channel/the existing installer; subsequent releases can update directly.
- The detached install may close the app; it asks webOS to launch it again after `"state":"installed"`. If the firmware refuses the relaunch, launching Nuvio TV from the home screen starts the new version.
- The first network request comes from the app's GitHub release check. Installation still requires the TV to reach the GitHub release asset and has enough free storage for the new package alongside the old version.
- Developer Mode renewal works only while the TV is online and the session is still valid; an expired or offline session cannot be revived. It sends the local session token only to `developer.lge.com` and never stores it in renewal state.
