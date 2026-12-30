# Piano di porting di NuvioTVSmart per Xbox Series X|S (Developer Mode)

> **Port non ufficiale** basato su [NuvioMedia/NuvioTVSmart](https://github.com/NuvioMedia/NuvioTVSmart) (GPL-3.0), con architettura UWP/WebView2/LibVLCSharp studiata e parzialmente adattata da [sharktie/nuvio-uwp-vlc](https://github.com/sharktie/nuvio-uwp-vlc) (GPL-3.0).

---

## 1. Verifica ambiente di sviluppo (Fase 1)

| Strumento               | Stato        | Dettaglio rilevato                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub CLI (`gh`)       | OK           | `gh 2.103.3`, autenticato su `stefanosorrenti`                                                                                                                                                                                                                                                                                                                                                                                  |
| Git                     | OK           | `2.52.0.windows.1`                                                                                                                                                                                                                                                                                                                                                                                                              |
| Node.js / npm           | OK           | `v25.8.0` / `npm 11.19.1` (baseline `npm install` + `npm run build` OK)                                                                                                                                                                                                                                                                                                                                                         |
| Windows SDK             | OK           | `10.0.26100.0` (`makeappx.exe`, `makepri.exe`, `signtool.exe`, UAP metadata presenti)                                                                                                                                                                                                                                                                                                                                           |
| WebView2 Runtime        | OK           | `159.0.4402.78`                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Visual Studio / MSBuild | **Parziale** | Installato `Visual Studio Build Tools 2026` (`18.3.11520.95`) con `VCTools` e `MSBuildTools`, **ma manca il workload UWP** (`Microsoft.VisualStudio.Workload.UniversalBuildTools` + `Microsoft.VisualStudio.ComponentGroup.UWP.VC.BuildTools`, inclusi `Microsoft.Windows.UI.Xaml.CSharp.targets` e `.NET Native`). L'installazione del workload e il trust del certificato self-signed richiedono privilegi da amministratore. |

---

## 2. Analisi del player video

### Come funziona in `NuvioTVSmart`

- Il controller centrale è `js/core/player/playerController.js` affiancato dagli engine in `js/core/player/engines/`:
  - `nativeVideoEngine.js` controlla se l'elemento `<video>` espone `videoElement.loadNativeSource(url, mimeType, headers, clearKeys, audioDelay)`.
  - `playerControllerMethods-12-get-playback-engine-candidates.js` instrada automaticamente tutte le sorgenti su `native-hls` / `native-dash` / `native-file` quando `video.loadNativeSource` è definito (pattern già collaudato dalla piattaforma `vega` in `js/platform/vega/vegaVideoElement.js`).
  - `playerScreen` legge e controlla le tracce audio da `video.audioTracks` (proprietà `.enabled` + evento `change`) e le tracce sottotitoli integrate da `video.textTracks` (proprietà `.mode = "showing" | "disabled"` + evento `change`/`addtrack`), mentre i sottotitoli esterni degli add-on vengono renderizzati in HTML/ASS/VTT sopra il video.
  - Il salvataggio e la ripresa della posizione (`resume`) sono gestiti da `PlayerController` tramite `video.currentTime`, `video.duration`, `loadedmetadata` e `seeked`.

### Strategia su Xbox (LibVLCSharp sotto WebView2 trasparente)

- **Shell UWP (`xbox/NuvioXbox/`)**:
  - `App.xaml.cs` imposta `WEBVIEW2_DEFAULT_BACKGROUND_COLOR=0` prima della creazione della WebView2 così il livello web può diventare trasparente durante la riproduzione.
  - `MainPage.xaml` sovrappone `<controls:WebView2>` a `<vlc:VideoView x:Load="False">` (caricato solo dopo l'inizializzazione della WebView2, evitando che un errore VLC blocchi l'avvio dell'app).
  - `Playback/VlcPlayer.cs` (adattato da `sharktie/nuvio-uwp-vlc`, GPL-3.0) gestisce LibVLC su una coda seriale dedicata (evitando deadlock sui callback VLC) con supporto a: `open`, `stop`, `play`, `pause`, `toggle`, `seek`, `rate`, `volume`, `mute`, `audioTrack`, `subtitleTrack`, `subtitleDelay`, `audioDelay`, `aspect`, riconnessione automatica su stream HTTP interrotti e log diagnostico in `LocalState/nuvio-vlc.log`.
  - `Playback/HttpMediaInput.cs` (adattato da `sharktie/nuvio-uwp-vlc`, GPL-3.0) usa lo stack HTTP nativo di Windows (`Windows.Web.Http.HttpClient`) per file HTTP/HTTPS diretti e link Debrid (gestione TLS/certificati Xbox, redirect, header custom e `Range` per il seek), mentre playlist HLS (`.m3u8`/`.m3u`) e DASH (`.mpd`) usano direttamente LibVLC.
- **Lato web (`js/platform/xbox/xboxVideoElement.js`)**:
  - Implementa `video.loadNativeSource(...)` e le proprietà standard di `HTMLVideoElement` (`currentTime`, `duration`, `paused`, `ended`, `seeking`, `readyState`, `networkState`, `videoWidth`, `videoHeight`, `playbackRate`, `volume`, `muted`, `audioTracks`, `textTracks`, `play()`, `pause()`, `removeAttribute("src")`, `setNativeAspect(...)`).
  - Aggiunge la classe `xbox-native-video` su `<html>` durante la riproduzione così `#app`, `#player` e `#videoPlayer` diventano trasparenti mostrando il `VideoView` sottostante, mantenendo controlli UI e sottotitoli esterni in sovrimpressione.
  - Espone le tracce audio e sottotitoli di LibVLC su `video.audioTracks` e `video.textTracks` per integrarsi nativamente nei menu di `playerScreen`.

---

## 3. Analisi tasti del telecomando e mapping controller Xbox

### Sistema input in `NuvioTVSmart`

- `js/ui/navigation/focusEngine.js` intercetta `keydown`/`keyup` a livello documento, li normalizza tramite `Platform.normalizeKey(event)` (`js/platform/sharedKeys.js`), gestisce il tasto Indietro con `Platform.isBackEvent(event)` → `currentScreen.consumeBackRequest()` → `Router.back()`, e delega i tasti alla schermata attiva (`currentScreen.onKeyDown`).
- `js/ui/screens/player/playerScreenMethods-33-resolve-media-action.js` e `playerScreenMethods-71-on-key-down.js` riconoscono già i tasti multimediali standard (`MediaPlayPause` 10252, `MediaRewind` 412, `MediaFastForward` 417, `MediaTrackPrevious` 177, `MediaTrackNext` 176) e le scorciatoie `S` (83 sottotitoli), `T` (84 audio), `C` (67 sorgenti), `E` (69 episodi).

### Architettura input su Xbox

- In WebView2 su Xbox i pulsanti A/B e i grilletti non arrivano in modo affidabile come eventi DOM, e la pressione di B di default chiude l'app UWP.
- **Lato nativo (`xbox/NuvioXbox/Input/ControllerBridge.cs` + `MainPage.xaml.cs`)**:
  - `MainPage` imposta `RequiresPointerMode = WhenRequested` (disattivando il cursore mouse virtuale della console), intercetta `SystemNavigationManager.BackRequested` con `e.Handled = true` (evitando la chiusura dell'app su B dalle schermate interne), e blocca i tasti gamepad in `PreviewKeyDown` quando non è aperto un dialog XAML.
  - `ControllerBridge` (adattato da `sharktie/nuvio-uwp-vlc`, GPL-3.0) interroga `Windows.Gaming.Input.Gamepad` ogni 30 ms con deadzone stick (0.6), soglia trigger (0.5) e auto-repeat direzionale (400 ms / 110 ms) ed emette eventi JSON `input` via `AppBridge`.
- **Lato web (`js/platform/xbox/xboxControllerMap.js` + `js/platform/adapters/xboxAdapter.js`)**:
  - D-pad e stick sinistro (`up`/`down`/`left`/`right`) → `ArrowUp` (38), `ArrowDown` (40), `ArrowLeft` (37), `ArrowRight` (39).
  - `A` (`select`) → su campi di testo editabili apre la tastiera a schermo nativa UWP (`app.textInput` → `ContentDialog` + `InputPane.TryShow()`) e sincronizza valore/`input`/`change`/`Enter`; altrove invia `Enter` (13).
  - `B` (`back`) → invia `Escape` / `keyName: "Back"` (27), gestito da `FocusEngine` → `consumeBackRequest()` → `Router.back()`; esce dall'app (`app.exit`) solo dalla Home (rispettando "Conferma uscita").
  - **Dorsali e grilletti nel player**:
    - `LB` (`lb`) → `MediaRewind` (412) — seek indietro / rewind (supporta ripetizione).
    - `RB` (`rb`) → `MediaFastForward` (417) — seek avanti / fast-forward (supporta ripetizione).
    - `LT` (`lt`) → `MediaTrackPrevious` (177) — capitolo precedente (o salto indietro se il media non ha capitoli).
    - `RT` (`rt`) → `MediaTrackNext` (176) — capitolo successivo (o salto avanti se il media non ha capitoli).
    - `X` (`x`) → `MediaPlayPause` (10252) nel player (pausa/riprendi).
    - `Y` (`y`) → `s` (83) nel player (menu sottotitoli).
    - `View` (`view`) → `t` (84) nel player (menu tracce audio).
    - `Menu` (`menu`) → `MediaPlayPause` (10252) nel player.
  - Il mapping sarà coperto da test unitari dedicati (`js/platform/xbox/xboxControllerMap.test.mjs`) eseguiti da `npm test`.

---

## 4. Analisi P2P e Plugin (disattivati in Xbox v1)

- Su **webOS** e **Tizen**, P2P (torrent/EngineFS) e l'esecuzione di plugin JS locali dipendono da servizi nativi in background impacchettati nel `.ipk`/`.wgt` (`services/webos/`, servizi Tizen) che aprono porte loopback HTTP e gestiscono proxy di rete/torrent.
- Su **Xbox UWP v1** questi servizi locali delle TV non sono presenti:
  - **Plugin**: in `js/core/player/pluginPolicy.js` la piattaforma `xbox` restituirà `appSupported: false, normalAddonsSupported: false, candidate: false` con motivo esplicito; `arePluginsSupported()` in `settingsScreenHelpers-04-row-icons.js` restituirà `false` su Xbox, nascondendo automaticamente la sezione _Plugins_ nelle Impostazioni e in _Content Discovery_.
  - **P2P / Torrent**: `WebOsEngineFsResolver.supportsP2p()` e `TizenStreamingServerResolver.supportsP2p()` sono già `false` su Xbox (quindi gli stream puramente torrent/magnet vengono esclusi automaticamente da `flattenStreams` se non risolti da Debrid). In più nasconderemo il pannello _P2P_ nelle impostazioni di riproduzione (`settingsScreenPlaybackMarkup-06-section.js` e `settingsScreenPlaybackActions-01.js`) su `Platform.isXbox()`.
  - **Link HTTP diretti e Debrid**: pienamente attivi (`DirectDebridResolver`, add-on Stremio HTTP/HTTPS, Media Server LAN, sottotitoli esterni) attraverso il bridge `net.fetch` senza blocchi CORS e `HttpMediaInput` + LibVLC.

---

## 5. Isolamento dalle API Tizen / webOS / Vega / VIDAA

- Aggiunta della piattaforma `"xbox"` in `js/platform/index.js` (`ADAPTERS.xbox = xboxAdapter`, `TV_PLATFORMS` include `"xbox"`, helper `Platform.isXbox()` e `Environment.isXbox()`).
- Nessuna modifica al comportamento di Tizen, webOS, Vega o VIDAA:
  - Rilevamento `"xbox"` tramite `window.__NUVIO_PLATFORM__ === "xbox"` iniettato dallo script di staging `scripts/stage-xbox.mjs` (o presenza di `window.__NUVIO_XBOX_SHELL__`).
  - L'auto-updater delle Smart TV in `js/app.js` / `appUpdatePrompt.js` viene saltato su Xbox (gli aggiornamenti in Developer Mode si installano tramite `.msix` da Device Portal).
  - Script `npm run package:xbox` in `package.json`: esegue `npm run build` + `node ./scripts/stage-xbox.mjs` (copia `dist/` in `xbox/NuvioXbox/web/` iniettando `window.__NUVIO_PLATFORM__ = "xbox"` e opzionalmente lancia MSBuild se richiesto/disponibile).

---

## 6. Analisi CORS e rete

- La web app viene servita nella WebView2 UWP dall'origine virtuale `https://app.nuvio.local/` tramite `SetVirtualHostNameToFolderMapping` (con fallback automatico `WebResourceRequested` su `ms-appx:///web/`).
- A differenza di Tizen/webOS, WebView2 applica rigorosamente CORS e Private Network Access:
  - `App.xaml.cs` passa `--allow-running-insecure-content` e disattiva i blocchi PNA/mixed-content per raggiungere add-on e media server HTTP sulla rete locale.
  - `js/platform/xbox/xboxFetch.js` intercetta `globalThis.fetch`: per richieste HTTP(S) verso origini esterne, le scritture (`POST`/`PUT`/`DELETE`/ecc.) e le letture bloccate da CORS vengono inoltrate al bridge nativo `net.fetch` in `AppBridge.cs` (`Windows.Web.Http.HttpClient`), memorizzando le origini che richiedono proxy nativo per evitare doppi tentativi.

---

## 7. Interfaccia 1920×1080 e margini sicuri per TV

- `NuvioTVSmart` è progettato su una tela TV `1920×1080` (`css/base.css`, `index.html`).
- Su Xbox:
  - `App.xaml.cs` chiama `ApplicationView.GetForCurrentView().SetDesiredBoundsMode(ApplicationViewBoundsMode.UseCoreWindow)` affinché il video riempia il 100% dello schermo (niente bande grigie/nere di sistema).
  - `index.html` imposta il meta viewport `width=1920, height=1080, initial-scale=1.0, maximum-scale=1.0, user-scalable=no` anche quando `window.__NUVIO_PLATFORM__ === "xbox"`.
  - `css/base.css` (o `css/components-xbox.css` incluso in `css/components.css`) definisce i margini sicuri TV per `html.xbox-tv` (overscan safe area: `--tv-safe-gutter: 48px`, `--tv-safe-gutter-wide: 64px` e padding sicuro per l'UI senza restringere `#videoPlayer` a schermo intero).

---

## 8. Piano di verifica e consegna

1. **Web & Test**: `npm run lint`, `npm run build`, test controller & piattaforma Xbox (`node --test js/platform/xbox/*.test.mjs`) e regressione sui test esistenti.
2. **Packaging Xbox**: `npm run package:xbox` + `MSBuild Release x64` → `.msix` firmato con certificato self-signed (esportando solo `.cer` pubblico; `.pfx` rigorosamente escluso da Git e release) + cartella `Dependencies\x64`.
3. **Verifica locale su PC Windows**: installazione del pacchetto `.msix`, avvio dell'app e verifica da `LocalState/nuvio-vlc.log` che un video HTTP di prova parta e decodifichi correttamente.
4. **Documentazione**: `docs/INSTALLA_XBOX.md` con guida completa passo-passo per Xbox Device Portal + aggiornamento `README.md` (port non ufficiale, GPL-3.0, crediti a `NuvioMedia` e `sharktie/nuvio-uwp-vlc`, nota su P2P/plugin disattivati in v1).
5. **Release GitHub**: creazione della release in **bozza** `v0.1.0-xbox` sul fork `stefanosorrenti/NuvioTVSmart` con `.msix`, dipendenze e `.cer`.
6. **Elementi NON VERIFICABILI senza console fisica**: esecuzione reale su Xbox Series X|S, comportamento effettivo del gamepad fisico sulla console e installazione da Xbox Device Portal verranno segnalati esplicitamente come **NON VERIFICATO**.
