/* eslint-disable no-unused-vars */
import * as internals from "./webosEngineFsResolver.js";

export function createWebOsEngineFsResolverMethods01() {
  const { Platform, isWebOsCompanionServiceAvailable, ENGINEFS_KIND, isP2pEnabledForActiveProfile, getInfoHash, normalizeEngineFsState } =
    internals;

  return {
    supportsP2p() {
      return Platform.isWebOS() && isWebOsCompanionServiceAvailable();
    },
    isTorrentStream(stream = {}) {
      return Boolean(getInfoHash(stream));
    },
    canResolveStream(stream = {}) {
      return Platform.isWebOS() && isWebOsCompanionServiceAvailable() && isP2pEnabledForActiveProfile() && Boolean(getInfoHash(stream));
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
