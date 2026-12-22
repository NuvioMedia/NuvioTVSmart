import { CatalogSeeAllScreen } from "../ui/screens/catalog/catalogSeeAllScreen.js";

const registry =
  typeof globalThis !== "undefined" && globalThis.NuvioRouteChunks
    ? globalThis.NuvioRouteChunks
    : null;

if (!registry || typeof registry.register !== "function") {
  throw new Error("Nuvio route chunk runtime is not available");
}

registry.register("catalogSeeAll", { CatalogSeeAllScreen });
