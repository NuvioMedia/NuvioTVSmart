import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import JSZip from "jszip";

const execFileAsync = promisify(execFile);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(rootDir, "dist");
const chunksDir = path.join(distDir, "chunks");

async function listMjsFiles(directory, baseDir = directory) {
  const results = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listMjsFiles(fullPath, baseDir)));
    } else if (entry.isFile() && entry.name.endsWith(".mjs")) {
      results.push(path.relative(baseDir, fullPath).split(path.sep).join("/"));
    }
  }
  return results.sort();
}

function relativeImports(source) {
  const imports = [];
  const staticPattern = /\bimport\s*(?:[^"'()]*?\bfrom\s*)?["']([^"']+)["']/g;
  const dynamicPattern = /import\(\s*["']([^"']+)["']\s*\)/g;
  for (const pattern of [staticPattern, dynamicPattern]) {
    let match;
    while ((match = pattern.exec(source))) {
      if (match[1].startsWith(".")) {
        imports.push(match[1]);
      }
    }
  }
  return imports;
}

function allocateFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function request(port, requestPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: "127.0.0.1", port, path: requestPath }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () =>
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks)
        })
      );
    });
    req.setTimeout(5000, () => req.destroy(new Error("request timed out")));
    req.on("error", reject);
  });
}

test("split ESM bundle emits route chunks and every relative import resolves", async () => {
  const [entrySource, chunks] = await Promise.all([
    readFile(path.join(distDir, "app.bundle.mjs"), "utf8"),
    listMjsFiles(chunksDir)
  ]);
  assert.ok(entrySource.length > 0);
  assert.ok(chunks.length >= 20, `expected route chunks, found ${chunks.length}`);

  const dynamicImports = [...entrySource.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)].map(
    (match) => match[1]
  );
  for (const routeChunk of [
    "playerScreen-",
    "metaDetailsScreen-",
    "settingsScreen-",
    "streamScreen-",
    "libraryScreen-",
    "collectionEditorScreen-"
  ]) {
    assert.ok(
      dynamicImports.some((target) => target.includes(`/chunks/${routeChunk}`)),
      `entry should lazy-load ${routeChunk}`
    );
  }

  const allModuleFiles = ["app.bundle.mjs", ...chunks.map((file) => `chunks/${file}`)];
  for (const relativePath of allModuleFiles) {
    const source = await readFile(path.join(distDir, relativePath), "utf8");
    for (const specifier of relativeImports(source)) {
      const resolved = path.resolve(path.dirname(path.join(distDir, relativePath)), specifier);
      assert.ok(
        await stat(resolved).then(
          (value) => value.isFile(),
          () => false
        ),
        `${relativePath} imports missing chunk ${specifier}`
      );
    }
  }

  // The entry plus its static chunk closure must stay much smaller than the
  // single-file modern fallback; route screens live behind dynamic imports.
  const visited = new Set();
  let initialBytes = 0;
  async function visit(relativePath) {
    if (visited.has(relativePath)) {
      return;
    }
    visited.add(relativePath);
    const filePath = path.join(distDir, relativePath);
    initialBytes += (await stat(filePath)).size;
    const source = await readFile(filePath, "utf8");
    const staticOnly = source.replace(/import\(\s*["'][^"']+["']\s*\)/g, "");
    for (const specifier of relativeImports(staticOnly)) {
      const next = path.relative(distDir, path.resolve(path.dirname(filePath), specifier));
      await visit(next.split(path.sep).join("/"));
    }
  }
  await visit("app.bundle.mjs");
  const fallbackBytes = (await stat(path.join(distDir, "app.bundle.js"))).size;
  assert.ok(
    initialBytes < fallbackBytes * 0.5,
    `initial split graph ${initialBytes} should be less than half of ${fallbackBytes}`
  );
  assert.ok(
    (await stat(path.join(distDir, "app.bundle.legacy.js"))).size > 0,
    "legacy IIFE bundle must remain present"
  );
});

