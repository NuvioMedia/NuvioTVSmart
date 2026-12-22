import { SettingsScreen } from "../ui/screens/settings/settingsScreen.js";
import { TraktScreen } from "../ui/screens/trakt/traktScreen.js";
import { SupportersContributorsScreen } from "../ui/screens/supporters/supportersContributorsScreen.js";

const registry =
  typeof globalThis !== "undefined" && globalThis.NuvioRouteChunks
    ? globalThis.NuvioRouteChunks
    : null;

if (!registry || typeof registry.register !== "function") {
  throw new Error("Nuvio route chunk runtime is not available");
}

registry.register("settings", { SettingsScreen });
registry.register("trakt", { TraktScreen });
registry.register("supportersContributors", { SupportersContributorsScreen });
