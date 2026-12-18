import { createChunkedRoute } from "./routeChunkLoader.js";

export function createPlayerRoute() {
  return createChunkedRoute("player", "chunks/player.js", "PlayerScreen");
}
