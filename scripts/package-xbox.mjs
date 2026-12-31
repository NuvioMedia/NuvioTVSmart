import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stageXboxWebBundle } from "./stage-xbox.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const projectPath = path.join(rootDir, "xbox", "NuvioXbox", "NuvioXbox.csproj");
const packagesDir = path.join(rootDir, "xbox", "AppPackages");

const args = new Set(process.argv.slice(2));
const stageOnly = args.has("--stage-only");
const configuration = args.has("--debug") ? "Debug" : "Release";

function findAllMsBuilds() {
  const results = [];
  const programFilesX86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const programFiles = process.env.ProgramFiles || "C:\\Program Files";
  const vswhere = path.join(programFilesX86, "Microsoft Visual Studio", "Installer", "vswhere.exe");
  if (existsSync(vswhere)) {
    try {
      const found = execFileSync(
        vswhere,
        [
          "-all",
          "-prerelease",
          "-products",
          "*",
          "-requires",
          "Microsoft.Component.MSBuild",
          "-find",
          "MSBuild\\**\\Bin\\MSBuild.exe"
        ],
        { encoding: "utf8" }
      )
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && existsSync(line));
      results.push(...found);
    } catch (_) {}
  }

  for (const base of [
    path.join(programFilesX86, "Microsoft Visual Studio"),
    path.join(programFiles, "Microsoft Visual Studio")
  ]) {
    for (const year of ["18", "2022", "2019"]) {
      for (const edition of ["BuildTools", "Community", "Professional", "Enterprise"]) {
        const candidate = path.join(
          base,
          year,
          edition,
          "MSBuild",
          "Current",
          "Bin",
          "MSBuild.exe"
        );
        if (existsSync(candidate) && !results.includes(candidate)) {
          results.push(candidate);
        }
      }
    }
  }
  return results;
}

function hasUwpTargets(msbuildPath) {
  if (!msbuildPath) return false;
  const vsRoot = path.resolve(path.dirname(msbuildPath), "..", "..", "..");
  const candidates = [
    path.join(
      vsRoot,
      "MSBuild",
      "Microsoft",
      "WindowsXaml",
      "v18.0",
      "Microsoft.Windows.UI.Xaml.CSharp.targets"
    ),
    path.join(
      vsRoot,
      "MSBuild",
      "Microsoft",
      "WindowsXaml",
      "v17.0",
      "Microsoft.Windows.UI.Xaml.CSharp.targets"
    ),
    path.join(
      vsRoot,
      "MSBuild",
      "Microsoft",
      "WindowsXaml",
      "v16.0",
      "Microsoft.Windows.UI.Xaml.CSharp.targets"
    ),
    path.join(
      process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
      "MSBuild",
      "Microsoft",
      "WindowsXaml",
      "v14.0",
      "Microsoft.Windows.UI.Xaml.CSharp.targets"
    )
  ];
  return candidates.some((candidate) => existsSync(candidate));
}

function findUwpMsBuild() {
  return findAllMsBuilds().find((candidate) => hasUwpTargets(candidate)) || null;
}

function ensureSigningCertificate() {
  const script = `
    $subject = 'CN=NuvioXboxUnofficial'
    $cert = Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $_.Subject -eq $subject -and $_.HasPrivateKey } | Sort-Object NotAfter -Descending | Select-Object -First 1
    if (-not $cert) {
      $cert = New-SelfSignedCertificate -Type Custom -Subject $subject -KeyUsage DigitalSignature -FriendlyName 'Nuvio Xbox Dev Mode Sideload' -CertStoreLocation 'Cert:\\CurrentUser\\My' -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
    }
    $cert.Thumbprint
  `;
  const thumbprint = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
    encoding: "utf8"
  })
    .trim()
    .split(/\r?\n/)
    .pop();
  if (!thumbprint) {
    throw new Error("Failed to obtain or create self-signed signing certificate.");
  }
  return thumbprint;
}

async function main() {
  await stageXboxWebBundle();
  if (stageOnly) {
    return;
  }
  if (process.platform !== "win32") {
    throw new Error(
      "Building the Xbox .msix package requires Windows with Visual Studio UWP Build Tools."
    );
  }
  const msbuild = findUwpMsBuild();
  if (!msbuild) {
    throw new Error(
      "UWP MSBuild targets (Microsoft.Windows.UI.Xaml.CSharp.targets) were not found. Install the Visual Studio UWP / WinUI build tools workload (Microsoft.VisualStudio.Workload.UniversalBuildTools) first."
    );
  }
  await mkdir(packagesDir, { recursive: true });
  const thumbprint = process.env.XBOX_CERT_THUMBPRINT || ensureSigningCertificate();
  const certOut = path.join(packagesDir, "NuvioXbox.cer");
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      `Export-Certificate -Cert "Cert:\\CurrentUser\\My\\${thumbprint}" -FilePath "${certOut}" -Force | Out-Null`
    ],
    { stdio: "inherit" }
  );

  const msbuildArgs = [
    projectPath,
    "-restore",
    "-m",
    "-nologo",
    "-v:minimal",
    `/p:Configuration=${configuration}`,
    "/p:Platform=x64",
    "/p:AppxBundle=Never",
    "/p:UapAppxPackageBuildMode=SideloadOnly",
    "/p:GenerateAppxPackageOnBuild=true",
    "/p:AppxAutoIncrementPackageRevision=false",
    `/p:AppxPackageDir=${packagesDir}\\`,
    "/p:AppxPackageSigningEnabled=true",
    `/p:PackageCertificateThumbprint=${thumbprint}`
  ];

  console.log(`Building Xbox UWP ${configuration} x64 MSIX...`);
  execFileSync(msbuild, msbuildArgs, { stdio: "inherit" });
  console.log(`Xbox MSIX package and public certificate exported to: ${packagesDir}`);
}

main().catch((error) => {
  console.error("Xbox packaging failed:", error.message || error);
  process.exit(1);
});
