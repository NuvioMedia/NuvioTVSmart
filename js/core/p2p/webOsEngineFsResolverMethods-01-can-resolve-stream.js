/* eslint-disable no-unused-vars */
import * as internals from "./webosEngineFsResolver.js";
import { VegaTorrentService } from "./vegaTorrentService.js";

export function createWebOsEngineFsResolverMethods01() {
  const { Platform, isWebOsCompanionServiceAvailable, ENGINEFS_KIND, isP2pEnabledForActiveProfile, getInfoHash, normalizeEngineFsState } =
    internals;

  return {
    supportsP2p() {
      return VegaTorrentService.isAvailable() || (Platform.isWebOS() && isWebOsCompanionServiceAvailable());
    },
    isTorrentStream(stream = {}) {
      return Boolean(getInfoHash(stream));
    },
    canResolveStream(stream = {}) {
      return this.supportsP2p() && isP2pEnabledForActiveProfile() && Boolean(getInfoHash(stream));
    },
    getResolvedStreamState(stream = {}) {
      const state = normalizeEngineFsState(stream.engineFs || stream.raw?.engineFs || null);
      if (!state || state.kind !== ENGINEFS_KIND) {
        return null;
      }
      return state;
    }
  };
}
