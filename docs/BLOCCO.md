# Blocco: operazioni da amministratore richieste per completare la build MSIX e il test locale

Tutte le fasi web, la shell UWP C# (`xbox/NuvioXbox`), il mapping del controller con i relativi test unitari, il player nativo LibVLCSharp + bridge HTTP CORS-free, la disattivazione di P2P/plugin su Xbox v1, il layout 1920×1080 con margini sicuri TV e la guida [docs/INSTALLA_XBOX.md](./INSTALLA_XBOX.md) sono completati, verificati e pushati sul branch `xbox-port`.

Per completare le ultime verifiche reali (**MSBuild Release x64 → `.msix` firmato + dipendenze**, **installazione e riproduzione di un video HTTP di prova su questo PC con verifica del log `nuvio-vlc.log`** e **creazione della release in bozza `v0.1.0-xbox`**) servono **operazioni da amministratore** che l'agente non può eseguire autonomamente.

---

## Cosa manca su questo PC

1. **Workload UWP di Visual Studio**:
   - È installato `Visual Studio Build Tools 2026` (`C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools`, v18.3.11520.95) con `VCTools`, `MSBuildTools` e `Windows 11 SDK 10.0.26100.0`.
   - **Mancano** i target MSBuild UWP (`Microsoft.Windows.UI.Xaml.CSharp.targets`), la toolchain `.NET Native` e i riferimenti SDK `Microsoft.VCLibs` (`Microsoft.VisualStudio.Workload.UniversalBuildTools` + `Microsoft.VisualStudio.ComponentGroup.UWP.VC.BuildTools`).
   - Errore verificato eseguendo `node ./scripts/package-xbox.mjs`:
     ```text
     Xbox packaging failed: UWP MSBuild targets (Microsoft.Windows.UI.Xaml.CSharp.targets) were not found.
     Install the Visual Studio UWP / WinUI build tools workload (Microsoft.VisualStudio.Workload.UniversalBuildTools) first.
     ```
2. **Modalità Sviluppatore Windows + Trust certificato pubblico locale** (per `Add-AppxPackage` sul PC locale):
   - La chiave di registro `HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock` non ha `AllowDevelopmentWithoutDevLicense` abilitato.
   - Il certificato self-signed `CN=NuvioXboxUnofficial` è già stato creato in `Cert:\CurrentUser\My` (thumbprint `29707F9357DF011841EC36C8728076EE6A93E27F`) e la sua parte pubblica è stata esportata in `xbox\AppPackages\NuvioXbox.cer` (ignorato da Git), ma va importata in `Cert:\LocalMachine\TrustedPeople` come Amministratore affinché Windows consenta l'installazione locale del `.msix`.

---

## Come sbloccare (un solo blocco di comandi in PowerShell come Amministratore)

Apri **PowerShell come Amministratore** ed esegui:

```powershell
# 1. Installa il workload UWP (.NET Native + XAML targets + VCLibs UWP) su Visual Studio Build Tools esistente
& "C:\Program Files (x86)\Microsoft Visual Studio\Installer\setup.exe" modify `
  --installPath "C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools" `
  --add Microsoft.VisualStudio.Workload.UniversalBuildTools `
  --add Microsoft.VisualStudio.ComponentGroup.UWP.VC.BuildTools `
  --includeRecommended `
  --passive --norestart

# 2. Abilita Modalità Sviluppatore / Sideload su Windows
New-Item -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock" -Force | Out-Null
Set-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock" -Name "AllowDevelopmentWithoutDevLicense" -Value 1 -Type DWord
Set-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock" -Name "AllowAllTrustedApps" -Value 1 -Type DWord

# 3. Considera attendibile il certificato pubblico locale per l'installazione del .msix di test
Import-Certificate `
  -FilePath "C:\Users\stefa\Desktop\webdev\AI PROJECT\NuvioXboxSeries\xbox\AppPackages\NuvioXbox.cer" `
  -CertStoreLocation "Cert:\LocalMachine\TrustedPeople"
```

> **Alternativa (Visual Studio 2022):** se preferisci Visual Studio 2022 Community/Build Tools 2022 invece di modificare Build Tools 2026, installa Visual Studio 2022 selezionando il carico di lavoro **Sviluppo di applicazioni Universal Windows Platform (UWP)** con Windows 10/11 SDK e strumenti C++ UWP, oltre ai punti 2 e 3 sopra.

---

## Prossimi passi automatici una volta sbloccato

Appena completati i comandi sopra, rispondi in chat per riprendere:

1. Esecuzione di `npm run package:xbox` (MSBuild `Release|x64`) per generare `.msix` firmato, `Dependencies\x64` e `NuvioXbox.cer`.
2. Installazione locale con `Add-AppxPackage`, avvio dell'app con video HTTP di prova e verifica reale del log `LocalState\nuvio-vlc.log`.
3. Rimozione di `docs/BLOCCO.md`, commit & push finale su `xbox-port`.
4. Creazione della release in **bozza** `v0.1.0-xbox` su `stefanosorrenti/NuvioTVSmart` con `.msix`, dipendenze `x64` e `NuvioXbox.cer`.
