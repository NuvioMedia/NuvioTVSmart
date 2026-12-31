# Stato verifica locale (Smart App Control su Windows 11)

## Esito delle verifiche

- `npm run build`: **PASSATO**
- `npm run lint`: **PASSATO** (0 errori, 0 warning)
- Test mapping controller e piattaforma Xbox (`js/platform/xbox/*.test.mjs`): **PASSATI** (`9/9`)
- `MSBuild Release x64` (`npm run package:xbox`): **PASSATO** — prodotto `NuvioXbox_0.1.0.0_x64.msix` firmato (`CN=NuvioXboxUnofficial`, firma `Valid`), `604` file inclusi (`308` DLL plugin LibVLC, `libvlc.dll`, `179` file web), `5` dipendenze `x64` e certificato pubblico `NuvioXbox.cer`.
- Installazione locale su PC Windows x64 (`Add-AppxPackage`): **PASSATA** (`Status: Ok`, `c4a7e1d2-9b3e-4f1a-8c2d-7e6f5a4b3c21_eqcy8v844zyac`).
- Avvio app su questo PC e riproduzione video HTTP con controllo di `LocalState\nuvio-vlc.log`: **NON VERIFICATO** (bloccato da Windows 11 Smart App Control).
- Funzionamento e installazione su console fisica Xbox Series X|S (Developer Mode): **NON VERIFICATO**.

---

## Dettaglio del blocco su questo PC Windows 11

Al lancio dell'app installata su questo PC Windows 11 (`10.0.26300.0`), il sistema operativo ha bloccato l'esecuzione del binario self-signed `NuvioXbox.exe` tramite **Windows Smart App Control** (_Controllo intelligente delle app_):

- Registro `HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy`: `VerifiedAndReputablePolicyState = 1` (modalità _Enforcement_).
- Event Viewer `Microsoft-Windows-TWinUI/Operational` — **Event ID 5961**:
  `Attivazione di c4a7e1d2-9b3e-4f1a-8c2d-7e6f5a4b3c21_eqcy8v844zyac!App non riuscita. Codice di errore: Un criterio di controllo dell'applicazione ha bloccato il file.`
- Event Viewer `Microsoft-Windows-CodeIntegrity/Operational` — **Event ID 3118 / 3077**:
  `Code Integrity determined that a process (svchost.exe) attempted to load ...\NuvioXbox.exe that did not meet the Custom 1 signing level requirements or violated code integrity policy.`

Su Windows 11 la disattivazione di Smart App Control è irreversibile senza ripristino del sistema; su indicazione dell'utente Smart App Control è stato mantenuto attivo sul PC.

**Nota per Xbox Series X|S:** la console in **Developer Mode** non applica Smart App Control ai pacchetti sideloaded tramite Xbox Device Portal, pertanto il `.msix` firmato self-signed e le relative dipendenze `x64` allegati alla release bozza `v0.1.0-xbox` sono pronti per il test diretto sulla console seguendo [docs/INSTALLA_XBOX.md](./INSTALLA_XBOX.md).