test("split bundle assets are wired into packaging and the dev server", async () => {
  const [tizenPackage, webOsPackage, syncWrapper, serveScript] = await Promise.all([
    readFile(path.join(rootDir, "scripts/package-tizen.mjs"), "utf8"),
    readFile(path.join(rootDir, "scripts/package-webos.mjs"), "utf8"),
    readFile(path.join(rootDir, "scripts/sync-wrapper.mjs"), "utf8"),
    readFile(path.join(rootDir, "scripts/serve.mjs"), "utf8")
  ]);
  assert.match(tizenPackage, /copyDistFolder\("chunks"\)/);
  assert.match(tizenPackage, /path\.join\(distDir, "app\.bundle\.mjs"\)/);
  assert.match(tizenPackage, /loadAppBundle\(\)/);
  assert.match(webOsPackage, /cp\(distDir, appStageDir, \{ recursive: true \}\)/);
  assert.match(webOsPackage, /path\.join\(distDir, "app\.bundle\.mjs"\)/);
  assert.match(webOsPackage, /path\.join\(distDir, "chunks"\)/);
  assert.match(webOsPackage, /loadAppBundle\(\)/);
  assert.match(syncWrapper, /syncFolder\(targetDir, "chunks"\)/);
  assert.match(syncWrapper, /path\.join\(distDir, "app\.bundle\.mjs"\)/);
  assert.match(serveScript, /"\.mjs":\s*"application\/javascript/);
});

test("Tizen WGT packaging includes the split entry and all emitted chunks", async () => {
  const tempOut = await mkdtemp(path.join(os.tmpdir(), "nuvio-wgt-chunks-"));
  try {
    await execFileAsync(
      process.execPath,
      [
        path.join(rootDir, "scripts/package-tizen.mjs"),
        "--outdir",
        tempOut,
        "--no-enginefs-service",
        "--no-plugin-service"
      ],
      { cwd: rootDir, maxBuffer: 16 * 1024 * 1024 }
    );
    const outputs = (await readdir(tempOut)).filter((name) => name.endsWith(".wgt"));
    assert.equal(outputs.length, 1);
    const zip = await JSZip.loadAsync(await readFile(path.join(tempOut, outputs[0])));
    assert.ok(zip.file("app.bundle.mjs"), "WGT is missing app.bundle.mjs");
    assert.ok(zip.file("app.bundle.js"), "WGT is missing the classic fallback bundle");
    for (const chunk of await listMjsFiles(chunksDir)) {
      assert.ok(zip.file(`chunks/${chunk}`), `WGT is missing chunk chunks/${chunk}`);
    }
  } finally {
    await rm(tempOut, { recursive: true, force: true });
  }
});

test("dev server serves split entry and route chunks as JavaScript modules", async () => {
  const port = await allocateFreePort();
  const child = spawn(process.execPath, [path.join(rootDir, "scripts", "serve.mjs")], {
    cwd: rootDir,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      NUVIO_DISABLE_MEDIA_RUNTIME: "1"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  try {
    await new Promise((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        reject(new Error(`serve.mjs startup timed out. stdout=${stdout} stderr=${stderr}`));
      }, 8000);
      child.stdout.on("data", (chunk) => {
        stdout += String(chunk);
        if (stdout.includes("Serving Nuvio TV")) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`serve.mjs exited early (${code}): ${stderr}`));
      });
    });

    const entryResponse = await request(port, "/app.bundle.mjs");
    assert.equal(entryResponse.statusCode, 200);
    assert.match(String(entryResponse.headers["content-type"]), /application\/javascript/);
    assert.equal(
      entryResponse.body.equals(await readFile(path.join(distDir, "app.bundle.mjs"))),
      true
    );

    const chunks = await listMjsFiles(chunksDir);
    const chunkResponse = await request(port, `/chunks/${chunks[0]}`);
    assert.equal(chunkResponse.statusCode, 200);
    assert.match(String(chunkResponse.headers["content-type"]), /application\/javascript/);
    assert.equal(chunkResponse.body.equals(await readFile(path.join(chunksDir, chunks[0]))), true);
  } finally {
    child.kill();
    await new Promise((resolve) => {
      if (child.exitCode !== null || child.killed) {
        child.once("exit", resolve);
        setTimeout(resolve, 1000);
      } else {
        resolve();
      }
    });
  }
});
