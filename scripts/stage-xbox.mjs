import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const xboxWebDir = path.join(rootDir, "xbox", "NuvioXbox", "web");

export async function stageXboxWebBundle() {
  const indexPath = path.join(distDir, "index.html");
  const html = await readFile(indexPath, "utf8");
  const marker = "<head>";
  if (!html.includes(marker)) {
    throw new Error("Missing <head> in dist/index.html; run npm run build first.");
  }

  await rm(xboxWebDir, { recursive: true, force: true });
  await mkdir(xboxWebDir, { recursive: true });

  await cp(distDir, xboxWebDir, {
    recursive: true,
    filter: (sourcePath) => !/[\\/](appinfo\.json|splash\w*\.jpg)$/i.test(sourcePath)
  });

  // Strip Samsung-only libass bundle to keep the Xbox MSIX lean.
  await rm(path.join(xboxWebDir, "assets", "libs", "jassub"), {
    recursive: true,
    force: true
  });

  const injected = html.replace(
    marker,
    `${marker}\n    <script>window.__NUVIO_PLATFORM__ = "xbox";</script>`
  );
  await writeFile(path.join(xboxWebDir, "index.html"), injected, "utf8");

  console.log(`Staged Xbox web bundle in: ${xboxWebDir}`);
  return xboxWebDir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stageXboxWebBundle().catch((error) => {
    console.error("Xbox staging failed:", error);
    process.exit(1);
  });
}
