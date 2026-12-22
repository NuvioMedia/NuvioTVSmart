import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseSync } from "@babel/core";

export const ROUTE_CHUNK_DEFINITIONS = Object.freeze([
  {
    routeName: "player",
    entry: "js/routes/playerChunk.js",
    output: "chunks/player.js",
    exportName: "PlayerScreen"
  },
  {
    routeName: "settings",
    additionalRoutes: [
      { routeName: "trakt", exportName: "TraktScreen" },
      { routeName: "supportersContributors", exportName: "SupportersContributorsScreen" }
    ],
    entry: "js/routes/settingsChunk.js",
    output: "chunks/settings.js",
    exportName: "SettingsScreen"
  },
  {
    routeName: "detail",
    entry: "js/routes/detailChunk.js",
    output: "chunks/detail.js",
    exportName: "MetaDetailsScreen"
  },
  {
    routeName: "stream",
    entry: "js/routes/streamChunk.js",
    output: "chunks/stream.js",
    exportName: "StreamScreen"
  },
  {
    routeName: "library",
    entry: "js/routes/libraryChunk.js",
    output: "chunks/library.js",
    exportName: "LibraryScreen"
  },
  {
    routeName: "calendar",
    entry: "js/routes/calendarChunk.js",
    output: "chunks/calendar.js",
    exportName: "CalendarScreen"
  },
  {
    routeName: "search",
    entry: "js/routes/searchChunk.js",
    output: "chunks/search.js",
    exportName: "SearchScreen"
  },
  {
    routeName: "discover",
    entry: "js/routes/discoverChunk.js",
    output: "chunks/discover.js",
    exportName: "DiscoverScreen"
  },
  {
    routeName: "castDetail",
    entry: "js/routes/castDetailChunk.js",
    output: "chunks/castDetail.js",
    exportName: "CastDetailScreen"
  },
  {
    routeName: "catalogSeeAll",
    entry: "js/routes/catalogSeeAllChunk.js",
    output: "chunks/catalogSeeAll.js",
    exportName: "CatalogSeeAllScreen"
  },
  {
    routeName: "tmdbEntityBrowse",
    entry: "js/routes/tmdbEntityBrowseChunk.js",
    output: "chunks/tmdbEntityBrowse.js",
    exportName: "TmdbEntityBrowseScreen"
  },
  {
    routeName: "folderDetail",
    entry: "js/routes/folderDetailChunk.js",
    output: "chunks/folderDetail.js",
    exportName: "FolderDetailScreen"
  },
  {
    routeName: "collections",
    entry: "js/routes/collectionsChunk.js",
    output: "chunks/collections.js",
    exportName: "CollectionsScreen"
  },
  {
    routeName: "collectionEditor",
    entry: "js/routes/collectionEditorChunk.js",
    output: "chunks/collectionEditor.js",
    exportName: "CollectionEditorScreen"
  },
  {
    routeName: "watchParty",
    entry: "js/routes/watchPartyChunk.js",
    output: "chunks/watchParty.js",
    exportName: "PartyScreen"
  },
  {
    routeName: "debugConsole",
    entry: "js/routes/debugConsoleChunk.js",
    output: "chunks/debugConsole.js",
    exportName: "ConsoleDebugScreen"
  },
  {
    routeName: "plugin",
    entry: "js/routes/pluginChunk.js",
    output: "chunks/plugin.js",
    exportName: "PluginScreen"
  },
  {
    routeName: "plugins",
    entry: "js/routes/pluginsChunk.js",
    output: "chunks/plugins.js",
    exportName: "PluginsScreen"
  },
  {
    routeName: "catalogOrder",
    entry: "js/routes/catalogOrderChunk.js",
    output: "chunks/catalogOrder.js",
    exportName: "CatalogOrderScreen"
  },
  {
    routeName: "addonOrder",
    entry: "js/routes/addonOrderChunk.js",
    output: "chunks/addonOrder.js",
    exportName: "AddonOrderScreen"
  },
  {
    routeName: "licensesAttributions",
    entry: "js/routes/licensesAttributionsChunk.js",
    output: "chunks/licensesAttributions.js",
    exportName: "LicensesAttributionsScreen"
  }
]);

