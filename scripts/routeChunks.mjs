import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseSync } from "@babel/core";

export const ROUTE_CHUNK_DEFINITIONS = Object.freeze([
  {
    routeName: "player",
    entry: "js/routes/playerChunk.js",
    output: "chunks/player.js",
    exportName: "PlayerScreen"
  }
]);

const DEFAULT_EXPORT_ALIAS = "__nuvioDefaultExport";
const ALL_EXPORTS = "*";

export function toChunkModuleId(rootDir, filePath) {
  if (!filePath || String(filePath).startsWith("<")) {
    return "";
  }
  const relative = path.relative(rootDir, path.resolve(filePath));
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return "";
  }
  return relative.split(path.sep).join("/");
}

export function normalizeMetafileInputs(metafile) {
  const inputs = new Map();
  for (const [input, info] of Object.entries(metafile?.inputs || {})) {
    inputs.set(input.split(path.sep).join("/"), info);
  }
  return inputs;
}

export function buildImportMap(metafile) {
  const imports = new Map();
  const inputs = normalizeMetafileInputs(metafile);
  for (const [importer, info] of inputs) {
    for (const entry of info.imports || []) {
      if (!entry?.original || !entry?.path) {
        continue;
      }
      imports.set(`${importer}\0${entry.original}`, entry.path.split(path.sep).join("/"));
    }
  }
  return imports;
}

function parseProgram(source, id) {
  return parseSync(source, {
    sourceType: "unambiguous",
    babelrc: false,
    configFile: false,
    filename: id
  }).program;
}

function collectPatternNames(node, names) {
  if (!node) {
    return;
  }
  if (node.type === "Identifier") {
    names.push(node.name);
  } else if (node.type === "RestElement") {
    collectPatternNames(node.argument, names);
  } else if (node.type === "AssignmentPattern") {
    collectPatternNames(node.left, names);
  } else if (node.type === "ArrayPattern") {
    for (const element of node.elements || []) {
      collectPatternNames(element, names);
    }
  } else if (node.type === "ObjectPattern") {
    for (const property of node.properties || []) {
      if (property.type === "RestElement") {
        collectPatternNames(property.argument, names);
      } else {
        collectPatternNames(property.value, names);
      }
    }
  }
}

function getIdentifierName(node) {
  if (!node) {
    return "";
  }
  return node.type === "StringLiteral" ? node.value : node.name || "";
}

function resolveReexportSource(importerId, request, resolveSource) {
  const resolved = resolveSource ? resolveSource(importerId, request) : "";
  if (!resolved) {
    throw new Error(`Unable to resolve re-export "${request}" from shared module "${importerId}"`);
  }
  return resolved.split(path.sep).join("/");
}

