import { TmdbEntityBrowseScreen } from "../ui/screens/tmdb/tmdbEntityBrowseScreen.js";

const registry =
  typeof globalThis !== "undefined" && globalThis.NuvioRouteChunks
    ? globalThis.NuvioRouteChunks
    : null;

if (!registry || typeof registry.register !== "function") {
  throw new Error("Nuvio route chunk runtime is not available");
}

registry.register("tmdbEntityBrowse", { TmdbEntityBrowseScreen });