export const ROUTE_CHUNK_DESCRIPTOR_MODULE = "js/ui/navigation/routeChunkDescriptors.js";
export const ROUTE_CHUNK_LEGACY_DESCRIPTOR_MODULE =
  "js/ui/navigation/routeChunkDescriptorsLegacy.js";

export function getRouteChunkRegistrations(definition) {
  return [
    { routeName: definition.routeName, exportName: definition.exportName },
    ...(definition.additionalRoutes || [])
  ];
}

const DEFAULT_EXPORT_ALIAS = "__nuvioDefaultExport";
const ALL_EXPORTS = "*";
const SHARED_MODULE_EXPOSE_BANNER = [
  "globalThis.__NUVIO_SHARED_MODULES__||(globalThis.__NUVIO_SHARED_MODULES__={});",
  "globalThis.__NUVIO_SHARED_MODULES__.$d=function(e,n,g){Object.defineProperty(e,n,{enumerable:true,get:g})};",
  "globalThis.__NUVIO_SHARED_MODULES__.$s=function(e,s,o){var r=globalThis.__NUVIO_SHARED_MODULES__[s];if(!r)throw Error('Nuvio shared module \"'+s+'\" was not registered before \"'+o+'\"');Object.keys(r).forEach(function(k){if(k!==\"default\"&&!Object.prototype.hasOwnProperty.call(e,k))Object.defineProperty(e,k,{enumerable:true,get:function(){return r[k]}})})};"
].join("\n");
const SHARED_MODULE_IMPORT_BANNER = [
  "globalThis.__NUVIO_SHARED_MODULES__||(globalThis.__NUVIO_SHARED_MODULES__={});",
  'globalThis.__NUVIO_SHARED_REQUIRE__=globalThis.__NUVIO_SHARED_REQUIRE__||function(i){var r=globalThis.__NUVIO_SHARED_MODULES__,m=r[i];if(!m)throw Error("Nuvio shared module is not loaded: "+i);return m};'
].join("\n");

function prependBanner(build, banner) {
  const existing = build.initialOptions.banner?.js || "";
  if (existing.includes(banner)) {
    return;
  }
  build.initialOptions.banner = {
    ...build.initialOptions.banner,
    js: existing ? `${banner}\n${existing}` : banner
  };
}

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
  chunkInputs,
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

  for (const [importerId, inputInfo] of chunkInputs) {
    if (sharedModuleIds.has(importerId)) {
      continue;
    }
    const source = await readFile(path.join(rootDir, importerId), "utf8");
    let program;
    try {
      program = parseProgram(source, importerId);
    } catch (error) {
      throw new Error(`Unable to parse chunk module "${importerId}": ${error.message}`, {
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
    return `${source}\n;(function () {\n  globalThis.__NUVIO_SHARED_MODULES__[${JSON.stringify(id)}] = module.exports;\n})();\n`;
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
      `  registry.$d(entry, ${JSON.stringify(entry.exported)}, function () { return ${entry.local}; });`
    );
  }
  for (const entry of reexports) {
    defines.push(
      `  registry.$d(entry, ${JSON.stringify(entry.exported)}, function () { return registry[${JSON.stringify(entry.sourceId)}][${JSON.stringify(entry.imported)}]; });`
    );
  }
  for (const entry of namespaceReexports) {
    defines.push(
      `  registry.$d(entry, ${JSON.stringify(entry.exported)}, function () { return registry[${JSON.stringify(entry.sourceId)}]; });`
    );
  }

  const starRegistration = starSources
    .map((sourceId) => `  registry.$s(entry, ${JSON.stringify(sourceId)}, ${JSON.stringify(id)});`)
    .join("\n");

  const rewrittenSource = appendDefaultExportRewrite(source, metadata.rewrites);
  return `${rewrittenSource}
;(function () {
  var registry = globalThis.__NUVIO_SHARED_MODULES__;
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
      prependBanner(build, SHARED_MODULE_EXPOSE_BANNER);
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
      prependBanner(build, SHARED_MODULE_IMPORT_BANNER);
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
          contents: `module.exports = globalThis.__NUVIO_SHARED_REQUIRE__(${JSON.stringify(id)});
`,
          loader: "js",
          resolveDir: rootDir
        };
      });
    }
  };
}