function parseModuleMetadata(id, source, resolveSource) {
  const program = parseProgram(source, id);
  if (program.sourceType !== "module") {
    return { format: "cjs" };
  }
  const localExports = [];
  const reexports = [];
  const namespaceReexports = [];
  const starSources = [];
  const rewrites = [];

  for (const node of program.body) {
    if (node.type === "ExportDefaultDeclaration") {
      const declaration = node.declaration;
      if (
        (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") &&
        declaration.id?.name
      ) {
        localExports.push({ exported: "default", local: declaration.id.name });
      } else {
        rewrites.push({
          start: node.start,
          end: declaration.start,
          replacement: `const ${DEFAULT_EXPORT_ALIAS} = `
        });
        localExports.push({ exported: "default", local: DEFAULT_EXPORT_ALIAS });
      }
      continue;
    }
    if (node.type === "ExportAllDeclaration") {
      const sourceId = resolveReexportSource(id, node.source.value, resolveSource);
      if (node.exported) {
        namespaceReexports.push({
          exported: getIdentifierName(node.exported),
          sourceId
        });
      } else {
        starSources.push(sourceId);
      }
      continue;
    }
    if (node.type !== "ExportNamedDeclaration") {
      continue;
    }
    if (node.declaration) {
      const declaration = node.declaration;
      if (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") {
        if (declaration.id?.name) {
          localExports.push({ exported: declaration.id.name, local: declaration.id.name });
        }
      } else if (declaration.type === "VariableDeclaration") {
        for (const declarator of declaration.declarations || []) {
          const names = [];
          collectPatternNames(declarator.id, names);
          for (const name of names) {
            localExports.push({ exported: name, local: name });
          }
        }
      }
    }
    for (const specifier of node.specifiers || []) {
      if (specifier.type === "ExportSpecifier") {
        const localName = getIdentifierName(specifier.local);
        const exportedName = getIdentifierName(specifier.exported);
        if (node.source) {
          reexports.push({
            exported: exportedName,
            imported: localName,
            sourceId: resolveReexportSource(id, node.source.value, resolveSource)
          });
        } else {
          localExports.push({ exported: exportedName, local: localName });
        }
      } else if (specifier.type === "ExportNamespaceSpecifier") {
        namespaceReexports.push({
          exported: getIdentifierName(specifier.exported),
          sourceId: resolveReexportSource(id, node.source.value, resolveSource)
        });
      }
    }
  }

  return {
    format: "esm",
    localExports,
    reexports,
    namespaceReexports,
    starSources,
    rewrites
  };
}

function appendDefaultExportRewrite(source, rewrites) {
  if (!rewrites.length) {
    return source;
  }
  let result = source;
  for (const rewrite of [...rewrites].sort((a, b) => b.start - a.start)) {
    result = `${result.slice(0, rewrite.start)}${rewrite.replacement}${result.slice(rewrite.end)}`;
  }
  return result;
}

function fallbackResolveRelative(importerId, request) {
  if (!request.startsWith(".")) {
    return "";
  }
  return path.posix
    .normalize(path.posix.join(path.posix.dirname(importerId), request))
    .replace(/^\.\//, "");
}

export async function collectSharedModuleExportNeeds({
  rootDir,
  sharedModuleIds,
  playerInputs,
  importMap
}) {
  const resolveSource = (importerId, request) =>
    importMap.get(`${importerId}\0${request}`) || fallbackResolveRelative(importerId, request);

  const neededByModule = new Map();
  const markNeed = (id, name) => {
    const current = neededByModule.get(id);
    if (current === null) {
      return false;
    }
    if (name === ALL_EXPORTS) {
      neededByModule.set(id, null);
      return current !== null;
    }
    if (current?.has(name)) {
      return false;
    }
    const next = current || new Set();
    next.add(name);
    neededByModule.set(id, next);
    return true;
  };

  for (const [importerId, inputInfo] of playerInputs) {
    if (sharedModuleIds.has(importerId)) {
      continue;
    }
    const source = await readFile(path.join(rootDir, importerId), "utf8");
    let program;
    try {
      program = parseProgram(source, importerId);
    } catch (error) {
      throw new Error(`Unable to parse player module "${importerId}": ${error.message}`, {
        cause: error
      });
    }
    for (const node of program.body) {
      if (node.type === "ImportDeclaration" && node.source) {
        const sourceId = resolveSource(importerId, node.source.value);
        if (!sharedModuleIds.has(sourceId)) {
          continue;
        }
        if (!(node.specifiers || []).length) {
          if (!neededByModule.has(sourceId)) {
            neededByModule.set(sourceId, new Set());
          }
          continue;
        }
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportDefaultSpecifier") {
            markNeed(sourceId, "default");
          } else if (specifier.type === "ImportSpecifier") {
            markNeed(sourceId, getIdentifierName(specifier.imported));
          } else if (specifier.type === "ImportNamespaceSpecifier") {
            markNeed(sourceId, ALL_EXPORTS);
          }
        }
      } else if (node.type === "ExportNamedDeclaration" && node.source) {
        const sourceId = resolveSource(importerId, node.source.value);
        if (!sharedModuleIds.has(sourceId)) {
          continue;
        }
        for (const specifier of node.specifiers || []) {
          if (specifier.type === "ExportSpecifier") {
            markNeed(sourceId, getIdentifierName(specifier.local));
          } else if (specifier.type === "ExportNamespaceSpecifier") {
            markNeed(sourceId, ALL_EXPORTS);
          }
        }
      } else if (node.type === "ExportAllDeclaration" && node.source) {
        const sourceId = resolveSource(importerId, node.source.value);
        if (sharedModuleIds.has(sourceId)) {
          markNeed(sourceId, ALL_EXPORTS);
        }
      }
    }
    for (const entry of inputInfo.imports || []) {
      if (entry.kind !== "dynamic-import" && !entry.kind?.startsWith("require")) {
        continue;
      }
      const resolved = entry.path?.split(path.sep).join("/");
      if (resolved && sharedModuleIds.has(resolved)) {
        markNeed(resolved, ALL_EXPORTS);
      } else if (entry.original) {
        const mapped = resolveSource(importerId, entry.original);
        if (mapped && sharedModuleIds.has(mapped)) {
          markNeed(mapped, ALL_EXPORTS);
        }
      }
    }
  }

  const metadataCache = new Map();
  const getMetadata = async (id) => {
    if (!metadataCache.has(id)) {
      const source = await readFile(path.join(rootDir, id), "utf8");
      metadataCache.set(id, parseModuleMetadata(id, source, resolveSource));
    }
    return metadataCache.get(id);
  };

  let changed = true;
  while (changed) {
    changed = false;
    for (const [id, needs] of [...neededByModule.entries()]) {
      const metadata = await getMetadata(id);
      if (metadata.format !== "esm") {
        continue;
      }
      if (needs === null) {
        for (const entry of metadata.reexports) {
          if (markNeed(entry.sourceId, entry.imported)) {
            changed = true;
          }
        }
        for (const entry of metadata.namespaceReexports) {
          if (markNeed(entry.sourceId, ALL_EXPORTS)) {
            changed = true;
          }
        }
        for (const sourceId of metadata.starSources) {
          if (markNeed(sourceId, ALL_EXPORTS)) {
            changed = true;
          }
        }
        continue;
      }
      for (const name of [...needs]) {
        let handled = metadata.localExports.some((entry) => entry.exported === name);
        for (const entry of metadata.reexports) {
          if (entry.exported === name) {
            handled = true;
            if (markNeed(entry.sourceId, entry.imported)) {
              changed = true;
            }
          }
        }
        for (const entry of metadata.namespaceReexports) {
          if (entry.exported === name) {
            handled = true;
            if (markNeed(entry.sourceId, ALL_EXPORTS)) {
              changed = true;
            }
          }
        }
        if (!handled) {
          for (const sourceId of metadata.starSources) {
            if (markNeed(sourceId, name)) {
              changed = true;
            }
          }
        }
      }
    }
  }

  return neededByModule;
}

