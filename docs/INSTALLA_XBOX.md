# Installazione di Nuvio su Xbox Series X|S (Developer Mode)

> **Port non ufficiale** di [NuvioMedia/NuvioTVSmart](https://github.com/NuvioMedia/NuvioTVSmart) (GPL-3.0), con shell UWP/WebView2/LibVLCSharp adattata da [sharktie/nuvio-uwp-vlc](https://github.com/sharktie/nuvio-uwp-vlc) (GPL-3.0).
>
> **Stato verifica su console fisica:** **NON VERIFICATO** (il pacchetto è compilato e testato su PC Windows x64; il test reale su console Xbox Series X|S va eseguito dall'utente).

---

## 1. Prerequisiti

1. Una console **Xbox Series X|S** con **Developer Mode** attivo (app _Xbox Dev Mode_ dal Microsoft Store).
2. Un computer o smartphone collegato alla **stessa rete locale** della console.
3. I file della release `v0.1.0-xbox` scaricati da GitHub:
   - Il pacchetto principale `NuvioXbox_*_x64.msix`
   - Le dipendenze `x64` (`Dependencies/x64/*.appx`, tipicamente `Microsoft.VCLibs.x64.14.00.appx`, `Microsoft.VCLibs.x64.14.00.Desktop.appx`, `Microsoft.UI.Xaml.2.8.appx`, `Microsoft.NET.Native.Framework.2.2.appx`, `Microsoft.NET.Native.Runtime.2.2.appx`)
   - Il certificato pubblico `NuvioXbox.cer` (necessario solo per installazione su PC Windows; Xbox Device Portal accetta il `.msix` firmato self-signed direttamente).

---

## 2. Installazione tramite Xbox Device Portal

1. Avvia la console in **Developer Mode** (_Dev Home_).
2. In basso a destra nella schermata **Dev Home**, annota l'indirizzo di **Remote Access** (es. `https://192.168.1.50:11443`).
   - Se Remote Access è disattivato, apri **Remote Access Settings** e attiva **Enable Xbox Device Portal** (consigliato impostare username e password).
3. Apri un browser sul PC e vai all'indirizzo annotato (`https://<IP-XBOX>:11443`).
   - Il browser mostrerà un avviso di certificato self-signed: accetta e procedi.
4. Nel menu di **Xbox Device Portal**, seleziona **My games & apps**.
5. Nella sezione **Installed apps**, clicca **Add**.
6. Clicca **Choose File** e seleziona il file `NuvioXbox_*_x64.msix`.
7. Clicca **Next**.
8. Nella schermata **Dependencies**, clicca **Choose File** e aggiungi **tutti** i file `.appx` presenti nella cartella `Dependencies/x64` della release.
9. Clicca **Start** e attendi il completamento del trasferimento e dell'installazione (`Package successfully registered`).
10. Torna su **Dev Home** sulla Xbox: vedrai l'app **Nuvio** nell'elenco **My games & apps**.

### Suggerimento RAM (App vs Game)

Su Xbox Dev Mode le app UWP di tipo **App** hanno un limite di memoria più basso rispetto a **Game**. Se riproduci file 4K HDR ad alto bitrate con sottotitoli pesanti e noti chiusure improvvise:

1. Su **Dev Home**, evidenzia **Nuvio** e premi il tasto **View** (o apri i dettagli in Device Portal).
2. Cambia il tipo da **App** a **Game** e riavvia la console.

---

## 3. Controlli con il controller Xbox

| Tasto                       | Menu / Navigazione                                                              | Player video                                              |
| --------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------- |
| **D-Pad / Stick sinistro**  | Naviga elementi (con auto-repeat)                                               | Sposta focus controlli / seek rapido a controlli nascosti |
| **A**                       | Conferma / apre **tastiera a schermo** nei campi di testo                       | Play/Pausa o attiva controllo evidenziato                 |
| **B**                       | Torna indietro (non chiude l'app dalle schermate interne; esce solo dalla Home) | Chiude pannelli/menu o esce dal player                    |
| **LB** (dorsale sinistro)   | —                                                                               | Seek indietro (tieni premuto per scorrere)                |
| **RB** (dorsale destro)     | —                                                                               | Seek avanti (tieni premuto per scorrere)                  |
| **LT** (grilletto sinistro) | —                                                                               | Capitolo precedente (o salto -30 s se senza capitoli)     |
| **RT** (grilletto destro)   | —                                                                               | Capitolo successivo (o salto +30 s se senza capitoli)     |
| **X** / **Menu**            | —                                                                               | Play / Pausa                                              |
| **Y**                       | —                                                                               | Apri / chiudi menu Sottotitoli                            |
| **View**                    | —                                                                               | Apri / chiudi menu Tracce Audio                           |

---

## 4. Funzionalità in v1 e limitazioni note

### Supportato in v1

- **Interfaccia TV 1920×1080** con margini sicuri per overscan TV.
- **Player nativo LibVLCSharp** sotto la WebView2 trasparente (pausa, seek, ripresa posizione, tracce audio, sottotitoli integrati ed esterni, aspect ratio).
- **Link HTTP/HTTPS diretti**, add-on Stremio HTTP, **servizi Debrid** (Real-Debrid, TorBox, AllDebrid, Premiumize, ecc.) e media server LAN (con bridge `net.fetch` che aggira i blocchi CORS di WebView2).
- **Tastiera a schermo nativa Xbox** nei campi di testo e ricerca.

### Disattivato in v1

- **P2P / Torrent diretto** e **Plugin JS locali**: sulle Smart TV (Tizen/webOS/VIDAA/Vega) dipendono da servizi nativi locali impacchettati con la TV. In questa v1 per Xbox sono nascosti nell'interfaccia e disattivati a runtime; usa add-on con link HTTP diretti o Debrid.

---

## 5. Diagnostica e log del player

Se uno stream non parte o vuoi segnalare un problema, scarica il log del player da **Xbox Device Portal**:

1. Apri **File explorer → LocalAppData → `c4a7e1d2-9b3e-4f1a-8c2d-7e6f5a4b3c21_*` → LocalState**.
2. Scarica `nuvio-vlc.log` (sessione corrente) o `nuvio-vlc.previous.log` (sessione precedente).
3. Gli URL nei log vengono troncati automaticamente prima della query string per non esporre token.

---

## 6. Installazione su PC Windows x64 (per test locale)

1. Fai doppio clic su `NuvioXbox.cer` → **Installa certificato…** → **Computer locale** → **Colloca tutti i certificati nel seguente archivio** → **Persone attendibili** (_Trusted People_).
2. Installa le dipendenze `.appx` dalla cartella `Dependencies/x64` e poi `NuvioXbox_*_x64.msix` (o da PowerShell con `Add-AppxPackage`).
3. **Nota Windows 11 Smart App Control:** se sul PC desktop è attivo _Controllo intelligente delle app_ (Smart App Control in modalità Enforcement), Windows blocca l'avvio di eseguibili firmati self-signed (`Event ID 3077/5961`). Su **Xbox Series X|S Developer Mode** questa restrizione non è presente.
