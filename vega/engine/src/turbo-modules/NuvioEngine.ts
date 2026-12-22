import type { KeplerTurboModule } from "@amazon-devices/keplerscript-turbomodule-api";
import { TurboModuleRegistry } from "@amazon-devices/keplerscript-turbomodule-api";

// Thin JSON bridge over the C API of Nuvio Engine. Calls only queue work; the
// answers arrive as events read with poll().
export interface NuvioEngine extends KeplerTurboModule {
  start: (
    dataDirectory: string,
    cacheDirectory: string,
    caBundlePath: string,
    profile: number,
    uploadEnabled: boolean,
    diskCacheBytes: number
  ) => string;
  stop: () => void;
  add: (magnet: string) => string;
  files: (torrentId: string) => string;
  prepare: (torrentId: string, fileIndex: number, filenameHint: string) => string;
  stopStream: (streamId: string) => string;
  remove: (torrentId: string) => string;
  reclaim: (bytes: number) => string;
  poll: () => string;
  stats: (streamId: string) => string;
  videoViewport: (tag: number, zoom: number) => boolean;
  cropVideo: (codec: string, config: string, width: number, height: number, zoom: number) => string;
  resumePoint: (source: string, seconds: number) => number;
  convertAudio: (operation: string, data: string) => string;
  // Usenet and phone web servers: operations of vega/engine/local, JSON in and out.
  local: (operation: string, data: string) => string;
}

export default TurboModuleRegistry.getEnforcing<NuvioEngine>("NuvioEngine");