function createExposeRegistration(id, source, resolveSource, neededExports) {
  const metadata = parseModuleMetadata(id, source, resolveSource);
  if (metadata.format !== "esm") {
    return `${source}\n;(function () {\n  var registry = globalThis.__NUVIO_SHARED_MODULES__ || (globalThis.__NUVIO_SHARED_MODULES__ = {});\n  registry[${JSON.stringify(id)}] = module.exports;\n})();\n`;
  }

  const includeAll = neededExports === null || neededExports === undefined;
  const wanted = (name) => includeAll || neededExports.has(name);
  const localExports = metadata.localExports.filter((entry) => wanted(entry.exported));
  const reexports = metadata.reexports.filter((entry) => wanted(entry.exported));
  const namespaceReexports = metadata.namespaceReexports.filter((entry) => wanted(entry.exported));
  const explicitNames = new Set([
    ...metadata.localExports.map((entry) => entry.exported),
    ...metadata.reexports.map((entry) => entry.exported),
    ...metadata.namespaceReexports.map((entry) => entry.exported)
  ]);
  const needsStarExports =
    includeAll ||
    Boolean(neededExports && [...neededExports].some((name) => !explicitNames.has(name)));
  const starSources = needsStarExports ? metadata.starSources : [];

  const defines = [];
  for (const entry of localExports) {
    defines.push(
      `  Object.defineProperty(entry, ${JSON.stringify(entry.exported)}, { enumerable: true, get: function () { return ${entry.local}; } });`
    );
  }
  for (const entry of reexports) {
    defines.push(
      `  Object.defineProperty(entry, ${JSON.stringify(entry.exported)}, { enumerable: true, get: function () { return registry[${JSON.stringify(entry.sourceId)}][${JSON.stringify(entry.imported)}]; } });`
    );
  }
  for (const entry of namespaceReexports) {
    defines.push(
      `  Object.defineProperty(entry, ${JSON.stringify(entry.exported)}, { enumerable: true, get: function () { return registry[${JSON.stringify(entry.sourceId)}]; } });`
    );
  }

  const starRegistration = starSources
    .map(
      (sourceId) => `  copyStarExports(entry, ${JSON.stringify(sourceId)}, ${JSON.stringify(id)});`
    )
    .join("\n");

  const rewrittenSource = appendDefaultExportRewrite(source, metadata.rewrites);
  return `${rewrittenSource}
;(function () {
  var registry = globalThis.__NUVIO_SHARED_MODULES__ || (globalThis.__NUVIO_SHARED_MODULES__ = {});
  function copyStarExports(entry, sourceId, importerId) {
    var source = registry[sourceId];
    if (!source) {
      throw new Error("Nuvio shared module \\"" + sourceId + "\\" was not registered before \\"" + importerId + "\\"");
    }
    Object.keys(source).forEach(function (key) {
      if (key === "default" || Object.prototype.hasOwnProperty.call(entry, key)) {
        return;
      }
      Object.defineProperty(entry, key, { enumerable: true, get: function () { return source[key]; } });
    });
  }
  var entry = {};
  Object.defineProperty(entry, "__esModule", { value: true });
${defines.join("\n")}
${starRegistration}
  registry[${JSON.stringify(id)}] = entry;
})();
`;
}

export async function createSharedModuleExposePlugin({
  rootDir,
  exposedModuleIds,
  importMap,
  neededExportsByModule
}) {
  return {
    name: "nuvio-expose-shared-modules",
    setup(build) {
      build.onLoad({ filter: /\.js$/ }, async (args) => {
        const id = toChunkModuleId(rootDir, args.path);
        if (!id || !exposedModuleIds.has(id)) {
          return null;
        }
        const source = await readFile(args.path, "utf8");
        const contents = createExposeRegistration(
          id,
          source,
          (_importerId, request) => importMap.get(`${id}\0${request}`),
          neededExportsByModule.get(id)
        );
        return { contents, loader: "js", resolveDir: path.dirname(args.path) };
      });
    }
  };
}

export function createSharedModuleImportPlugin({
  rootDir,
  sharedModuleIds,
  exposedModuleIds,
  importMap
}) {
  return {
    name: "nuvio-shared-modules",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (!args.importer || args.kind === "entry-point") {
          return null;
        }
        const importerId = toChunkModuleId(rootDir, args.importer);
        if (!importerId) {
          return null;
        }
        let resolved = importMap.get(`${importerId}\0${args.path}`);
        if (!resolved && args.path.startsWith(".")) {
          resolved = toChunkModuleId(rootDir, path.resolve(path.dirname(args.importer), args.path));
        }
        if (resolved && sharedModuleIds.has(resolved)) {
          if (exposedModuleIds && !exposedModuleIds.has(resolved)) {
            throw new Error(
              `Route chunk imports shared module "${resolved}" without an eager registry entry.`
            );
          }
          return { path: resolved, namespace: "nuvio-shared" };
        }
        return null;
      });
      build.onLoad({ filter: /.*/, namespace: "nuvio-shared" }, (args) => {
        const id = args.path;
        return {
          contents: `var __nuvioShared = globalThis.__NUVIO_SHARED_MODULES__;
var __nuvioSharedModule = __nuvioShared && __nuvioShared[${JSON.stringify(id)}];
if (!__nuvioSharedModule) {
  throw new Error(${JSON.stringify(`Nuvio shared module is not loaded: ${id}`)});
}
module.exports = __nuvioSharedModule;
`,
          loader: "js",
          resolveDir: rootDir
        };
      });
    }
  };
}
